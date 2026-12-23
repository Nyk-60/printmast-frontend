<script setup>
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ordersApi, catalogApi, shippingApi, canvaApi, customDesignApi } from '@/api/endpoints'
import ReshipRequestModal from './orders/ReshipRequestModal.vue'
import OdometerNumber from '@/components/ui/OdometerNumber.vue'
import { confirmDialog } from '@/composables/useConfirm'
import { showToast } from '@/composables/useToast'
import { useAuthStore } from '@/stores/auth'
import { carrierMeta } from '@/utils/carriers'
import iconBuyerNote from '@/assets/icons/buyer-note.png'
import iconInternalNote from '@/assets/icons/internal-note.png'
import iconGiftNote from '@/assets/icons/gift-note.png'
import iconMagicWand from '@/assets/icons/magic-wand.png'

// ── Constants ─────────────────────────────────────────────────────────────────

const { t } = useI18n()
const auth = useAuthStore()
const route = useRoute()

const ACTIVE_STATUSES = ['new', 'matching', 'ready', 'sent_to_print', 'in_progress', 'in_production']
const NEW_ORDER_STATUSES = ['new', 'matching', 'ready'] // not yet sent to print — gift/remove only make sense before this
const RESHIPPABLE_STATUSES = ['shipped', 'delivered']
const reshipModalOrder = ref(null)

function openReshipModal(order) {
  reshipModalOrder.value = order
}

const STATUS_CLS = {
  new:           'bg-gray-100 text-gray-700',
  matching:      'bg-amber-100 text-amber-800',
  ready:         'bg-blue-100 text-blue-800',
  sent_to_print: 'bg-purple-100 text-purple-800',
  // A batch has claimed the order (recall is no longer possible) but hasn't
  // finished building sheets yet — shown identically to In Production,
  // since from here there's no meaningful difference for the sub-user.
  in_progress:   'bg-indigo-100 text-indigo-800',
  in_production: 'bg-indigo-100 text-indigo-800',
  shipped:       'bg-emerald-100 text-emerald-800',
  delivered:     'bg-emerald-100 text-emerald-800',
  cancelled:     'bg-red-100 text-red-700',
  refunded:      'bg-orange-100 text-orange-700',
}

const STATUS_LABEL = computed(() => ({
  new: t('orders.statusLabels.new'), matching: t('orders.statusLabels.matching'), ready: t('orders.statusLabels.ready'),
  sent_to_print: t('orders.statusLabels.sentToPrint'), in_progress: t('orders.statusLabels.inProduction'), in_production: t('orders.statusLabels.inProduction'),
  shipped: t('orders.statusLabels.shipped'), delivered: t('orders.statusLabels.delivered'),
  cancelled: t('orders.statusLabels.cancelled'), refunded: t('orders.statusLabels.refunded'),
}))

// Sub-filters for the New Orders tab
// key maps to backend params via buildSubFilterParams()
const NEW_ORDER_FILTERS = computed(() => [
  { key: '',           label: t('orders.subFilters.all') },
  { key: 'unmatched',  label: t('orders.subFilters.unmatched') },
  { key: 'matched',    label: t('orders.subFilters.matched') },
  { key: 'no_design',  label: t('orders.subFilters.noDesign') },
  { key: 'has_design', label: t('orders.subFilters.hasDesign') },
  { key: 'tagged',     label: t('orders.subFilters.tagged') },
  { key: 'ready',      label: t('orders.subFilters.ready') },
])

// ── State ─────────────────────────────────────────────────────────────────────

// 'all' is a virtual tab, not one of the clickable tab buttons — it's only
// reached via the sidebar's global order search (see Sidebar.vue), and
// means "every status, ignore the usual tab filter" (see get_queryset()).
const VALID_TABS  = ['new_orders', 'ready_for_print', 'in_production', 'completed']
const mainTab     = ref(route.query.tab === 'all' ? 'all' : (VALID_TABS.includes(route.query.tab) ? route.query.tab : 'new_orders'))
const subFilter   = ref('')
const storeFilter = ref('')
const searchQ     = ref(mainTab.value === 'all' ? (route.query.search || '') : '')
const page        = ref(1)
const PAGE_SIZE_KEY = 'orders_page_size'
const PAGE_SIZE_OPTIONS = [25, 50, 100]
const pageSize    = ref(Number(localStorage.getItem(PAGE_SIZE_KEY)) || 100)
if (!PAGE_SIZE_OPTIONS.includes(pageSize.value)) pageSize.value = 100

const orders      = ref([])
const totalCount  = ref(0)
const loading     = ref(true)
const actionError = ref('')

// Fixed-position toast, Teleported to body — a card-relative absolute popup
// gets clipped by the card's own rounded/overflow-hidden border, so this
// floats at the click point instead, free of any parent's overflow.
const copyToast = ref({ visible: false, text: '', x: 0, y: 0 })
async function copyWithToast(text, label, event) {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    return
  }
  copyToast.value = { visible: true, text: label, x: event.clientX, y: event.clientY }
  setTimeout(() => { copyToast.value.visible = false }, 1200)
}
function copyOrderNumber(order, event) {
  copyWithToast(order.external_order_number || order.shipstation_order_number || '', t('orders.toast.orderNumberCopied'), event)
}
function copyBuyerName(order, event) {
  copyWithToast(order.ship_to_name || order.customer_name || '', t('orders.toast.buyerNameCopied'), event)
}
function copyTrackingNumber(trackingNumber, event) {
  copyWithToast(trackingNumber || '', t('orders.toast.trackingNumberCopied'), event)
}

// Surfaces a failed ShipStation push (apps/orders/views.py::_sync_to_shipstation):
// stores the error on the order itself (persistent badge, survives a refresh since
// it's also on the list/detail serializers) AND shows it immediately via actionError —
// the local change always succeeded regardless, this is purely about the sync status.
function _applySyncResult(order, data) {
  order.shipstation_sync_error = data?.shipstation_sync_error || ''
  if (order.shipstation_sync_error) {
    actionError.value = t('orders.errors.syncedButFailed', { error: order.shipstation_sync_error })
  }
}

// item_cost/extra_print_area_fee recompute instantly server-side (no network
// calls), so any item add/remove/qty-change response carries the fresh total.
function _applyCostFields(order, data) {
  if (data?.item_cost !== undefined) order.item_cost = data.item_cost
  if (data?.extra_print_area_fee !== undefined) order.extra_print_area_fee = data.extra_print_area_fee
}

// Adding/removing/requantifying an item clears shipping_cost and kicks off a
// backend thread that re-shops rates for the new weight (real provider calls,
// so it can't finish before the request above returns). Poll briefly for the
// result instead of leaving the price blank until the sub-user reloads.
async function _pollForRate(order) {
  for (let i = 0; i < 6; i++) {
    await new Promise(r => setTimeout(r, 2000))
    let data
    try {
      ({ data } = await ordersApi.detail(order.id))
    } catch {
      return  // order may have moved on (sent to print, deleted, etc.) — stop
    }
    if (data.shipping_cost != null) {
      order.shipping_cost         = data.shipping_cost
      order.selected_carrier_code = data.selected_carrier_code
      order.selected_service_code = data.selected_service_code
      order.selected_service_name = data.selected_service_name
      order.default_shipping_option = data.default_shipping_option
      return
    }
  }
}

// "Retry Sync" — a full resync (not a replay of whichever edit failed), so it's
// safe to click regardless of what originally went wrong.
const resyncingOrderId = ref(null)

async function retrySync(order) {
  resyncingOrderId.value = order.id
  actionError.value = ''
  try {
    const { data } = await ordersApi.resyncShipstation(order.id)
    order.shipstation_sync_error = data.shipstation_sync_error || ''
    if (order.shipstation_sync_error) {
      actionError.value = t('orders.errors.stillFailingSync', { error: order.shipstation_sync_error })
    }
  } catch (e) {
    actionError.value = e?.response?.data?.detail ?? t('orders.errors.retryFailed')
  } finally {
    resyncingOrderId.value = null
  }
}

const stores      = ref([])

const tabCounts = ref({ new_orders: 0, ready_for_print: 0, in_production: 0, completed: 0 })

// expanded title state: { [itemId]: true }
const expandedTitles = ref({})

// ── Image lightbox ────────────────────────────────────────────────────────────
const zoomedImage = ref('')
const zoomedImageKind = ref('item') // 'item' (product/label photo) | 'design' (print artwork)

// ── Personalization edit ──────────────────────────────────────────────────────
const editingPersonalizationId = ref(null)
const personalizationDraft     = ref('')
const personalizationSaving    = ref(false)

// ── Order cost breakdown popover ───────────────────────────────────────────────
const costBreakdownOrderId = ref(null)

function toggleCostBreakdown(order) {
  costBreakdownOrderId.value = costBreakdownOrderId.value === order.id ? null : order.id
}

function orderCostTotal(order) {
  return Number(order.item_cost || 0) + Number(order.shipping_cost || 0) + Number(order.extra_print_area_fee || 0)
}

// ── Order notes (buyer note / internal note / gift) ──────────────────────────
// Order-level, each its own compact inline edit — same icon+text+"Edit" link
// pattern as item personalization, not one big accordion panel. "Add Note"
// (order actions ⋮ menu) opens both buyer+internal at once for first entry;
// once a note has content it's always directly editable on the card itself.

// Auto-growing textarea: starts single-line height (looks like a plain field,
// same footprint as before) and grows downward only as typed/existing text
// actually wraps, instead of either scrolling text out of view (input) or
// always reserving 2 fixed rows (textarea).
function autoGrowTextarea(el) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}

const buyerNoteTextarea = ref(null)
const editingBuyerNoteId = ref(null)
const buyerNoteDraft     = ref('')
const buyerNoteSaving    = ref(false)

function startBuyerNoteEdit(order) {
  editingBuyerNoteId.value = order.id
  buyerNoteDraft.value     = order.buyer_note || ''
  nextTick(() => autoGrowTextarea(buyerNoteTextarea.value))
}

async function saveBuyerNote(order) {
  buyerNoteSaving.value = true
  try {
    const { data } = await ordersApi.updateNotes(order.id, { buyer_note: buyerNoteDraft.value })
    order.buyer_note = data.buyer_note
    _applySyncResult(order, data)
    editingBuyerNoteId.value = null
  } catch {
    actionError.value = t('orders.errors.failedToSaveBuyerNote')
  } finally {
    buyerNoteSaving.value = false
  }
}

const internalNoteTextarea  = ref(null)
const editingInternalNoteId = ref(null)
const internalNoteDraft     = ref('')
const internalNoteSaving    = ref(false)

function startInternalNoteEdit(order) {
  editingInternalNoteId.value = order.id
  internalNoteDraft.value     = order.internal_note || ''
  nextTick(() => autoGrowTextarea(internalNoteTextarea.value))
}

async function saveInternalNote(order) {
  internalNoteSaving.value = true
  try {
    const { data } = await ordersApi.updateNotes(order.id, { internal_note: internalNoteDraft.value })
    order.internal_note = data.internal_note
    _applySyncResult(order, data)
    editingInternalNoteId.value = null
  } catch {
    actionError.value = t('orders.errors.failedToSaveInternalNote')
  } finally {
    internalNoteSaving.value = false
  }
}

function addNote(order) {
  startBuyerNoteEdit(order)
  startInternalNoteEdit(order)
}

const giftNoteTextarea = ref(null)
const editingGiftId    = ref(null)
const giftMessageDraft = ref('')
const giftSaving       = ref(false)

function startGiftEdit(order) {
  editingGiftId.value    = order.id
  giftMessageDraft.value = order.gift_message || ''
  nextTick(() => autoGrowTextarea(giftNoteTextarea.value))
}

async function saveGiftMessage(order) {
  giftSaving.value = true
  try {
    const { data } = await ordersApi.updateNotes(order.id, { is_gift: true, gift_message: giftMessageDraft.value })
    order.is_gift      = data.is_gift
    order.gift_message = data.gift_message
    _applySyncResult(order, data)
    editingGiftId.value = null
  } catch {
    actionError.value = t('orders.errors.failedToSaveGiftMessage')
  } finally {
    giftSaving.value = false
  }
}

async function toggleGift(order) {
  const newVal = !order.is_gift
  try {
    const { data } = await ordersApi.updateNotes(order.id, {
      is_gift: newVal,
      gift_message: newVal ? order.gift_message : '',
    })
    order.is_gift      = data.is_gift
    order.gift_message = data.gift_message
    _applySyncResult(order, data)
    if (newVal) {
      startGiftEdit(order)
    } else {
      editingGiftId.value = null
    }
  } catch {
    actionError.value = t('orders.errors.failedToUpdateGiftStatus')
  }
}

const personalizationTextarea = ref(null)

function startPersonalizationEdit(item) {
  editingPersonalizationId.value = item.id
  personalizationDraft.value     = item.personalization || ''
  nextTick(() => autoGrowTextarea(personalizationTextarea.value))
}

async function savePersonalization(order, item) {
  personalizationSaving.value = true
  try {
    const { data } = await ordersApi.updatePersonalization(order.id, item.id, personalizationDraft.value)
    item.personalization = data.personalization
    _applySyncResult(order, data)
    editingPersonalizationId.value = null
  } catch {
    actionError.value = t('orders.errors.failedToSavePersonalization')
  } finally {
    personalizationSaving.value = false
  }
}

// ── Design-free items ────────────────────────────────────────────────────────
// Marks an item as printed with no design (e.g. a blank garment) — it then skips
// the "no design" block and never lands on a gang sheet (apps/orders/models.py::
// OrderItem.is_design_free, apps/production/batch_flow.py).
const designFreeSaving = ref(null)
async function toggleDesignFree(order, item) {
  designFreeSaving.value = item.id
  try {
    const { data } = await ordersApi.setDesignFree(order.id, item.id, !item.is_design_free)
    item.is_design_free = data.is_design_free
  } catch {
    actionError.value = t('orders.errors.failedToUpdateDesignFree')
  } finally {
    designFreeSaving.value = null
  }
}

// ── Order tags ────────────────────────────────────────────────────────────────
// Tag definitions (name+color) are sub-user-owned — only the sub-user (not a
// team member) can create/edit/delete them (apps/orders/views.py::OrderTag*).
// Applying/removing a tag on an order is open to both, platform-only (never
// pushed to ShipStation).

const availableTags = ref([])

async function loadTags() {
  try {
    const { data } = await ordersApi.listTags()
    availableTags.value = data.results ?? data
  } catch { /* non-critical */ }
}

// Fixed-position flyout (Teleport-to-body), not an absolute panel nested inside
// the order card: the card clips anything extending past its own bottom edge,
// same issue the ⋮ menu's "Add Tag" flyout had — see toggleTagSubmenu.
const tagMenuOrder = ref(null)
const tagMenuStyle = ref({})

function toggleTagMenu(order, event) {
  if (tagMenuOrder.value?.id === order.id) {
    tagMenuOrder.value = null
    return
  }
  const MENU_WIDTH = 190
  const rect = event.currentTarget.getBoundingClientRect()
  tagMenuStyle.value = {
    top:  `${rect.bottom + 4}px`,
    left: `${Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8))}px`,
    width: `${MENU_WIDTH}px`,
  }
  tagMenuOrder.value = order
}

async function setOrderTag(order, tagId) {
  tagMenuOrder.value = null
  try {
    const { data } = await ordersApi.setTag(order.id, tagId)
    order.tag = data || null
  } catch {
    actionError.value = t('orders.errors.failedToUpdateTag')
  }
}

// Manage Tags modal (sub-user only)
const manageTagsModal = ref(false)
const newTagName  = ref('')
const newTagColor = ref('#6b7280')
const tagSaving    = ref(false)
const tagError     = ref('')

function openManageTags() {
  newTagName.value  = ''
  newTagColor.value = '#6b7280'
  tagError.value    = ''
  manageTagsModal.value = true
}

async function createTag() {
  if (!newTagName.value.trim()) return
  tagSaving.value = true
  tagError.value  = ''
  try {
    const { data } = await ordersApi.createTag({ name: newTagName.value.trim(), color: newTagColor.value })
    availableTags.value = [...availableTags.value, data]
    newTagName.value  = ''
    newTagColor.value = '#6b7280'
  } catch (e) {
    tagError.value = e?.response?.data?.detail ?? t('orders.errors.failedToCreateTag')
  } finally {
    tagSaving.value = false
  }
}

async function removeTag(tag) {
  if (!(await confirmDialog({
    title: t('orders.confirm.deleteTagTitle', { name: tag.name }),
    message: t('orders.confirm.deleteTagMessage'),
    danger: true,
  }))) return
  try {
    await ordersApi.deleteTag(tag.id)
    availableTags.value = availableTags.value.filter(tg => tg.id !== tag.id)
    orders.value.forEach(o => { if (o.tag?.id === tag.id) o.tag = null })
  } catch {
    tagError.value = t('orders.errors.failedToDeleteTag')
  }
}

// Elapsed-since-ordered counter — ticks every minute so cards update live
const nowTick = ref(Date.now())
let nowTickInterval = null

// Time since the order dropped on the marketplace (order.ordered_at =
// ShipStation's own orderDate). Color is an urgency cue, not just decoration:
// green under a day, amber once it's been a full day, red past that.
function timeSinceOrder(order) {
  if (!order.ordered_at) return ''
  const diffMs = nowTick.value - new Date(order.ordered_at).getTime()
  if (diffMs < 0) return ''
  const mins  = Math.floor(diffMs / 60000)
  const hours = Math.floor(mins / 60)
  const days  = Math.floor(hours / 24)
  if (days >= 1)  return t('orders.time.days', { n: days }, days)
  if (hours >= 1) return t('orders.time.hours', { n: hours }, hours)
  return t('orders.time.minutes', { n: mins }, mins)
}

function timeSinceOrderClass(order) {
  if (!order.ordered_at) return ''
  const diffMs = nowTick.value - new Date(order.ordered_at).getTime()
  const days = Math.floor(diffMs / 3600000 / 24)
  if (days >= 2) return 'text-red-600'
  if (days >= 1) return 'text-amber-600'
  return 'text-emerald-600'
}

// ── Per-item editing ─────────────────────────────────────────────────────────
// Qty/SKU: their own always-available inline "Edit" link (same pattern as
// personalization), no menu needed. Qty still requires matched+rated (it
// affects weight/billing); SKU is purely descriptive, never gated.
// Size/Color + Clone live behind the ⋮ menu (top-left) — see itemMenuOpenId.
function canEditItemContent(order, item) {
  return !!item.pc_variant_id && order.shipping_cost != null
}

const itemMenuOpenId = ref(null)

function toggleItemMenu(item) {
  itemMenuOpenId.value = itemMenuOpenId.value === item.id ? null : item.id
}

// "Edit Item" — quick re-match shortcut: opens the same Match modal but
// jumps straight to the already-matched product's variant list instead of
// making the user search the catalog again (still just a re-match under
// the hood, so catalog-only values stay enforced).
async function openQuickVariantEdit(order, item) {
  itemMenuOpenId.value = null
  await openMatch(order, item)
  isQuickEdit.value = true
  showQuickEditNotice.value = true
  if (item.pc_product_id) {
    await selectProduct({ id: item.pc_product_id, name: item.pc_product_name })
  }
}

// "Clone Item" — a true duplicate (same product/variant/personalization/SKU/
// image, qty 1 as its own line), distinct from "+ Add Item" which opens the
// catalog picker for a genuinely different product.
const cloningItemId = ref(null)

async function cloneItem(order, item) {
  itemMenuOpenId.value = null
  cloningItemId.value = item.id
  try {
    const { data } = await ordersApi.cloneItem(order.id, item.id)
    const idx = order.items.findIndex(i => i.id === item.id)
    order.items.splice(idx === -1 ? order.items.length : idx + 1, 0, data)
    order.shipping_cost = null  // server clears it to force a fresh rate pick
    _applySyncResult(order, data)
    _applyCostFields(order, data)
    _pollForRate(order)
  } catch (e) {
    actionError.value = e?.response?.data?.detail ?? t('orders.errors.failedToCloneItem')
  } finally {
    cloningItemId.value = null
  }
}

// "Delete Item" — an order must always keep at least one real (non-adjustment) item.
const deletingItemId = ref(null)

function canDeleteItem(order, item) {
  if (Number(item.unit_price) < 0) return true  // adjustment line, never the last "real" item
  return order.items.filter(i => Number(i.unit_price) >= 0).length > 1
}

async function deleteItem(order, item) {
  itemMenuOpenId.value = null
  if (!(await confirmDialog({
    title: t('orders.confirm.removeItemTitle', { name: item.raw_product_name }),
    message: t('orders.confirm.removeItemMessage'),
    danger: true,
  }))) return
  deletingItemId.value = item.id
  try {
    const { data } = await ordersApi.deleteItem(order.id, item.id)
    const idx = order.items.findIndex(i => i.id === item.id)
    if (idx !== -1) order.items.splice(idx, 1)
    order.shipping_cost = null  // server clears it to force a fresh rate pick
    _applySyncResult(order, data)
    _applyCostFields(order, data)
    _pollForRate(order)
  } catch (e) {
    actionError.value = e?.response?.data?.detail ?? t('orders.errors.failedToDeleteItem')
  } finally {
    deletingItemId.value = null
  }
}

const quantityDraft  = ref({})  // { [itemId]: number }
const quantitySaving = ref(null)

function startQuantityEdit(item) {
  quantityDraft.value = { ...quantityDraft.value, [item.id]: item.quantity }
}

const skuDraft  = ref({})  // { [itemId]: string }
const skuSaving = ref(null)

function startSkuEdit(item) {
  skuDraft.value = { ...skuDraft.value, [item.id]: item.marketplace_sku || '' }
}

async function saveSku(order, item) {
  skuSaving.value = item.id
  try {
    const { data } = await ordersApi.updateSku(order.id, item.id, skuDraft.value[item.id] || '')
    item.marketplace_sku = data.marketplace_sku
    _applySyncResult(order, data)
    delete skuDraft.value[item.id]
  } catch (e) {
    actionError.value = e?.response?.data?.detail || t('orders.errors.failedToUpdateSku')
  } finally {
    skuSaving.value = null
  }
}

async function saveQuantity(order, item) {
  const qty = Number(quantityDraft.value[item.id])
  if (!Number.isInteger(qty) || qty < 1) {
    actionError.value = t('orders.item.quantityMustBePositive')
    return
  }
  quantitySaving.value = item.id
  try {
    const { data } = await ordersApi.updateQuantity(order.id, item.id, qty)
    item.quantity = data.quantity
    order.shipping_cost = null  // server clears it to force a fresh rate pick
    _applySyncResult(order, data)
    _applyCostFields(order, data)
    _pollForRate(order)
    delete quantityDraft.value[item.id]
  } catch (e) {
    actionError.value = e?.response?.data?.detail || t('orders.errors.failedToUpdateQuantity')
  } finally {
    quantitySaving.value = null
  }
}

// ── Item image replace ────────────────────────────────────────────────────────
async function replaceItemImage(order, item, file) {
  if (!file) return
  const fd = new FormData()
  fd.append('image', file)
  try {
    const { data } = await ordersApi.uploadItemImage(order.id, item.id, fd)
    item.display_image_url = data.display_image_url
    item.image_url = data.image_url
  } catch {
    actionError.value = t('orders.errors.imageUploadFailed')
  }
}

// ── Design upload (inline panel) ─────────────────────────────────────────────

const CHECKER_BG = {
  backgroundColor: '#049900',
}

const COLOR_GROUPS = computed(() => [
  { value: 'all',   label: t('orders.colorGroups.allShirts') },
  { value: 'dark',  label: t('orders.colorGroups.darkShirts') },
  { value: 'light', label: t('orders.colorGroups.lightShirts') },
])

function sortedProductColors(item) {
  return [...(item.pc_product_colors || [])].sort((a, b) => a.name.localeCompare(b.name))
}

// Dark/Light/Specific only mean anything for a product whose catalog
// actually has distinct colors — a DTF transfer, ornament, etc. never does,
// so the all/dark/light picker is hidden for these and every draft just
// always prints against "All" (see _makeDraft).
function hasProductColors(item) {
  return (item.pc_product_colors || []).length > 0
}

// A matched item's "Size" axis is repurposed as "Print Layout" for products
// like DTF transfers (see variant1_label — it displays first, which reads
// naturally as "pick the layout, then its size") — the exact set of print
// areas this specific variant needs (e.g. "Front + Back"), fixed by the
// catalog match rather than left for the seller to pick (see _makeDraft/
// _makeEmptyDraft). Guarded on the label itself so a real garment size
// (e.g. "L") on an ordinary product is never misread as a layout.
// Display helper for a combo match (e.g. "Front + Sleeve") — pc_variant_2_*
// holds the second area's value only when the item was matched to two
// separate single-area variants (see comboLayoutOptions); ordinary items
// never have it, so this is just the plain value for them.
function comboLabel(primary, secondary) {
  return secondary ? `${primary} + ${secondary}` : primary
}

// For the second axis (e.g. Transfer Size) of a combo match, label each value
// with the area it belongs to ("Front: 3 inch, Back: 3 inch") instead of just
// concatenating the two values, since they're otherwise indistinguishable.
function comboLabelByArea(size1, size2, area1, area2) {
  if (!size2) return size1
  return `${area1}: ${size1}, ${area2}: ${size2}`
}

function printLayoutAreas(item) {
  if (item.pc_variant1_label !== 'Print Layout' || !item.pc_variant_size) return null
  // A combo match (e.g. "Front + Sleeve") is two separate single-area catalog
  // variants, not one combo-labeled one (see comboLayoutOptions) — pc_variant
  // is the first area, pc_variant_2 the second, when present.
  const areas = [item.pc_variant_size]
  if (item.pc_variant_2_size) areas.push(item.pc_variant_2_size)
  return areas
}

// Two independent picker popovers (print area / color) across all draft cards.
// Rendered via Teleport, absolutely positioned in document coordinates (so they
// scroll naturally with the page) — the draft card sits inside a horizontally
// scrolling strip (overflow-x-auto) which would otherwise clip them.

// Smart dropdown positioning — opens above the trigger if there's not enough
// space below. All dropdowns are position:fixed so coords are viewport-relative;
// window.scrollY must NOT be added.
function dropdownTop(rect, estimatedHeight) {
  return window.innerHeight - rect.bottom >= estimatedHeight + 8
    ? `${rect.bottom + 4}px`
    : `${Math.max(4, rect.top - estimatedHeight - 4)}px`
}

const draftPickerOpenId    = ref(null)
const draftPickerKind      = ref(null)  // 'area' | 'color'
const draftPickerStyle     = ref({})
const colorPickerExpanded  = ref(false)
function toggleDraftPicker(draft, kind, event) {
  if (_stripDraggedRecently) return
  if (draftPickerOpenId.value === draft._id && draftPickerKind.value === kind) {
    draftPickerOpenId.value = null
    return
  }
  colorPickerExpanded.value = kind === 'color' && draft.color_scope === 'specific'
  const rect = event.currentTarget.getBoundingClientRect()
  const estH = kind === 'area' ? 130 : 140  // color: 3 group rows ~140px; area: 2-3 areas ~130px
  draftPickerStyle.value = {
    top:  dropdownTop(rect, estH),
    left: `${rect.left}px`,
  }
  draftPickerOpenId.value = draft._id
  draftPickerKind.value   = kind
}

const activeDraftForPicker = computed(() =>
  Object.values(itemDrafts.value).flatMap(b => b.drafts).find(d => d._id === draftPickerOpenId.value)
)
const activeItemForPicker = computed(() => {
  if (!draftPickerOpenId.value) return null
  for (const [itemId, bucket] of Object.entries(itemDrafts.value)) {
    if (bucket.drafts.some(d => d._id === draftPickerOpenId.value)) {
      for (const o of orders.value) {
        const it = o.items.find(i => i.id === Number(itemId))
        if (it) return it
      }
    }
  }
  return null
})

function colorSummaryLabel(draft) {
  if (draft.color_scope === 'all')   return t('orders.design.allShirts')
  if (draft.color_scope === 'dark')  return t('orders.design.darkShirts')
  if (draft.color_scope === 'light') return t('orders.design.lightShirts')
  if (draft.specific_colors.length === 1) return draft.specific_colors[0]
  if (draft.specific_colors.length > 1)   return t('orders.design.numberOfColors', { count: draft.specific_colors.length })
  return t('orders.design.selectColor')
}

function areaSummaryLabel(draft) {
  return draft.print_area_name || t('orders.design.selectArea')
}

function isColorChecked(item, draft, colorName) {
  if (draft.color_scope === 'all') return true
  const c = (item.pc_product_colors || []).find(c => c.name === colorName)
  if (draft.color_scope === 'dark')  return !!c?.is_dark
  if (draft.color_scope === 'light') return !!c && !c.is_dark
  return draft.specific_colors.includes(colorName)
}

// Collect which scopes/colors are already claimed for a print area
// (from both saved item.designs and other pending drafts, excluding excludeDraftId)
function getClaimedForArea(item, areaName, excludeDraftId = null) {
  const claimed = { all: false, dark: false, light: false, specific: new Set() }
  for (const d of (item.designs || [])) {
    if (d.print_area_name !== areaName) continue
    if (d.color_scope === 'all')   { claimed.all = true; continue }
    if (d.color_scope === 'dark')  { claimed.dark = true; continue }
    if (d.color_scope === 'light') { claimed.light = true; continue }
    if (d.color_scope === 'specific' && d.specific_color)
      d.specific_color.split(',').map(s => s.trim()).filter(Boolean).forEach(c => claimed.specific.add(c))
  }
  for (const d of _getDrafts(item.id)) {
    if (d._id === excludeDraftId || d.print_area_name !== areaName) continue
    if (d.color_scope === 'all')   { claimed.all = true; continue }
    if (d.color_scope === 'dark')  { claimed.dark = true; continue }
    if (d.color_scope === 'light') { claimed.light = true; continue }
    if (d.color_scope === 'specific') d.specific_colors.forEach(c => claimed.specific.add(c))
  }
  return claimed
}

// True when no more designs can be added for this print area
function isPrintAreaFull(item, areaName) {
  const c = getClaimedForArea(item, areaName)
  return c.all || (c.dark && c.light)
}

// True when choosing this scope for the draft's print area would create a conflict
function isScopeBlocked(item, draft, scope) {
  const c = getClaimedForArea(item, draft.print_area_name, draft._id)
  if (c.all) return true
  const colors = item.pc_product_colors || []
  // If any claimed specific color belongs to dark/light group, that group is blocked too
  const specificClaimsDark  = [...c.specific].some(n => colors.find(col => col.name === n)?.is_dark)
  const specificClaimsLight = [...c.specific].some(n => { const col = colors.find(col => col.name === n); return col && !col.is_dark })
  if (scope === 'all')   return c.dark || c.light || c.specific.size > 0
  if (scope === 'dark')  return c.dark  || specificClaimsDark
  if (scope === 'light') return c.light || specificClaimsLight
  return false
}

// Select a print area for a draft; reset color scope if it conflicts with the new area
function selectPrintArea(draft, item, areaName) {
  draft.print_area_name = areaName
  if (isScopeBlocked(item, draft, draft.color_scope)) {
    const safe = ['all', 'dark', 'light'].find(s => !isScopeBlocked(item, draft, s))
    draft.color_scope     = safe ?? 'specific'
    draft.specific_colors = []
  }
  draftPickerOpenId.value = null
}

// True when a specific color checkbox is already claimed by another design/draft
function isColorBlockedByOthers(item, draft, colorName, colorIsDark) {
  const c = getClaimedForArea(item, draft.print_area_name, draft._id)
  if (c.all) return true
  if (colorIsDark && c.dark) return true
  if (!colorIsDark && c.light) return true
  return c.specific.has(colorName)
}

function selectColorGroup(draft, value) {
  if (draft.color_scope === value) {
    // clicking the active group again clears the selection and drops into
    // specific-color mode — keep the popover open so the checkboxes below stay reachable
    draft.color_scope     = 'specific'
    draft.specific_colors = []
  } else {
    // All/Dark/Light are mutually exclusive — one fully decides the choice,
    // so close the popover immediately instead of waiting for an outside click
    draft.color_scope     = value
    draft.specific_colors = []
    draftPickerOpenId.value = null
  }
}

function toggleColorCheckbox(item, draft, colorName) {
  const colors = item.pc_product_colors || []
  let current
  if (draft.color_scope === 'all')        current = colors.map(c => c.name)
  else if (draft.color_scope === 'dark')  current = colors.filter(c => c.is_dark).map(c => c.name)
  else if (draft.color_scope === 'light') current = colors.filter(c => !c.is_dark).map(c => c.name)
  else                                    current = [...draft.specific_colors]

  const idx = current.indexOf(colorName)
  if (idx >= 0) current.splice(idx, 1)
  else current.push(colorName)

  draft.color_scope     = 'specific'
  draft.specific_colors = current
}

// ── Multi-draft design upload ─────────────────────────────────────────────────
// Keyed by item.id so multiple items can have pending drafts simultaneously.
const itemDrafts     = ref({})  // { [itemId]: { drafts: [], saving: false } }
const dragOverTarget = ref(null) // 'add-{itemId}' | 'draft-{_id}'
let   _draftSeq      = 0

// Anchored "has surrounding transparent space" warning (Auto-Trim off) — a
// badge pinned to the corner of the design card that was just uploaded, not
// a page-level toast, so it reads right where the upload happened. The
// design strip scrolls horizontally (overflow-x: auto), which per the CSS
// spec forces overflow-y to clip too — an absolutely-positioned popup
// nested inside it would get cut off above the card. Rendered instead as a
// viewport-fixed element (via Teleport) at coordinates computed from the
// card's own position, so it escapes that clipping entirely.
const designWarnings = ref([]) // [{ key, message, top, left, placement: 'right'|'left' }]
const DESIGN_WARNING_POPUP_WIDTH = 240

function _showDesignWarning(itemId, printAreaName, message, attemptsLeft = 10) {
  const key = `${itemId}:${printAreaName}:${Date.now()}`
  nextTick(() => {
    const el = document.querySelector(`[data-design-card="${itemId}:${printAreaName}"]`)
    if (!el) {
      // The card this anchors to may not have reached the DOM yet (it's
      // added to item.designs in the same tick this was called from, but a
      // second re-render — e.g. once cancelDraft() removes the finished
      // draft — can still be pending). Retry a few times before giving up.
      if (attemptsLeft > 0) setTimeout(() => _showDesignWarning(itemId, printAreaName, message, attemptsLeft - 1), 100)
      return
    }
    const rect = el.getBoundingClientRect()
    const placement = (rect.right + DESIGN_WARNING_POPUP_WIDTH > window.innerWidth) ? 'left' : 'right'
    designWarnings.value.push({
      key, message, placement,
      top: rect.top,
      left: placement === 'right' ? rect.right : rect.left,
    })
    setTimeout(() => {
      designWarnings.value = designWarnings.value.filter(w => w.key !== key)
    }, 7000)
  })
}

function _getDrafts(itemId) { return itemDrafts.value[itemId]?.drafts || [] }
function _getSaving(itemId) { return itemDrafts.value[itemId]?.saving || false }
function _ensureBucket(itemId) {
  if (!itemDrafts.value[itemId]) itemDrafts.value[itemId] = { drafts: [], saving: false }
  return itemDrafts.value[itemId]
}

// Only the very first design on a NON-layout item, uploaded alone (not as
// part of a multi-file drop), gets a default area/scope (Front + All Shirts)
// — every other case (a later single upload, or any file in a batch of 2+,
// even the very first) leaves both unselected so the seller picks
// deliberately rather than risk missing a silently-wrong default (see
// item_has_matched_design). A Print Layout match is the one exception: it
// fixes exactly which areas exist (and how many files are needed) from the
// match itself, so there's nothing ambiguous left to ask about — ever, even
// across a batch drop — see addDesignFiles, which assigns each uploaded
// file to its area in order and always passes areaOverride for these.
function _makeDraft(item, file, isBatch, areaOverride) {
  const layoutAreas = printLayoutAreas(item)
  const isFirstUpload = !(item.designs?.length) && !_getDrafts(item.id).length
  const useDefault = !!layoutAreas || (isFirstUpload && !isBatch)
  const defaultArea = areaOverride
    || layoutAreas?.[0]
    || (item.available_print_areas?.find(a => a.is_default) || item.available_print_areas?.[0])?.name
    || 'Front'
  return {
    _id:             ++_draftSeq,
    file,
    preview:         URL.createObjectURL(file),
    print_area_name: useDefault ? defaultArea : null,
    // A Print Layout fixes which areas exist at all — nothing left to pick,
    // so the area trigger button is hidden for this draft (see the template).
    _fixedArea:      useDefault && !!layoutAreas,
    // A product with no catalog colors (DTF transfers, ornaments...) has no
    // real all/dark/light choice to make — the picker is hidden for these
    // (see the draft strip template), so this must never be left null or
    // saveAllDrafts' validation would block on a control the user can't reach.
    color_scope:     (useDefault || !hasProductColors(item)) ? 'all' : null,
    specific_colors: [],
    error:           '',
  }
}

// A Print Layout with more than one area (e.g. "Front + Back") needs every
// area filled before Save makes sense — rather than making the seller open
// the area picker once per area, the remaining areas show up right away as
// empty, pre-labeled upload slots (see the draft strip template).
function _makeEmptyDraft(item, areaName) {
  return {
    _id:             ++_draftSeq,
    file:            null,
    preview:         null,
    print_area_name: areaName,
    _fixedArea:      true,
    color_scope:     hasProductColors(item) ? null : 'all',
    specific_colors: [],
    error:           '',
  }
}

// A Print Layout match fixes exactly how many design slots an item needs —
// unlike a regular shirt (any number of designs, added freely), so those
// slots appear right away, as soon as the item is matched, rather than
// waiting for the seller to drop a first file to discover there's a second
// area (see addDesignFiles for the upload-time counterpart, and the "+ add
// slot" template guard which this is why hides for these items).
function ensureLayoutEmptySlots(item) {
  const layoutAreas = printLayoutAreas(item)
  if (!layoutAreas) return
  const bucket = _ensureBucket(item.id)
  const covered = new Set((item.designs || []).map(d => d.print_area_name))
  const draftAreas = new Set(bucket.drafts.map(d => d.print_area_name))
  for (const area of layoutAreas) {
    if (!covered.has(area) && !draftAreas.has(area)) bucket.drafts.push(_makeEmptyDraft(item, area))
  }
}
function ensureLayoutEmptySlotsForOrder(order) {
  for (const item of order.items || []) ensureLayoutEmptySlots(item)
}

const MAX_DESIGN_BYTES = 20 * 1024 * 1024  // 20 MB

function _checkDesignFile(file) {
  if (!file.name.toLowerCase().endsWith('.png') && file.type !== 'image/png') {
    actionError.value = t('orders.design.notPngFile', { name: file.name })
    return false
  }
  if (file.size > MAX_DESIGN_BYTES) {
    actionError.value = t('orders.design.fileTooLarge', { name: file.name, size: (file.size / 1024 / 1024).toFixed(1) })
    return false
  }
  return true
}

function addDesignFiles(item, files) {
  if (!files?.length) return
  actionError.value = ''
  const valid = Array.from(files).filter(f => _checkDesignFile(f))
  if (!valid.length) return
  const bucket = _ensureBucket(item.id)
  const layoutAreas = printLayoutAreas(item)

  if (layoutAreas) {
    // Print Layout match: which area each file belongs to is never
    // ambiguous — fill any already-waiting empty slot first (area order),
    // then create new ones as needed, whether this is a single upload or a
    // whole batch dropped at once.
    for (const f of valid) {
      const emptySlot = bucket.drafts.find(d => d._fixedArea && !d.file)
      if (emptySlot) {
        emptySlot.file    = f
        emptySlot.preview = URL.createObjectURL(f)
      } else {
        const filledAreas = new Set(bucket.drafts.filter(d => d.file).map(d => d.print_area_name))
        const nextArea = layoutAreas.find(a => !filledAreas.has(a)) || layoutAreas[0]
        bucket.drafts.push(_makeDraft(item, f, false, nextArea))
      }
    }
    // Any area with no slot at all yet (e.g. the very first upload for a
    // combo match) gets an empty one ready to go — no manual "+" needed.
    const presentAreas = new Set(bucket.drafts.map(d => d.print_area_name))
    for (const area of layoutAreas) {
      if (!presentAreas.has(area)) bucket.drafts.push(_makeEmptyDraft(item, area))
    }
    return
  }

  const isBatch = valid.length > 1
  for (const f of valid) bucket.drafts.push(_makeDraft(item, f, isBatch))
}

function replaceDraftFile(item, draftId, files) {
  const bucket = _ensureBucket(item.id)
  const idx = bucket.drafts.findIndex(d => d._id === draftId)
  if (idx < 0) return
  actionError.value = ''
  const valid = Array.from(files).filter(f => _checkDesignFile(f))
  if (!valid.length) return
  const draft = bucket.drafts[idx]
  if (draft.preview) URL.revokeObjectURL(draft.preview)
  draft.file    = valid[0]
  draft.preview = URL.createObjectURL(valid[0])
  draft.error   = ''
  const isBatch = valid.length > 1
  for (let i = 1; i < valid.length; i++) bucket.drafts.push(_makeDraft(item, valid[i], isBatch))
}

function cancelDraft(itemId, draftId) {
  const bucket = itemDrafts.value[itemId]
  if (!bucket) return
  const idx = bucket.drafts.findIndex(d => d._id === draftId)
  if (idx < 0) return
  URL.revokeObjectURL(bucket.drafts[idx].preview)
  bucket.drafts.splice(idx, 1)
  if (!bucket.drafts.length) delete itemDrafts.value[itemId]
  if (draftPickerOpenId.value === draftId) draftPickerOpenId.value = null
}

function cancelAllDrafts(itemId = null) {
  if (itemId) {
    const bucket = itemDrafts.value[itemId]
    if (bucket) {
      bucket.drafts.forEach(d => URL.revokeObjectURL(d.preview))
      delete itemDrafts.value[itemId]
    }
  } else {
    for (const bucket of Object.values(itemDrafts.value)) {
      bucket.drafts.forEach(d => URL.revokeObjectURL(d.preview))
    }
    itemDrafts.value = {}
  }
}

async function _saveSingleDraft(order, item, draftId) {
  const draft = itemDrafts.value[item.id]?.drafts.find(d => d._id === draftId)
  if (!draft) return true  // already removed — treat as success
  draft.error = ''
  const fd = new FormData()
  fd.append('file',                  draft.file)
  fd.append('print_area_name',       draft.print_area_name)
  fd.append('color_scope',           draft.color_scope)
  fd.append('specific_colors',       draft.color_scope === 'specific' ? draft.specific_colors.join(',') : '')
  fd.append('personalization_match', item.personalization || '')
  fd.append('save_to_library',       'true')
  try {
    const { data } = await ordersApi.uploadDesign(order.id, item.id, fd)
    if (data.upload_warning) _showDesignWarning(item.id, draft.print_area_name, data.upload_warning)
    const entry = {
      id:              data.sku_design,
      print_area_name: draft.print_area_name,
      file:            data.file,
      file_name:       data.file_name,
      color_scope:     draft.color_scope,
      specific_color:  draft.color_scope === 'specific' ? draft.specific_colors.join(', ') : '',
      is_matched:      _isDesignMatchedForItem(item, draft.color_scope, draft.specific_colors),
    }
    if (!item.designs) item.designs = []
    if (entry.id) {
      const ei = item.designs.findIndex(d => d.id === entry.id)
      if (ei >= 0) item.designs.splice(ei, 1, entry)
      else {
        const insertAt = item.designs.findIndex(
          d => d.print_area_name === entry.print_area_name && !d.is_matched && entry.is_matched,
        )
        if (insertAt >= 0) item.designs.splice(insertAt, 0, entry)
        else item.designs.push(entry)
      }
    }
    cancelDraft(item.id, draftId)
    const oi = orders.value.findIndex(o => o.id === order.id)
    if (oi >= 0) orders.value[oi].has_design = true
    return data.retroactively_updated_order_ids ?? []
  } catch (e) {
    draft.error = e?.response?.data?.detail
      ?? e?.response?.data?.non_field_errors?.[0]
      ?? (e?.response?.status ? t('orders.design.serverError', { status: e.response.status }) : t('orders.design.uploadFailed'))
    return null
  }
}

// A save elsewhere (design upload w/ save-to-library, or a product match
// w/ "remember") can retroactively reach every OTHER still-pending order
// sharing the same SKU/variant combination — see
// apps.orders.services.retroactively_attach_design and
// retroactively_apply_product_mapping. If one of those orders is currently
// on this page, refresh it live instead of leaving it stale until the next
// page reload.
async function _refreshOrdersAfterRetroactiveMatch(orderIds) {
  for (const orderId of orderIds) {
    const oi = orders.value.findIndex(o => o.id === orderId)
    if (oi === -1) continue  // not currently loaded on this page
    try {
      const { data } = await ordersApi.detail(orderId)
      orders.value[oi].status        = data.status
      orders.value[oi].buyer_note    = data.buyer_note
      orders.value[oi].unmatched_count = data.items.filter(i => !i.is_matched && i.unit_price >= 0).length
      orders.value[oi].item_cost            = data.item_cost
      orders.value[oi].extra_print_area_fee = data.extra_print_area_fee
      data.items.forEach(di => {
        const ii = orders.value[oi].items.findIndex(i => i.id === di.id)
        if (ii !== -1) {
          Object.assign(orders.value[oi].items[ii], {
            is_matched:           di.is_matched,
            pc_product_name:      di.pc_product_name,
            pc_variant_size:      di.pc_variant_size,
            pc_variant_color:     di.pc_variant_color,
            pc_variant1_label:    di.pc_variant1_label,
            pc_variant2_label:    di.pc_variant2_label,
            pc_variant_weight_oz: di.pc_variant_weight_oz,
            pc_variant_is_dark:   di.pc_variant_is_dark,
            pc_variant_2_size:    di.pc_variant_2_size,
            pc_variant_2_color:   di.pc_variant_2_color,
            display_image_url:    di.display_image_url,
            personalization:      di.personalization,
            available_print_areas: di.available_print_areas ?? [],
            pc_product_colors:    di.pc_product_colors ?? [],
            designs:              di.designs ?? [],
          })
        }
      })
      ensureLayoutEmptySlotsForOrder(orders.value[oi])
      if (orders.value[oi].unmatched_count === 0) fetchRates(orders.value[oi])
    } catch { /* best-effort — a manual refresh still picks this up */ }
  }
}

async function saveAllDrafts(order, item) {
  const bucket = _ensureBucket(item.id)
  let hasError = false
  for (const draft of bucket.drafts) {
    if (!draft.file) {
      draft.error = t('orders.design.selectFileError')
      hasError = true
    } else if (!draft.print_area_name) {
      draft.error = t('orders.design.selectPrintAreaError')
      hasError = true
    } else if (!draft.color_scope) {
      draft.error = t('orders.design.selectColorError')
      hasError = true
    } else if (draft.color_scope === 'specific' && draft.specific_colors.length === 0) {
      draft.error = t('orders.design.selectAtLeastOneColorError')
      hasError = true
    }
  }
  if (hasError) return

  bucket.saving = true
  const touchedOrderIds = new Set()
  // Snapshot the ids — cancelDraft() mutates the array as each succeeds
  for (const id of bucket.drafts.map(d => d._id)) {
    const ids = await _saveSingleDraft(order, item, id)
    if (ids) ids.forEach(oid => touchedOrderIds.add(oid))
  }
  bucket.saving = false
  if (touchedOrderIds.size) await _refreshOrdersAfterRetroactiveMatch([...touchedOrderIds])
}

// ── Canva auto-generate (personalized items with a mapped design) ────────────
// step: 'loading' (first parse/generate call in flight) | 'review' (text was
// ambiguous — editable textarea shown) | 'preview' (PNG ready) | 'error'.
const canvaModal = ref(null) // { order, item }
const canvaStep       = ref('loading')
const canvaReviewText = ref('')
const canvaParsed     = ref(null)
const canvaPreviewPng = ref('')
const canvaEditUrl    = ref('')
const canvaErrorMsg   = ref('')
const canvaBusy       = ref(false)

function closeCanvaModal() { canvaModal.value = null }

async function openCanvaModal(order, item) {
  canvaModal.value = { order, item }
  canvaStep.value = 'loading'
  canvaErrorMsg.value = ''
  await runCanvaGenerate()
}

async function runCanvaGenerate(textOverride) {
  const { order, item } = canvaModal.value
  canvaBusy.value = true
  canvaErrorMsg.value = ''
  try {
    const { data } = await canvaApi.generatePreview(order.id, item.id, textOverride ? { text: textOverride } : {})
    canvaParsed.value     = data.parsed
    canvaPreviewPng.value = data.png_base64
    canvaEditUrl.value    = data.canva_design_edit_url
    canvaStep.value = 'preview'
  } catch (e) {
    if (e?.response?.status === 422) {
      canvaParsed.value = e.response.data.parsed
      canvaReviewText.value = textOverride ?? item.personalization ?? ''
      canvaStep.value = 'review'
    } else {
      canvaErrorMsg.value = e?.response?.data?.detail ?? t('orders.canva.failedToGenerate')
      canvaStep.value = 'error'
    }
  } finally {
    canvaBusy.value = false
  }
}

function submitCanvaReview() {
  runCanvaGenerate(canvaReviewText.value)
}

function base64ToFile(base64, filename, mime) {
  const bytes = atob(base64)
  const arr = new Uint8Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i)
  return new File([arr], filename, { type: mime })
}

function confirmUseCanvaDesign() {
  const { item } = canvaModal.value
  const file = base64ToFile(canvaPreviewPng.value, 'canva-design.png', 'image/png')
  // Deliberately NOT _makeDraft()'s "first upload" auto-default (Front +
  // All Shirts) — a Canva-generated design is just as often a sleeve/back
  // design as a front one, so the area/color choice always stays explicit,
  // same as any other non-first upload. The normal draft strip (with its
  // own picker + Save button) takes over from here.
  const draft = {
    _id: ++_draftSeq,
    file,
    preview: URL.createObjectURL(file),
    print_area_name: null,
    color_scope: hasProductColors(item) ? null : 'all',
    specific_colors: [],
    error: '',
  }
  _ensureBucket(item.id).drafts.push(draft)
  closeCanvaModal()
}

// ── Custom design generator (native, non-Canva; personalized items with a
// configured per-SKU template — same flow/UX as the Canva generator above,
// but pure server-side rendering, no external account needed) ──────────────
const cdModal        = ref(null) // { order, item }
const cdStep         = ref('loading')
const cdReviewText   = ref('')
const cdParsed       = ref(null)
const cdPreviewPng   = ref('')
const cdErrorMsg     = ref('')
const cdBusy         = ref(false)
const cdTemplateId   = ref(null)
const cdLineSpacing  = ref(null)   // effective spacing used for the current preview
const cdSpacingSaved = ref(false)  // "saved as default" confirmation, resets per modal open
const CD_SPACING_STEP = 0.03

function closeCdModal() { cdModal.value = null }

async function openCdModal(order, item) {
  cdModal.value = { order, item }
  cdStep.value = 'loading'
  cdErrorMsg.value = ''
  cdReviewText.value = ''
  cdTemplateId.value = null
  cdLineSpacing.value = null
  cdSpacingSaved.value = false
  await runCdGenerate()
}

async function runCdGenerate(overrides = {}) {
  const { order, item } = cdModal.value
  cdBusy.value = true
  cdErrorMsg.value = ''
  const payload = {}
  if (cdReviewText.value) payload.text = cdReviewText.value
  if (overrides.lineSpacing != null) payload.line_spacing_ratio = overrides.lineSpacing
  try {
    const { data } = await customDesignApi.generatePreview(order.id, item.id, payload)
    cdParsed.value      = data.parsed
    cdPreviewPng.value  = data.png_base64
    cdTemplateId.value  = data.template_id
    cdLineSpacing.value = data.line_spacing_ratio
    cdStep.value = 'preview'
  } catch (e) {
    if (e?.response?.status === 422) {
      cdParsed.value = e.response.data.parsed
      cdReviewText.value = cdReviewText.value || item.personalization || ''
      cdStep.value = 'review'
    } else {
      cdErrorMsg.value = e?.response?.data?.detail ?? t('orders.customDesign.failedToGenerate')
      cdStep.value = 'error'
    }
  } finally {
    cdBusy.value = false
  }
}

function submitCdReview() {
  runCdGenerate()
}

function adjustCdSpacing(delta) {
  const next = Math.min(1, Math.max(-1, +(cdLineSpacing.value + delta).toFixed(2)))
  cdSpacingSaved.value = false
  runCdGenerate({ lineSpacing: next })
}

function submitCdSpacingInput() {
  const next = Math.min(1, Math.max(-1, +cdLineSpacing.value || 0))
  cdSpacingSaved.value = false
  runCdGenerate({ lineSpacing: next })
}

function editCdText() {
  const { item } = cdModal.value
  cdReviewText.value = cdReviewText.value || item.personalization || ''
  cdStep.value = 'review'
}

async function saveCdSpacingAsDefault() {
  if (cdTemplateId.value == null || cdLineSpacing.value == null) return
  const fd = new FormData()
  fd.append('line_spacing_ratio', cdLineSpacing.value)
  try {
    await customDesignApi.updateTemplate(cdTemplateId.value, fd)
    cdSpacingSaved.value = true
  } catch {
    showToast(t('orders.customDesign.failedToSaveSpacing'), { type: 'error' })
  }
}

function confirmUseCdDesign() {
  const { item } = cdModal.value
  const file = base64ToFile(cdPreviewPng.value, 'custom-design.png', 'image/png')
  // Same deliberate choice as the Canva flow — never auto-default the print
  // area/color, always leave it to an explicit pick via the normal draft strip.
  const draft = {
    _id: ++_draftSeq,
    file,
    preview: URL.createObjectURL(file),
    print_area_name: null,
    color_scope: hasProductColors(item) ? null : 'all',
    specific_colors: [],
    error: '',
  }
  _ensureBucket(item.id).drafts.push(draft)
  closeCdModal()
}

// ── Drag-to-scroll for design strip ──────────────────────────────────────────
let _scroll = { active: false, startX: 0, left: 0, el: null, dragged: false }
let _stripDraggedRecently = false  // suppresses the click that fires right after a drag ends

function onStripMouseDown(e) {
  _scroll = { active: true, startX: e.pageX, left: e.currentTarget.scrollLeft, el: e.currentTarget, dragged: false }
  e.currentTarget.style.cursor = 'grabbing'
  e.currentTarget.style.userSelect = 'none'
}
function onStripMouseMove(e) {
  if (!_scroll.active || _scroll.el !== e.currentTarget) return
  if (Math.abs(e.pageX - _scroll.startX) > 3) _scroll.dragged = true
  e.preventDefault()
  e.currentTarget.scrollLeft = _scroll.left - (e.pageX - _scroll.startX)
}
function onStripMouseUp(e) {
  if (_scroll.dragged) {
    _stripDraggedRecently = true
    // Close any open picker — strip scrolled so the picker position is stale
    draftPickerOpenId.value = null
    setTimeout(() => { _stripDraggedRecently = false }, 100)
  }
  _scroll.active = false
  e.currentTarget.style.cursor = 'grab'
  e.currentTarget.style.userSelect = ''
}
function onStripMouseLeave(e) {
  _scroll.active = false
  e.currentTarget.style.cursor = 'grab'
  e.currentTarget.style.userSelect = ''
}

function _isDesignMatchedForItem(item, colorScope, specificColors = []) {
  if (colorScope === 'all') return true
  const isDark = item.pc_variant_is_dark
  if (isDark === null || isDark === undefined) return false
  if (colorScope === 'dark')  return isDark === true
  if (colorScope === 'light') return isDark === false
  if (colorScope === 'specific') {
    const itemColor = (item.pc_variant_color || '').toLowerCase()
    return specificColors.some(c => c.toLowerCase() === itemColor)
  }
  return false
}

function scrollStrip(event, direction) {
  const strip = event.currentTarget.parentElement.querySelector('[data-scroll-strip]')
  if (strip) strip.scrollBy({ left: direction === 'left' ? -220 : 220, behavior: 'smooth' })
}

// Estimate whether a strip will overflow: each card is ~172px wide (160 + gap).
// +1 for the always-present add slot. If total estimated width > 600px, assume overflow.
function stripHasOverflow(item) {
  const savedCount = item.designs?.length || 0
  const draftCount = _getDrafts(item.id).length
  const total = savedCount + draftCount + 1  // +1 for add slot
  return total * 172 > 600
}

// Matched designs always first, regardless of print area — so a non-matched
// design (e.g. still scoped to the wrong color) never gets mistaken for the
// one that's actually in effect. Within each group, keep the product's own
// print-area order (Front, Back, Pocket, Neck, Left/Right Sleeve, ...).
function _areaOrderIndex(item, areaName) {
  const idx = (item.available_print_areas || []).findIndex(a => a.name === areaName)
  return idx >= 0 ? idx : (item.available_print_areas?.length || 0)
}
// "Back" always lands in the 2nd slot of its matched/unmatched group — never
// wherever its catalog print-area order would otherwise place it (e.g.
// Back+Pocket, Back+Neck, Back+Sleeve all show Back second, not first).
function _forceBackToSecond(arr, start, end) {
  if (end - start < 2) return
  const backIdx = arr.findIndex(
    (d, i) => i >= start && i < end && (d.print_area_name || '').trim().toLowerCase() === 'back',
  )
  if (backIdx === -1 || backIdx === start + 1) return
  const [back] = arr.splice(backIdx, 1)
  arr.splice(start + 1, 0, back)
}

function sortedDesigns(item) {
  const sorted = [...(item.designs || [])].sort((a, b) => {
    const matchedDiff = (b.is_matched ? 1 : 0) - (a.is_matched ? 1 : 0)
    if (matchedDiff !== 0) return matchedDiff
    return _areaOrderIndex(item, a.print_area_name) - _areaOrderIndex(item, b.print_area_name)
  })
  const matchedCount = sorted.filter(d => d.is_matched).length
  _forceBackToSecond(sorted, 0, matchedCount)
  _forceBackToSecond(sorted, matchedCount, sorted.length)
  return sorted
}

async function deleteDesign(order, item, design) {
  try {
    await ordersApi.deleteLibraryDesign(order.id, item.id, design.id)
    item.designs = item.designs.filter(d => d.id !== design.id)
  } catch {
    actionError.value = t('orders.errors.failedToDeleteDesign')
  }
}

// ── Design print-size popup ──────────────────────────────────────────────────
// Looked up by print_area_name, not design.id — the card's `designs` array mixes
// SkuDesign ids (editable/sub-user view) and OrderItemDesign ids (read-only view);
// print_area_name is the one key reliably present and unique per item either way.
const resizePopup = ref(null)       // { order, item, design, loading, error, catalog_size_in, min_size_in, max_size_in }
const resizeStyle = ref({})
const resizeDraft = ref(0)
const resizeAlwaysApply = ref(false)
const resizeSaving = ref(false)
const resizeError = ref('')

async function openResizePopup(order, item, design, event) {
  const POPUP_WIDTH = 230
  const rect = event.currentTarget.getBoundingClientRect()
  resizeStyle.value = {
    top:  `${rect.bottom + 4}px`,
    left: `${Math.max(8, Math.min(rect.left, window.innerWidth - POPUP_WIDTH - 8))}px`,
    width: `${POPUP_WIDTH}px`,
  }
  resizeError.value = ''
  resizeAlwaysApply.value = false
  resizePopup.value = { order, item, design, loading: true, error: false }
  try {
    const { data } = await ordersApi.getDesignSize(order.id, item.id, design.print_area_name)
    resizePopup.value = { order, item, design, loading: false, error: false, ...data }
    // No catalog default and no override yet (e.g. a DTF Back/Pocket area with
    // only a dropdown of options) — start from the first catalog option rather
    // than leaving the input blank/NaN.
    resizeDraft.value = data.current_size_in ?? data.available_sizes?.[0]?.size_in ?? 0
    resizeAlwaysApply.value = data.always_applied
  } catch (e) {
    resizeError.value = e?.response?.data?.detail || t('orders.resizePopup.couldNotLoad')
    resizePopup.value = { order, item, design, loading: false, error: true }
  }
}

function closeResizePopup() {
  resizePopup.value = null
}

function stepResize(delta) {
  if (!resizePopup.value) return
  const next = Math.round((Number(resizeDraft.value) + delta) * 100) / 100
  resizeDraft.value = Math.min(resizePopup.value.max_size_in, Math.max(resizePopup.value.min_size_in, next))
}

function clampResizeDraft() {
  if (!resizePopup.value) return
  let v = Number(resizeDraft.value)
  if (!Number.isFinite(v)) v = resizePopup.value.current_size_in
  resizeDraft.value = Math.min(resizePopup.value.max_size_in, Math.max(resizePopup.value.min_size_in, v))
}

async function onToggleResizeAlwaysApply() {
  if (!resizeAlwaysApply.value) return // turning it off needs no confirmation
  const ok = await confirmDialog({
    title: t('orders.confirm.applyResizeTitle'),
    message: t('orders.confirm.applyResizeMessage'),
    confirmText: t('orders.confirm.yesAlwaysUseThisSize'),
  })
  if (!ok) resizeAlwaysApply.value = false
}

async function saveResize() {
  if (!resizePopup.value) return
  resizeSaving.value = true
  resizeError.value = ''
  try {
    const { design, item, order } = resizePopup.value
    await ordersApi.setDesignSize(order.id, item.id, {
      print_area_name: design.print_area_name,
      size_in: resizeDraft.value,
      always_apply: resizeAlwaysApply.value,
    })
    resizePopup.value = null
  } catch (e) {
    resizeError.value = e?.response?.data?.size_in?.[0] || e?.response?.data?.detail || t('orders.resizePopup.couldNotSave')
  } finally {
    resizeSaving.value = false
  }
}

function toggleTitle(itemId) {
  expandedTitles.value = {
    ...expandedTitles.value,
    [itemId]: !expandedTitles.value[itemId],
  }
}

// ── Load stores ───────────────────────────────────────────────────────────────

async function loadStores() {
  try {
    let page = 1, results = []
    while (true) {
      const { data } = await shippingApi.stores({ page, page_size: 100 })
      const items = data.results ?? data
      results = results.concat(items)
      if (!data.next) break
      page++
    }
    stores.value = results
  } catch { stores.value = [] }
}

// ── Load orders ───────────────────────────────────────────────────────────────

function buildSubFilterParams() {
  switch (subFilter.value) {
    case 'unmatched':  return { matched: 'false' }
    case 'matched':    return { matched: 'true' }
    case 'no_design':  return { has_design: 'false' }
    case 'has_design': return { has_design: 'true' }
    case 'tagged':     return { tagged: 'true' }
    // A tag means "deliberately held back" — an order wearing one was never
    // really ready to send, even if its status happens to say 'ready'.
    case 'ready':      return { status: 'ready', tagged: 'false' }
    default:           return {}
  }
}

async function loadOrders() {
  loading.value     = true
  actionError.value = ''
  // Selection must survive a plain page/page-size change (that's the whole
  // point of "Select all pages") — only the functions that actually change
  // which orders match (tab/sub-filter/store/search) clear it themselves.
  try {
    const params = { tab: mainTab.value, page: page.value, page_size: pageSize.value }
    if (mainTab.value === 'new_orders') Object.assign(params, buildSubFilterParams())
    if (storeFilter.value) params.store  = storeFilter.value
    if (searchQ.value)     params.search = searchQ.value
    if (shippingFilter.value) params.shipping_category = shippingFilter.value
    const { data } = await ordersApi.list(params)
    orders.value     = data.results ?? data
    totalCount.value = data.count      ?? orders.value.length
    totalItemCount.value = data.total_items ?? 0
    orders.value.forEach(ensureLayoutEmptySlotsForOrder)
    // Auto-fetch rates for matched orders that don't have one yet
    if (mainTab.value === 'new_orders') {
      orders.value
        .filter(o => o.unmatched_count === 0 && !o.selected_carrier_code)
        .forEach(o => fetchRates(o))
    }
  } catch (e) {
    const msg = e?.response?.data?.detail ?? e?.response?.statusText ?? e?.message ?? t('orders.errors.unknownError')
    actionError.value = t('orders.errors.loadOrdersFailed', { message: msg })
  } finally {
    loading.value = false
  }
}

function closeAllDropdowns() {
  // All of these are position:fixed, anchored to a rect captured at open time —
  // scrolling detaches them from their trigger, so close them on scroll.
  actionsMenuOrder.value  = null
  tagSubmenuOpen.value    = false
  tagMenuOrder.value      = null
  originTooltipItem.value = null
  selectMenuOpen.value    = false
  moreActionsOpen.value   = false
  sortMenuOpen.value      = false
  draftPickerOpenId.value = null
  ratesModalOrder.value   = null
}

async function loadTabCounts() {
  try {
    const params = {}
    if (storeFilter.value) params.store  = storeFilter.value
    if (searchQ.value)     params.search = searchQ.value
    const { data } = await ordersApi.tabCounts(params)
    tabCounts.value = data
  } catch { /* badges are non-critical — keep previous counts on failure */ }
}

const readyForPrintSummary = ref({ count: 0, total: 0 })

async function loadReadyForPrintSummary() {
  try {
    const params = {}
    if (storeFilter.value) params.store  = storeFilter.value
    if (searchQ.value)     params.search = searchQ.value
    const { data } = await ordersApi.readyForPrintSummary(params)
    readyForPrintSummary.value = data
  } catch { /* non-critical — keep previous total on failure */ }
}

function refreshSummaries() { loadTabCounts(); loadReadyForPrintSummary() }

onMounted(() => {
  loadStores()
  loadOrders()
  refreshSummaries()
  loadTags()
  window.addEventListener('scroll', closeAllDropdowns, { passive: true })
  nowTickInterval = setInterval(() => { nowTick.value = Date.now() }, 60000)
})
onUnmounted(() => {
  window.removeEventListener('scroll', closeAllDropdowns)
  if (nowTickInterval) clearInterval(nowTickInterval)
})

// Landing here again from the sidebar's global search while already on this
// page reuses the same component instance (same route, only the query
// changes) — the refs above only read route.query once at setup, so without
// this watcher a second global search wouldn't do anything until some other
// action happened to reload the list.
watch(() => route.query, (q) => {
  if (q.tab === 'all') {
    mainTab.value = 'all'
    searchQ.value = q.search || ''
  } else if (mainTab.value !== 'all') {
    return
  } else {
    // Navigated away from "all" mode (e.g. the sidebar's own clear button)
    // without going through this page's own tab buttons — snap back to the
    // default tab instead of staying stuck on stale results.
    mainTab.value = 'new_orders'
    searchQ.value = ''
  }
  page.value = 1
  loadOrders(); refreshSummaries()
})

function setMainTab(t)   { mainTab.value = t; subFilter.value = ''; page.value = 1; selectedIds.value = new Set(); loadOrders() }
function setSubFilter(f) { subFilter.value = f; page.value = 1; selectedIds.value = new Set(); loadOrders() }
function setStore(s)     { storeFilter.value = s; page.value = 1; selectedIds.value = new Set(); loadOrders(); refreshSummaries() }
function doSearch()     { page.value = 1; selectedIds.value = new Set(); loadOrders(); refreshSummaries() }
function clearSearch()  { searchQ.value = ''; doSearch() }

let searchDebounceTimer = null
watch(searchQ, () => {
  clearTimeout(searchDebounceTimer)
  searchDebounceTimer = setTimeout(doSearch, 400)
})

// ── Sorting ──────────────────────────────────────────────────────────────────

const SORT_OPTIONS = computed(() => [
  { key: 'newest', label: t('orders.sortOptions.newest') },
  { key: 'oldest', label: t('orders.sortOptions.oldest') },
  { key: 'status', label: t('orders.sortOptions.status') },
])

const SHIPPING_FILTER_OPTIONS = computed(() => [
  { key: 'expedited', label: t('orders.shippingFilterOptions.expedited') },
  { key: '',          label: t('orders.shippingFilterOptions.all') },
])
const shippingFilter = ref('')

const sortBy = ref('newest')

function statusPriority(o) {
  if (o.unmatched_count) return 0
  if (!o.has_design) return 1
  return 2
}

const sortedOrders = computed(() => {
  const arr = [...orders.value]
  if (sortBy.value === 'oldest') {
    arr.sort((a, b) => new Date(a.ordered_at || 0) - new Date(b.ordered_at || 0))
  } else if (sortBy.value === 'status') {
    arr.sort((a, b) => statusPriority(a) - statusPriority(b))
  } else {
    arr.sort((a, b) => new Date(b.ordered_at || 0) - new Date(a.ordered_at || 0))
  }
  return arr
})

// ── Group by ordered_at date ──────────────────────────────────────────────────

const grouped = computed(() => {
  if (sortBy.value === 'status') {
    return [{ key: 'status', orders: sortedOrders.value }]
  }
  const map = {}, keys = []
  for (const o of sortedOrders.value) {
    const key = o.ordered_at?.slice(0, 10) || '0000-00-00'
    if (!map[key]) { map[key] = []; keys.push(key) }
    map[key].push(o)
  }
  keys.sort()
  if (sortBy.value !== 'oldest') keys.reverse()
  return keys.map(k => ({ key: k, orders: map[k] }))
})

function dateLabel(key) {
  if (key === '0000-00-00') return t('orders.group.unknownDate')
  return new Date(key + 'T12:00:00').toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  })
}

function isOverdue(d)    { return d && new Date(d) < new Date() }

function formatDate(d) {
  if (!d) return null
  return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatOptions(raw) {
  if (!raw || typeof raw !== 'object') return []
  return Object.entries(raw).filter(([, v]) => v && v !== 'null')
}

function isUrl(v) {
  return typeof v === 'string' && /^https?:\/\//i.test(v.trim())
}

// Sellers name their own per-order custom fields however they like (CUSTOM,
// PHOTO, NOTE, ...) — anything in raw_options that isn't one of the store's
// own real variation axes (however it names them, e.g. "Item & Size",
// "Clothing Color") is customer-specific info the seller needs to see, same
// as the standard "Personalization" field, which has its own editable block
// above this one. Once matched, the backend already knows exactly which
// option names are the store's saved variation axes (from its own mapping
// rules) and sends only the genuine extras as item.extra_options — no
// client-side keyword guessing needed.
function extraPersonalizationEntries(item) {
  return Object.entries(item.extra_options || {})
    .map(([key, value]) => ({ key, value }))
}

function splitTitle(title) {
  if (!title || title.length <= 40) return { line1: title || '', line2: '' }
  const mid = Math.floor(title.length / 2)
  const before = title.lastIndexOf(' ', mid)
  const after  = title.indexOf(' ', mid)
  let breakAt
  if (before === -1 && after === -1) return { line1: title, line2: '' }
  if (before === -1) breakAt = after
  else if (after === -1) breakAt = before
  else breakAt = (mid - before <= after - mid) ? before : after
  return { line1: title.slice(0, breakAt).trim(), line2: title.slice(breakAt + 1).trim() }
}

// ── Carrier display (logo + name) ────────────────────────────────────────────

// ── Original listing tooltip ─────────────────────────────────────────────────

const originTooltipItem  = ref(null)
const originTooltipStyle = ref({})

function showOriginTooltip(item, event) {
  const rect = event.currentTarget.getBoundingClientRect()
  originTooltipStyle.value = {
    top:  dropdownTop(rect, 120),
    left: `${rect.left}px`,
  }
  originTooltipItem.value = item
}

function hideOriginTooltip() {
  originTooltipItem.value = null
}

// ── Shipping rates ────────────────────────────────────────────────────────────

const ratesMap        = ref({})   // { [orderId]: { loading, rates, error } }
const ratesModalOrder = ref(null) // order with the floating rates panel open
const ratesModalStyle = ref({})

function orderRateState(orderId) {
  return ratesMap.value[orderId] || { loading: false, rates: [], error: '' }
}

// ── Per-order actions menu (⋮) ───────────────────────────────────────────────

const actionsMenuOrder = ref(null)
const actionsMenuStyle = ref({})
const tagSubmenuOpen   = ref(false)
const tagSubmenuStyle  = ref({})

// ── Shipping label upload (seller already bought it elsewhere) ─────────────────
const labelUploadTarget = ref(null)
const labelFileInputEl  = ref(null)
const labelPreviewUrls  = ref({})   // order id -> object URL | '' (failed) | undefined (not fetched)
const labelPanelIndex   = ref({})   // order id -> 0 (label) | 1 (address)

function openActionsMenu(order, event) {
  tagSubmenuOpen.value = false
  if (actionsMenuOrder.value?.id === order.id) {
    actionsMenuOrder.value = null
    return
  }
  const MENU_WIDTH = 190
  const rect = event.currentTarget.getBoundingClientRect()
  actionsMenuStyle.value = {
    top:   dropdownTop(rect, 180),
    left:  `${Math.max(8, rect.right - MENU_WIDTH)}px`,
    width: `${MENU_WIDTH}px`,
  }
  actionsMenuOrder.value = order
}

// Flyout to the LEFT of the actions menu (which is itself right-anchored near
// the ⋮ button) — own fixed position computed from the "Add Tag" row's rect,
// not nested inside the actions menu panel (its overflow-hidden would clip it).
function toggleTagSubmenu(event) {
  if (tagSubmenuOpen.value) {
    tagSubmenuOpen.value = false
    return
  }
  const SUBMENU_WIDTH = 190
  const rect = event.currentTarget.getBoundingClientRect()
  tagSubmenuStyle.value = {
    top:   `${rect.top}px`,
    left:  `${Math.max(8, rect.left - SUBMENU_WIDTH - 4)}px`,
    width: `${SUBMENU_WIDTH}px`,
  }
  tagSubmenuOpen.value = true
}

// Floating (Teleport-to-body, position:fixed) like the other menus in this file —
// an in-card absolute panel got clipped by the card's own `overflow-hidden`
// (needed to round its corners), which made a multi-rate list unusable.
function openRatesModal(order, event) {
  if (ratesModalOrder.value?.id === order.id) {
    ratesModalOrder.value = null
    return
  }
  const rect = event.currentTarget.getBoundingClientRect()
  ratesModalStyle.value = {
    top:   dropdownTop(rect, 320),
    left:  `${rect.left}px`,
    width: `${rect.width}px`,
  }
  ratesModalOrder.value = order
  if (!orderRateState(order.id).rates.length && !orderRateState(order.id).loading)
    fetchRates(order)
}

async function fetchRates(order) {
  const billableItems = order.items.filter(i => i.unit_price >= 0 && i.is_matched)
  const totalWeight   = billableItems.reduce((s, i) => s + (i.pc_variant_weight_oz || 0) * i.quantity, 0)

  if (!totalWeight) {
    ratesMap.value[order.id] = { loading: false, rates: [], error: t('orders.errors.productWeightsNotConfigured') }
    return
  }

  ratesMap.value[order.id] = { loading: true, rates: [], error: '' }
  try {
    const { data } = await shippingApi.rates({
      ship_to_country:     order.ship_to_country     || 'US',
      ship_to_postal_code: order.ship_to_postal_code || '',
      weight_oz:           totalWeight,
      order_id:            order.id,
    })
    ratesMap.value[order.id] = { loading: false, rates: data.rates || [], error: '' }

    if (!order.selected_carrier_code) {
      // Auto-apply the sub-user's configured default if nothing is selected yet —
      // falling back to the cheapest rate (already sorted ascending by the API) when
      // no default is configured for this category, so switching to a category with
      // no configured default (e.g. after a Standard/Priority/Express change) never
      // leaves the order sitting unselected.
      const rates = data.rates || []
      const defaultRate = rates.find(r => r.is_default) || rates[0]
      if (defaultRate) await selectShipping(order, defaultRate)
    } else {
      // Sync stored shipping_cost with the freshly fetched rate for the
      // already-selected service, in case it changed (e.g. weight updated since selection)
      const currentRate = (data.rates || []).find(
        r => r.carrier_code === order.selected_carrier_code && r.service_code === order.selected_service_code
      )
      if (currentRate && Number(currentRate.displayed_rate) !== Number(order.shipping_cost)) {
        await selectShipping(order, currentRate)
      }
    }
  } catch (e) {
    ratesMap.value[order.id] = {
      loading: false, rates: [],
      error: e?.response?.data?.detail ?? t('orders.errors.failedToFetchRates'),
    }
  }
}

function titleCase(s) {
  return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

// "Standard Shipping" -> "Standard" — the "Req. Shipping:" label already says
// "Shipping", no need to repeat it in the value.
function formatRequestedService(s) {
  return (s || '').replace(/\s*shipping\s*$/i, '').trim() || s
}

const SHIPPING_CATEGORIES = computed(() => [
  { value: 'standard', label: t('orders.shippingCategories.standard') },
  { value: 'priority', label: t('orders.shippingCategories.priority') },
  { value: 'express',  label: t('orders.shippingCategories.express') },
])
const categoryChangingId = ref(null)

// Rush/downgrade the shipping speed for this order (Standard/Priority/Express).
// Internal only — never changes what the marketplace was told the customer
// ordered. The backend clears the current selection and re-picks a rate for
// the new category in its own background pass; fetchRates() below re-shops it
// immediately too (and applies the new default) so the UI doesn't sit on a
// stale price waiting for that background pass to land.
async function changeShippingCategory(order, category) {
  categoryChangingId.value = order.id
  try {
    const { data } = await ordersApi.setShippingCategory(order.id, category)
    const oi = orders.value.findIndex(o => o.id === order.id)
    if (oi !== -1) {
      Object.assign(orders.value[oi], {
        shipping_category_override: data.shipping_category_override,
        shipping_category:          data.shipping_category ?? category,
        selected_carrier_code:      '',
        selected_service_code:      '',
        selected_service_name:      '',
        shipping_cost:              null,
      })
      ratesMap.value[order.id] = { loading: false, rates: [], error: '' }
      await fetchRates(orders.value[oi])
    }
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('orders.errors.failedToChangeShippingCategory')
  } finally {
    categoryChangingId.value = null
  }
}

const selectingShippingId = ref(null)

async function selectShipping(order, rate) {
  selectingShippingId.value = order.id
  try {
    await ordersApi.selectShipping(order.id, {
      carrier_code:   rate.carrier_code,
      service_code:   rate.service_code,
      displayed_rate: rate.displayed_rate,
      base_rate:      rate.base_rate,
      provider:       rate.provider,
    })
    const oi = orders.value.findIndex(o => o.id === order.id)
    if (oi !== -1) {
      orders.value[oi].selected_carrier_code = rate.carrier_code
      orders.value[oi].selected_service_code = rate.service_code
      orders.value[oi].selected_service_name = titleCase(rate.service_name || rate.service_code)
      orders.value[oi].shipping_cost         = rate.displayed_rate
      orders.value[oi].shipping_cost_raw     = rate.base_rate
    }
  } catch {
    actionError.value = t('orders.errors.failedToSelectShipping')
  } finally {
    selectingShippingId.value = null
  }
}

// ── Auto-match ────────────────────────────────────────────────────────────────

const autoMatchLoadingId  = ref(null)

async function runAutoMatch(order) {
  autoMatchLoadingId.value = order.id
  actionError.value = ''
  try {
    await ordersApi.autoMatch(order.id)
    const { data } = await ordersApi.detail(order.id)
    const idx = orders.value.findIndex(o => o.id === order.id)
    if (idx !== -1) {
      orders.value[idx].status     = data.status
      orders.value[idx].buyer_note = data.buyer_note
      orders.value[idx].unmatched_count = data.items.filter(i => !i.is_matched && i.unit_price >= 0).length
      orders.value[idx].item_cost            = data.item_cost
      orders.value[idx].extra_print_area_fee = data.extra_print_area_fee
      data.items.forEach(di => {
        const ii = orders.value[idx].items.findIndex(i => i.id === di.id)
        if (ii !== -1) {
          Object.assign(orders.value[idx].items[ii], {
            is_matched:            di.is_matched,
            pc_product_name:       di.pc_product_name,
            pc_variant_size:       di.pc_variant_size,
            pc_variant_color:      di.pc_variant_color,
            pc_variant1_label:     di.pc_variant1_label,
            pc_variant2_label:     di.pc_variant2_label,
            pc_variant_weight_oz:  di.pc_variant_weight_oz,
            display_image_url:     di.display_image_url,
            personalization:       di.personalization,
          })
        }
      })
    }
    if (idx !== -1 && orders.value[idx].unmatched_count === 0)
      fetchRates(orders.value[idx])
  } catch { actionError.value = t('orders.errors.autoMatchFailed') }
  finally { autoMatchLoadingId.value = null }
}

// ── Send to print ─────────────────────────────────────────────────────────────

async function sendToPrint(order) {
  actionError.value = ''
  try {
    const { data } = await ordersApi.sendToPrint(order.id)
    const idx = orders.value.findIndex(o => o.id === order.id)
    if (idx !== -1) orders.value[idx].status = data.status
    order.sendError = ''
    refreshSummaries()
    return true
  } catch (e) {
    const msg = e?.response?.data?.detail ?? t('orders.errors.failedToSendToPrint')
    actionError.value = msg
    order.sendError = msg
    return false
  }
}

// Scrolls a specific order card into view and flashes it — same idea as a form
// jumping to its first invalid field — so one failure among many selected
// orders (e.g. a 50-order bulk send) isn't lost in the list.
const flashOrderId = ref(null)

function scrollToOrder(orderId) {
  const el = document.getElementById(`order-card-${orderId}`)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  flashOrderId.value = orderId
  setTimeout(() => {
    if (flashOrderId.value === orderId) flashOrderId.value = null
  }, 2500)
}

// ── Send to Print confirmation ──────────────────────────────────────────────────

const sendConfirmOrders  = ref([])
const sendConfirmLoading = ref(false)

const sendConfirmTotal = computed(() =>
  sendConfirmOrders.value.reduce((sum, o) => sum + orderCostTotal(o), 0)
)

function openSendConfirm(order) {
  sendConfirmOrders.value = [order]
}

function closeSendConfirm() {
  if (sendConfirmLoading.value) return
  sendConfirmOrders.value = []
}

async function confirmSendToPrint() {
  sendConfirmLoading.value = true
  bulkSending.value        = true
  const failed = []
  for (const order of sendConfirmOrders.value) {
    const ok = await sendToPrint(order)
    if (!ok) failed.push(order)
  }
  sendConfirmLoading.value = false
  bulkSending.value        = false
  // Keep failed orders selected (and visible) instead of clearing everything —
  // only the ones that actually sent drop out of the selection.
  selectedIds.value        = new Set(failed.map(o => o.id))
  sendConfirmOrders.value  = []
  if (failed.length) {
    actionError.value = failed.length === 1
      ? t('orders.errors.failedToSendNamedToPrint', { name: failed[0].external_order_number || failed[0].shipstation_order_number })
      : t('orders.errors.failedToSendMultipleToPrint', { count: failed.length })
    scrollToOrder(failed[0].id)
  }
}

// ── Recall (pull back to New Orders before the PC has started production) ──────

const recallLoadingId = ref(null)

async function recallOrder(order) {
  recallLoadingId.value = order.id
  actionError.value     = ''
  try {
    const { data } = await ordersApi.recall(order.id)
    const idx = orders.value.findIndex(o => o.id === order.id)
    if (idx !== -1) orders.value[idx].status = data.status
    refreshSummaries()
  } catch (e) {
    actionError.value = e?.response?.data?.detail ?? t('orders.errors.failedToRecallOrder')
  } finally { recallLoadingId.value = null }
}

function triggerLabelUpload(order) {
  labelUploadTarget.value = order
  labelFileInputEl.value?.click()
}

async function onLabelFileChosen(event) {
  const file = event.target.files[0]
  event.target.value = ''
  const order = labelUploadTarget.value
  if (!file || !order) return
  if (!(await confirmDialog({
    title: t('orders.confirm.useLabelTitle'),
    message: t('orders.confirm.useLabelMessage'),
    confirmText: t('orders.confirm.yesUseThisLabel'),
  }))) return
  const fd = new FormData()
  fd.append('label', file)
  try {
    const { data } = await ordersApi.uploadLabel(order.id, fd)
    Object.assign(order, data)
  } catch (e) {
    actionError.value = e?.response?.data?.detail || t('orders.errors.labelUploadFailed')
  }
}

async function removeLabel(order) {
  if (!(await confirmDialog({
    title: t('orders.confirm.removeLabelTitle'),
    message: t('orders.confirm.removeLabelMessage'),
    danger: true,
  }))) return
  try {
    const { data } = await ordersApi.removeLabel(order.id)
    Object.assign(order, data)
    delete labelPreviewUrls.value[order.id]
    delete labelPanelIndex.value[order.id]
  } catch (e) {
    actionError.value = e?.response?.data?.detail || t('orders.errors.failedToRemoveLabel')
  }
}

// Fires the preview fetch the first time an uploaded-label order's panel renders,
// then lets the :src binding pick up labelPreviewUrls once it resolves — see the
// "hidden span" call site in the template below.
function ensureLabelPreview(order) {
  if (labelPreviewUrls.value[order.id] !== undefined) return true
  labelPreviewUrls.value[order.id] = null
  ordersApi.labelPreview(order.id)
    .then(({ data }) => { labelPreviewUrls.value[order.id] = URL.createObjectURL(data) })
    .catch(() => { labelPreviewUrls.value[order.id] = '' })
  return true
}

function flipLabelPanel(order) {
  const cur = labelPanelIndex.value[order.id] || 0
  labelPanelIndex.value[order.id] = cur === 0 ? 1 : 0
}

// ── Bulk selection / bulk send to print ────────────────────────────────────────

const selectedIds = ref(new Set())
const bulkSending = ref(false)

const readyOrders = computed(() => orders.value.filter(o => o.status === 'ready'))

const allSelectedReady = computed(() => {
  const ids = [...selectedIds.value]
  if (!ids.length) return false
  return ids.every(id => orders.value.find(o => o.id === id)?.status === 'ready')
})

function toggleSelect(order) {
  const s = new Set(selectedIds.value)
  if (s.has(order.id)) s.delete(order.id)
  else s.add(order.id)
  selectedIds.value = s
}

function deselectAll() {
  selectedIds.value = new Set()
}

const pageAllSelected = computed(() =>
  orders.value.length > 0 && orders.value.every(o => selectedIds.value.has(o.id))
)

function toggleSelectAllOnPage() {
  if (pageAllSelected.value) deselectAll()
  else selectedIds.value = new Set(orders.value.map(o => o.id))
}

async function selectAllAcrossPages() {
  try {
    const params = { tab: mainTab.value }
    if (mainTab.value === 'new_orders') Object.assign(params, buildSubFilterParams())
    if (storeFilter.value) params.store  = storeFilter.value
    if (searchQ.value)     params.search = searchQ.value
    // Dedicated unpaginated endpoint — the list endpoint's page_size is capped
    // (see apps/core/pagination.py), which silently truncated this to 100.
    const { data } = await ordersApi.ids(params)
    selectedIds.value = new Set(data.ids)
  } catch { actionError.value = t('orders.errors.failedToSelectAllOrders') }
}

// ── Selection / More-actions dropdowns ──────────────────────────────────────────

const selectMenuOpen   = ref(false)
const selectMenuStyle  = ref({})
const moreActionsOpen  = ref(false)
const moreActionsStyle = ref({})

function toggleSelectMenu(event) {
  if (selectMenuOpen.value) { selectMenuOpen.value = false; return }
  const rect = event.currentTarget.getBoundingClientRect()
  selectMenuStyle.value = {
    top:  dropdownTop(rect, 120),
    left: `${rect.left}px`,
    width: '220px',
  }
  selectMenuOpen.value = true
  moreActionsOpen.value = false
}

function toggleMoreActionsMenu(event) {
  if (moreActionsOpen.value) { moreActionsOpen.value = false; return }
  const rect = event.currentTarget.getBoundingClientRect()
  moreActionsStyle.value = {
    top:  dropdownTop(rect, 140),
    left: `${rect.left}px`,
    width: '200px',
  }
  moreActionsOpen.value = true
  selectMenuOpen.value = false
}

const sortMenuOpen  = ref(false)
const sortMenuStyle = ref({})

function toggleSortMenu(event) {
  if (sortMenuOpen.value) { sortMenuOpen.value = false; return }
  const rect = event.currentTarget.getBoundingClientRect()
  sortMenuStyle.value = {
    top:   dropdownTop(rect, 180),
    right: `${document.documentElement.clientWidth - rect.right}px`,
    width: '200px',
  }
  sortMenuOpen.value = true
  selectMenuOpen.value = false
  moreActionsOpen.value = false
}

function setSortBy(key) {
  sortBy.value = key
  sortMenuOpen.value = false
}

const shippingFilterMenuOpen  = ref(false)
const shippingFilterMenuStyle = ref({})

function toggleShippingFilterMenu(event) {
  if (shippingFilterMenuOpen.value) { shippingFilterMenuOpen.value = false; return }
  const rect = event.currentTarget.getBoundingClientRect()
  shippingFilterMenuStyle.value = {
    top:   dropdownTop(rect, 140),
    right: `${document.documentElement.clientWidth - rect.right}px`,
    width: '180px',
  }
  shippingFilterMenuOpen.value = true
  sortMenuOpen.value = false
  selectMenuOpen.value = false
  moreActionsOpen.value = false
}

function setShippingFilter(key) {
  shippingFilter.value = key
  shippingFilterMenuOpen.value = false
  page.value = 1
  selectedIds.value = new Set()
  loadOrders()
}

function openBulkSendConfirm() {
  const ids = [...selectedIds.value]
  const list = ids
    .map(id => orders.value.find(o => o.id === id))
    .filter(o => o && o.status === 'ready')
  if (!list.length) return
  sendConfirmOrders.value = list
}

// ── Remove from platform ──────────────────────────────────────────────────────

const hideLoadingId = ref(null)

async function _removeOrder(order) {
  hideLoadingId.value = order.id
  try {
    await ordersApi.hide(order.id)
    orders.value = orders.value.filter(o => o.id !== order.id)
    totalCount.value = Math.max(0, totalCount.value - 1)
    if (selectedIds.value.has(order.id)) {
      const s = new Set(selectedIds.value)
      s.delete(order.id)
      selectedIds.value = s
    }
  } catch { actionError.value = t('orders.errors.failedToRemoveOrder') }
  finally { hideLoadingId.value = null }
}

async function hideOrder(order) {
  if (!(await confirmDialog({
    title: t('orders.confirm.removeOrderTitle', { number: order.shipstation_order_number }),
    message: t('orders.confirm.removeOrderMessage'),
  }))) return
  await _removeOrder(order)
}

async function bulkRemoveFromPlatform() {
  const ids = [...selectedIds.value]
  if (!ids.length) return
  if (!(await confirmDialog({
    title: t('orders.confirm.removeOrdersBulkTitle', { count: ids.length }),
    message: t('orders.confirm.removeOrdersBulkMessage'),
  }))) return
  bulkSending.value = true
  for (const id of ids) {
    const order = orders.value.find(o => o.id === id)
    if (order) await _removeOrder(order)
  }
  selectedIds.value = new Set(selectedIds.value)
  bulkSending.value = false
}

// ── Match modal ───────────────────────────────────────────────────────────────

const matchModal        = ref(false)
const matchOrderId      = ref(null)
const matchingItem      = ref(null)
const matchSearch       = ref('')
const matchProducts     = ref([])
const matchProductLoad  = ref(false)
const matchSelectedProd = ref(null)
const matchVariants     = ref([])
const matchVariantLoad  = ref(false)
const matchSelectedVar  = ref(null)
const matchSaving       = ref(false)
// true only when opened via "Edit Item" — that path only ever changes this
// one order's item and never touches the saved store+variant rule, so
// saveMatch() must skip the "apply to future orders?" question entirely.
const isQuickEdit       = ref(false)
const showQuickEditNotice = ref(false)

// Cold-start "which of these is a real variation?" step — only surfaces when
// the backend can't yet tell (no established rule for this store covers
// these field names). See saveMatch(): skipped entirely once a store has a
// template/established rule, since the backend then already knows.
const variationSelect   = ref(null)   // null, or { fields, establishedFields, checked: {name: bool} }
let variationResolve    = null

function askVariationKeys(fields, establishedFields) {
  variationSelect.value = {
    fields,
    establishedFields: establishedFields || {},
    checked: Object.fromEntries(Object.keys(fields).map(k => [k, false])),
  }
  return new Promise((resolve) => { variationResolve = resolve })
}
function confirmVariationKeys() {
  const chosen = Object.entries(variationSelect.value.checked).filter(([, v]) => v).map(([k]) => k)
  variationSelect.value = null
  variationResolve?.(chosen)
  variationResolve = null
}
function skipVariationKeys() {
  variationSelect.value = null
  variationResolve?.(null)
  variationResolve = null
}

async function openMatch(order, item) {
  matchOrderId.value      = order.id
  matchingItem.value      = item
  matchSearch.value       = ''
  matchSelectedProd.value = null
  matchVariants.value     = []
  matchSelectedVar.value  = null
  matchModal.value        = true
  isQuickEdit.value       = false
  showQuickEditNotice.value = false
  // Defensive: a freshly opened modal must never show a leftover "Saving..."
  // from a previous attempt — the Cancel/✕ buttons are now disabled while a
  // save is in flight, so this is a belt-and-suspenders reset only.
  matchSaving.value       = false
  await loadMatchProducts()
}

async function loadMatchProducts() {
  matchProductLoad.value = true
  try {
    const params = {}
    if (matchSearch.value) params.search = matchSearch.value
    const { data } = await catalogApi.subCatalog(params)
    matchProducts.value = data.results ?? data
  } catch { matchProducts.value = [] }
  finally { matchProductLoad.value = false }
}

async function selectProduct(product) {
  matchSelectedProd.value = product
  matchSelectedVar.value  = null
  matchSizeFilter.value   = null
  matchComboSelected.value = null
  matchComboVar1.value    = null
  matchComboVar2.value    = null
  matchVariants.value     = []
  matchVariantLoad.value  = true
  try {
    const { data } = await catalogApi.subCatalogProduct(product.id)
    matchVariants.value = data.variants ?? []
  } catch { matchVariants.value = [] }
  finally { matchVariantLoad.value = false }
}

const SIZE_ORDER = ['XS','S','SM','M','ML','L','XL','1X','1XL','2X','2XL','XXL','3X','3XL','XXXL','4XL','4X','5XL','5X','6XL']
function sizeRank(s) {
  const norm = (s||'').toUpperCase().trim()
  const i = SIZE_ORDER.indexOf(norm)
  if (i !== -1) return i
  const m = norm.match(/-?\d+(?:[.,]\d+)?/)
  return m ? 1000 + parseFloat(m[0].replace(',', '.')) : 9999
}
// Numeric "colors" (e.g. DTF's Transfer Size — "10 inch", "2 inch") must sort
// by magnitude, largest first, or string order puts "10 inch" before "2 inch";
// non-numeric colors (actual color names) keep alphabetical order.
function colorRank(s) {
  const m = (s || '').match(/-?\d+(?:[.,]\d+)?/)
  return m ? parseFloat(m[0].replace(',', '.')) : null
}
function compareByColor(a, b) {
  const ra = colorRank(a.color), rb = colorRank(b.color)
  if (ra !== null && rb !== null) return rb - ra
  return (a.color || '').localeCompare(b.color || '')
}
const sortedVariants = computed(() =>
  [...matchVariants.value].sort((a, b) => {
    const d = sizeRank(a.size) - sizeRank(b.size)
    return d !== 0 ? d : compareByColor(a, b)
  })
)

// Distinct "size"-axis values in display order — for a product with many of
// them (e.g. DTF's 6 Print Layouts × ~19 Transfer Sizes each), showing all
// size×color rows flattened at once is overwhelming. Buttoned up front, like
// a shirt's size picker, so only the chosen size's colors list below.
function sizeGroupOptions(variants) {
  const seen = []
  for (const v of variants) {
    if (v.size && !seen.includes(v.size)) seen.push(v.size)
  }
  return seen
}

// Real seller orders sometimes print two areas on one transfer (e.g. "Front +
// Sleeve") — the catalog itself only carries single-area Print Layout values
// (see dtf_print_layout_axis memory), so a combo is built here from two of
// them rather than being its own catalog variant. Only these 4 pairings are
// real (seen in actual seller data); a combo button only appears when BOTH
// its areas exist as single Layout values on the selected product.
const PRINT_LAYOUT_COMBOS = [['Front', 'Back'], ['Front', 'Sleeve'], ['Back', 'Sleeve'], ['Pocket', 'Back']]
function comboLayoutOptions(sizeOptions) {
  return PRINT_LAYOUT_COMBOS
    .filter(([a, b]) => sizeOptions.includes(a) && sizeOptions.includes(b))
    .map(([a, b]) => ({ key: `${a} + ${b}`, areas: [a, b] }))
}
const matchSizeFilter = ref(null)
const matchSizeOptions = computed(() => sizeGroupOptions(sortedVariants.value))
const matchDisplayVariants = computed(() => {
  if (matchSizeOptions.value.length <= 1) return sortedVariants.value
  return matchSizeFilter.value ? sortedVariants.value.filter(v => v.size === matchSizeFilter.value) : []
})
const matchComboOptions = computed(() => comboLayoutOptions(matchSizeOptions.value))
const matchComboSelected = ref(null)   // { key, areas: [a, b] } once a combo button is picked
const matchComboVar1 = ref(null)
const matchComboVar2 = ref(null)
const matchComboVariants1 = computed(() =>
  matchComboSelected.value ? sortedVariants.value.filter(v => v.size === matchComboSelected.value.areas[0]) : [])
const matchComboVariants2 = computed(() =>
  matchComboSelected.value ? sortedVariants.value.filter(v => v.size === matchComboSelected.value.areas[1]) : [])
const matchComboTotal = computed(() =>
  (Number(matchComboVar1.value?.cost) || 0) + (Number(matchComboVar2.value?.cost) || 0))

function selectMatchSize(s) {
  matchSizeFilter.value = s
  matchSelectedVar.value = null
  matchComboSelected.value = null
  matchComboVar1.value = null
  matchComboVar2.value = null
}
function selectMatchCombo(combo) {
  matchComboSelected.value = combo
  matchSizeFilter.value = null
  matchSelectedVar.value = null
  matchComboVar1.value = null
  matchComboVar2.value = null
}

// Null unless a usable selection exists — either a plain single variant, or
// a combo with BOTH areas' dropdowns filled in (a half-picked combo isn't
// enough to match on, since either area's price is still unknown).
function matchVariantPayload() {
  if (matchComboSelected.value) {
    if (!matchComboVar1.value || !matchComboVar2.value) return null
    return { pc_variant_id: matchComboVar1.value.id, pc_variant_2_id: matchComboVar2.value.id }
  }
  if (matchSelectedVar.value) return { pc_variant_id: matchSelectedVar.value.id }
  return null
}

async function saveMatch() {
  const payload = matchVariantPayload()
  if (!payload || !matchingItem.value) return

  // Edit Item never offers this — it only ever changes this one order's item.
  let remember = false
  if (!isQuickEdit.value) {
    remember = await confirmDialog({
      title: t('orders.confirm.applyMatchTitle'),
      message: t('orders.confirm.applyMatchMessage'),
      confirmText: t('orders.confirm.yesApplyToFutureOrders'),
      cancelText: t('orders.confirm.noJustThisOrder'),
    })
  }

  matchSaving.value = true
  actionError.value = ''
  try {
    const { data: matchResp } = await ordersApi.match(matchOrderId.value, [{
      item_id: matchingItem.value.id,
      ...payload,
      remember,
    }])
    let retroactiveOrderIds = matchResp.retroactively_updated_order_ids ?? []

    // The item itself is already matched at this point regardless of what
    // follows — this only decides whether a reusable store rule gets saved.
    const pending = matchResp.pending_variation_selection?.find(p => p.item_id === matchingItem.value.id)
    if (pending) {
      const chosen = await askVariationKeys(pending.candidate_fields, pending.established_fields)
      if (chosen !== null) {
        const { data: matchResp2 } = await ordersApi.match(matchOrderId.value, [{
          item_id: matchingItem.value.id,
          ...payload,
          remember:      true,
          variation_keys: chosen,
        }])
        retroactiveOrderIds = matchResp2.retroactively_updated_order_ids ?? []
      }
    }

    matchModal.value = false
    // Fetch fresh order data so all related fields (pc_product_name, labels, etc.) are fully loaded
    const { data } = await ordersApi.detail(matchOrderId.value)
    const oi = orders.value.findIndex(o => o.id === matchOrderId.value)
    if (oi !== -1) {
      orders.value[oi].status        = data.status
      orders.value[oi].buyer_note    = data.buyer_note
      orders.value[oi].unmatched_count = data.items.filter(i => !i.is_matched && i.unit_price >= 0).length
      orders.value[oi].item_cost            = data.item_cost
      orders.value[oi].extra_print_area_fee = data.extra_print_area_fee
      data.items.forEach(di => {
        const ii = orders.value[oi].items.findIndex(i => i.id === di.id)
        if (ii !== -1) {
          Object.assign(orders.value[oi].items[ii], {
            is_matched:           di.is_matched,
            pc_product_name:      di.pc_product_name,
            pc_variant_size:      di.pc_variant_size,
            pc_variant_color:     di.pc_variant_color,
            pc_variant1_label:    di.pc_variant1_label,
            pc_variant2_label:    di.pc_variant2_label,
            pc_variant_weight_oz: di.pc_variant_weight_oz,
            pc_variant_is_dark:   di.pc_variant_is_dark,
            pc_variant_2_size:    di.pc_variant_2_size,
            pc_variant_2_color:   di.pc_variant_2_color,
            display_image_url:    di.display_image_url,
            personalization:      di.personalization,
            available_print_areas: di.available_print_areas ?? [],
            pc_product_colors:    di.pc_product_colors ?? [],
            designs:              di.designs ?? [],
          })
        }
      })
      ensureLayoutEmptySlotsForOrder(orders.value[oi])
      if (orders.value[oi].unmatched_count === 0)
        fetchRates(orders.value[oi])
    }
    if (retroactiveOrderIds.length) await _refreshOrdersAfterRetroactiveMatch(retroactiveOrderIds)
  } catch (e) {
    actionError.value = e?.response?.data?.detail ?? t('orders.errors.matchFailed')
  } finally { matchSaving.value = false }
}

// ── Add Item modal (covers both "clone this item" and "+ Add Item" — same
// mechanism: pick a catalog product, its image becomes the item image, and a
// generic editable placeholder stands in for a marketplace title) ──────────────

const addItemModal        = ref(false)
const addItemOrderId      = ref(null)
const addItemSearch       = ref('')
const addItemProducts     = ref([])
const addItemProductLoad  = ref(false)
const addItemSelectedProd = ref(null)
const addItemVariants     = ref([])
const addItemVariantLoad  = ref(false)
const addItemSelectedVar  = ref(null)
const addItemName         = ref(t('orders.addItemModal.defaultName'))
const addItemSku          = ref('')
const addItemQty          = ref(1)
const addItemSaving       = ref(false)

// The Match Item / Add Item modals sit over the order list, but the page
// behind them was still scrollable while one was open — lock it for as
// long as either is open.
watch([matchModal, addItemModal], ([m, a]) => {
  document.body.style.overflow = (m || a) ? 'hidden' : ''
})
onUnmounted(() => { document.body.style.overflow = '' })

function openAddItem(order) {
  addItemOrderId.value      = order.id
  addItemSearch.value       = ''
  addItemSelectedProd.value = null
  addItemVariants.value     = []
  addItemSelectedVar.value  = null
  addItemComboSelected.value = null
  addItemComboVar1.value    = null
  addItemComboVar2.value    = null
  addItemName.value         = t('orders.addItemModal.defaultName')
  addItemSku.value          = ''
  addItemQty.value          = 1
  addItemModal.value        = true
  addItemSaving.value       = false
  loadAddItemProducts()
}

async function loadAddItemProducts() {
  addItemProductLoad.value = true
  try {
    const params = {}
    if (addItemSearch.value) params.search = addItemSearch.value
    const { data } = await catalogApi.subCatalog(params)
    addItemProducts.value = data.results ?? data
  } catch { addItemProducts.value = [] }
  finally { addItemProductLoad.value = false }
}

async function selectAddItemProduct(product) {
  addItemSelectedProd.value = product
  addItemSelectedVar.value  = null
  addItemSizeFilter.value   = null
  addItemComboSelected.value = null
  addItemComboVar1.value    = null
  addItemComboVar2.value    = null
  addItemVariants.value     = []
  addItemVariantLoad.value  = true
  try {
    const { data } = await catalogApi.subCatalogProduct(product.id)
    addItemVariants.value = data.variants ?? []
  } catch { addItemVariants.value = [] }
  finally { addItemVariantLoad.value = false }
}

const addItemSortedVariants = computed(() =>
  [...addItemVariants.value].sort((a, b) => {
    const d = sizeRank(a.size) - sizeRank(b.size)
    return d !== 0 ? d : compareByColor(a, b)
  })
)
const addItemSizeFilter = ref(null)
const addItemSizeOptions = computed(() => sizeGroupOptions(addItemSortedVariants.value))
const addItemDisplayVariants = computed(() => {
  if (addItemSizeOptions.value.length <= 1) return addItemSortedVariants.value
  return addItemSizeFilter.value ? addItemSortedVariants.value.filter(v => v.size === addItemSizeFilter.value) : []
})
const addItemComboOptions = computed(() => comboLayoutOptions(addItemSizeOptions.value))
const addItemComboSelected = ref(null)
const addItemComboVar1 = ref(null)
const addItemComboVar2 = ref(null)
const addItemComboVariants1 = computed(() =>
  addItemComboSelected.value ? addItemSortedVariants.value.filter(v => v.size === addItemComboSelected.value.areas[0]) : [])
const addItemComboVariants2 = computed(() =>
  addItemComboSelected.value ? addItemSortedVariants.value.filter(v => v.size === addItemComboSelected.value.areas[1]) : [])
const addItemComboTotal = computed(() =>
  (Number(addItemComboVar1.value?.cost) || 0) + (Number(addItemComboVar2.value?.cost) || 0))

function selectAddItemSize(s) {
  addItemSizeFilter.value = s
  addItemSelectedVar.value = null
  addItemComboSelected.value = null
  addItemComboVar1.value = null
  addItemComboVar2.value = null
}
function selectAddItemCombo(combo) {
  addItemComboSelected.value = combo
  addItemSizeFilter.value = null
  addItemSelectedVar.value = null
  addItemComboVar1.value = null
  addItemComboVar2.value = null
}

function addItemVariantPayload() {
  if (addItemComboSelected.value) {
    if (!addItemComboVar1.value || !addItemComboVar2.value) return null
    return { pc_variant_id: addItemComboVar1.value.id, pc_variant_2_id: addItemComboVar2.value.id }
  }
  if (addItemSelectedVar.value) return { pc_variant_id: addItemSelectedVar.value.id }
  return null
}

async function saveAddItem() {
  const payload = addItemVariantPayload()
  if (!payload || !addItemOrderId.value) return
  addItemSaving.value = true
  actionError.value = ''
  try {
    const { data } = await ordersApi.addItem(addItemOrderId.value, {
      ...payload,
      quantity:      Number(addItemQty.value) || 1,
      name:          addItemName.value || t('orders.addItemModal.defaultName'),
      sku:           addItemSku.value || '',
    })
    const oi = orders.value.findIndex(o => o.id === addItemOrderId.value)
    if (oi !== -1) {
      const order = orders.value[oi]
      order.items.push(data)
      order.shipping_cost = null  // server clears it to force a fresh rate pick
      _applySyncResult(order, data)
      _applyCostFields(order, data)
      _pollForRate(order)
    }
    addItemModal.value = false
  } catch (e) {
    actionError.value = e?.response?.data?.detail ?? t('orders.errors.failedToAddItem')
  } finally { addItemSaving.value = false }
}

// ── Address edit ─────────────────────────────────────────────────────────────

const editingAddressId = ref(null)
const addressDraft     = ref({})
const addressSaving    = ref(false)
const addressEditMeta  = ref({ name: '', orderNo: '' })

function startAddressEdit(order) {
  editingAddressId.value = order.id
  addressPasteText.value = ''
  addressEditMeta.value  = {
    name:    order.ship_to_name || order.customer_name || '',
    orderNo: order.external_order_number || order.shipstation_order_number || '',
  }
  addressDraft.value = {
    ship_to_name:        order.ship_to_name        || '',
    ship_to_company:     order.ship_to_company     || '',
    ship_to_address1:    order.ship_to_address1    || '',
    ship_to_address2:    order.ship_to_address2    || '',
    ship_to_city:        order.ship_to_city        || '',
    ship_to_state:       order.ship_to_state       || '',
    ship_to_postal_code: order.ship_to_postal_code || '',
    ship_to_country:     order.ship_to_country     || 'US',
  }
}

function cancelAddressEdit() {
  editingAddressId.value = null
  addressDraft.value = {}
  addressPasteText.value = ''
}

const addressPasteText = ref('')

// Deterministic (no AI) parser for a pasted "name + address block" — same
// convenience as ShipStation/USPS's own "paste to autofill" address field,
// and the same logic as the print center's Buy Label modal (PrintCenterOrdersView.vue).
function parsePastedAddress(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (!lines.length) return null

  const digitsOnly = s => s.replace(/\D/g, '')
  const isPhone = s => {
    const d = digitsOnly(s)
    return /^[\d\s().+-]+$/.test(s) && d.length >= 7 && d.length <= 15 && !/^\d{5}(-\d{4})?$/.test(s)
  }
  const isCountryLine = s => /^(usa|u\.s\.a\.?|us|united states( of america)?)$/i.test(s)

  let phone = ''
  if (lines.length > 1 && isPhone(lines[lines.length - 1])) {
    phone = lines.pop()
  }
  if (lines.length > 1 && isCountryLine(lines[lines.length - 1])) {
    lines.pop()
  }

  // State and zip are sometimes pasted with no space between them (seen
  // straight off a ShipStation/marketplace address block, e.g. "NE68901-4728") —
  // \s* tolerates that; the letter/digit boundary itself is unambiguous.
  const cityStateZipRe = /^(.+?),?\s+([A-Za-z]{2})\.?\s*(\d{5}(?:-\d{4})?)$/
  let city = '', state = '', postal_code = ''
  const last = lines[lines.length - 1]
  const m = last && last.match(cityStateZipRe)
  if (m) {
    lines.pop()
    city = m[1].trim()
    state = m[2].toUpperCase()
    postal_code = m[3]
  }

  if (!lines.length) return null

  const looksLikeStreet = s => /^\d+\w*\s/.test(s)
    || /\b(st|street|ave|avenue|rd|road|dr|drive|blvd|ln|lane|way|ct|court|pl|place|hwy|pkwy|apt|unit|suite|ste)\b/i.test(s)

  // No distinct name line in this paste (it starts straight with the street) —
  // leave name alone rather than mis-assigning the street to it.
  let name = ''
  if (!looksLikeStreet(lines[0])) {
    name = lines.shift()
  }

  let company = '', address1 = '', address2 = ''
  if (lines.length === 1) {
    address1 = lines[0]
  } else if (lines.length === 2) {
    if (!looksLikeStreet(lines[0]) && looksLikeStreet(lines[1])) {
      company = lines[0]
      address1 = lines[1]
    } else {
      address1 = lines[0]
      address2 = lines[1]
    }
  } else if (lines.length >= 3) {
    company = lines[0]
    address1 = lines[1]
    address2 = lines.slice(2).join(', ')
  }

  if (!name && !address1 && !city) return null
  return { name, company, address1, address2, city, state, postal_code, phone }
}

function onAddressPaste(e) {
  const text = (e.clipboardData || window.clipboardData)?.getData('text') || ''
  if (!text.trim()) return
  // Don't preventDefault — the pasted text stays visible in the box in case
  // the parse below isn't perfect and needs a manual touch-up.
  const parsed = parsePastedAddress(text)
  if (parsed) {
    addressDraft.value = {
      ...addressDraft.value,
      ship_to_name:        parsed.name        || addressDraft.value.ship_to_name,
      ship_to_company:     parsed.company      || addressDraft.value.ship_to_company,
      ship_to_address1:    parsed.address1     || addressDraft.value.ship_to_address1,
      // No `|| old` fallback here: when city/state/zip were cleanly detected,
      // there's genuinely no second address line in this paste, and leaving
      // a stale old Address 2 behind is exactly the bug being fixed — it
      // should read as empty, not carry over whatever was there before.
      ship_to_address2:    parsed.address2,
      ship_to_city:        parsed.city         || addressDraft.value.ship_to_city,
      ship_to_state:       parsed.state        || addressDraft.value.ship_to_state,
      ship_to_postal_code: parsed.postal_code  || addressDraft.value.ship_to_postal_code,
    }
  }
}

async function saveAddress() {
  addressSaving.value = true
  actionError.value   = ''
  try {
    await ordersApi.updateAddress(editingAddressId.value, addressDraft.value)
    const idx = orders.value.findIndex(o => o.id === editingAddressId.value)
    if (idx !== -1) Object.assign(orders.value[idx], addressDraft.value)
    editingAddressId.value = null
  } catch (e) {
    actionError.value = e?.response?.data?.detail ?? t('orders.errors.addressUpdateFailed')
  } finally {
    addressSaving.value = false
  }
}

// ── Sync from ShipStation ─────────────────────────────────────────────────────

const syncing = ref(false)

async function syncNow() {
  syncing.value = true
  actionError.value = ''
  try {
    await shippingApi.syncMyStores()
    // Each store syncs in its own background thread, so there's no single
    // "done" signal — a fixed wait either reloads too early (orders still
    // trickling in from slower stores) or wastes time once everything has
    // already landed. Poll instead, and stop once the count holds steady.
    // ShipStation allows ~40 requests/min per account and every store makes
    // 2 calls, so this can legitimately take a couple of minutes with many
    // stores — that's correct pacing, not a stall (see apps/shipping/client.py).
    let lastCount = -1
    for (let i = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 3000))
      await loadOrders()
      if (totalCount.value === lastCount) break
      lastCount = totalCount.value
    }
  } catch (e) {
    const detail = e?.response?.data?.detail ?? e?.message ?? `HTTP ${e?.response?.status}`
    actionError.value = t('orders.errors.syncFailed', { detail })
  } finally {
    syncing.value = false
  }
}

const totalItemCount = ref(0) // across every order matching the current filters, from the API — not just the loaded page

// Header's "671 orders" / "905 items" — the count always leads the translated
// string in every locale, so splitting off everything after it gives the
// trailing word ("orders"/"sipariş") without needing a separate i18n key just
// for the suffix. Lets the leading number roll like an odometer while the
// word after it stays plain text.
const ordersCountSuffix = computed(() => t('orders.header.ordersCount', { count: totalCount.value }).replace(/^[\d.,\-]+\s*/, ''))
const itemsCountSuffix  = computed(() => t('orders.header.itemsCount',  { count: totalItemCount.value }).replace(/^[\d.,\-]+\s*/, ''))

// ── Pagination ────────────────────────────────────────────────────────────────

const totalPages = computed(() => Math.ceil(totalCount.value / pageSize.value))

// Page numbers to render: 1, last, current ± 2, with '…' filling the gaps.
const visiblePages = computed(() => {
  const total = totalPages.value
  const cur   = page.value
  const nums  = new Set([1, total, cur, cur - 1, cur + 1, cur - 2, cur + 2])
  const out   = []
  let prev = 0
  for (const n of [...nums].filter(n => n >= 1 && n <= total).sort((a, b) => a - b)) {
    if (prev && n - prev > 1) out.push('…')
    out.push(n)
    prev = n
  }
  return out
})

function setPageSize(n) {
  pageSize.value = n
  localStorage.setItem(PAGE_SIZE_KEY, String(n))
  page.value = 1
  loadOrders()
}

function goPage(p) {
  if (p < 1 || p > totalPages.value) return
  page.value = p
  loadOrders()
}
</script>

<template>
  <div class="space-y-2">

    <!-- Error -->
    <div v-if="actionError"
      class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex justify-between">
      {{ actionError }}
      <button @click="actionError = ''" class="text-red-400 hover:text-red-600">✕</button>
    </div>

    <!-- Global search results — reached via the sidebar's order search, every
         status at once, exit by clicking any tab below. -->
    <div v-if="mainTab === 'all'" class="text-sm text-text-secondary">
      {{ t('orders.header.allSearchResultsFor') }} <span class="font-semibold text-text-primary">"{{ searchQ }}"</span>
    </div>

    <!-- Main tabs -->
    <div class="flex items-center justify-between border-b border-card-border">
      <div class="flex">
      <button @click="setMainTab('new_orders')"
        class="flex items-center gap-2 px-5 py-1.5 text-sm font-semibold border-b-2 transition"
        :class="mainTab === 'new_orders'
          ? 'border-accent text-accent'
          : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('orders.tabs.newOrders') }}
        <span v-if="tabCounts.new_orders" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
          :class="mainTab === 'new_orders' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
          {{ tabCounts.new_orders }}
        </span>
      </button>
      <button @click="setMainTab('ready_for_print')"
        class="flex items-center gap-2 px-5 py-1.5 text-sm font-semibold border-b-2 transition"
        :class="mainTab === 'ready_for_print'
          ? 'border-accent text-accent'
          : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('orders.tabs.readyForPrint') }}
        <span v-if="tabCounts.ready_for_print" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
          :class="mainTab === 'ready_for_print' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
          {{ tabCounts.ready_for_print }}
        </span>
      </button>
      <button @click="setMainTab('in_production')"
        class="flex items-center gap-2 px-5 py-1.5 text-sm font-semibold border-b-2 transition"
        :class="mainTab === 'in_production'
          ? 'border-accent text-accent'
          : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('orders.tabs.inProduction') }}
        <span v-if="tabCounts.in_production" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
          :class="mainTab === 'in_production' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
          {{ tabCounts.in_production }}
        </span>
      </button>
      <button @click="setMainTab('completed')"
        class="flex items-center gap-2 px-5 py-1.5 text-sm font-semibold border-b-2 transition"
        :class="mainTab === 'completed'
          ? 'border-accent text-accent'
          : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('orders.tabs.completed') }}
        <span v-if="tabCounts.completed" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
          :class="mainTab === 'completed' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
          {{ tabCounts.completed }}
        </span>
      </button>
      </div>

      <div class="flex items-center gap-3 pr-1 shrink-0">
        <span class="text-base font-semibold text-text-primary"><OdometerNumber :value="totalCount" /> {{ ordersCountSuffix }}</span>
        <span class="text-base text-text-muted">· <OdometerNumber :value="totalItemCount" /> {{ itemsCountSuffix }}</span>
        <button @click="syncNow" :disabled="syncing"
          class="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border border-card-border hover:bg-sidebar-bg transition disabled:opacity-50">
          <svg :class="['w-3.5 h-3.5 transition-transform', syncing && 'animate-spin']"
            viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          {{ syncing ? t('orders.header.syncing') : t('orders.header.sync') }}
        </button>
      </div>
    </div>

    <!-- Ready for Print running total -->
    <div v-if="mainTab === 'ready_for_print'"
      class="card px-4 py-2.5 flex items-center justify-between">
      <span class="text-sm text-text-secondary">
        {{ t('orders.readyForPrint.queued', { count: readyForPrintSummary.count }, readyForPrintSummary.count) }}
      </span>
      <span class="text-sm">
        <span class="text-text-muted font-semibold">{{ t('orders.readyForPrint.total') }}</span>
        <span class="font-bold text-blue-600 tabular-nums ml-1.5">${{ Number(readyForPrintSummary.total || 0).toFixed(2) }}</span>
      </span>
    </div>

    <!-- Toolbar -->
    <div class="space-y-2">
      <!-- Sub-filters (New Orders tab only) -->
      <div v-if="mainTab === 'new_orders'" class="card px-3 py-1 flex gap-1 overflow-x-auto">
        <button v-for="f in NEW_ORDER_FILTERS" :key="f.key" @click="setSubFilter(f.key)"
          class="shrink-0 py-1 px-3 rounded-lg text-sm font-medium transition"
          :class="subFilter === f.key
            ? 'bg-accent text-white'
            : 'hover:bg-sidebar-bg text-text-secondary'">
          {{ f.label }}
        </button>
      </div>

      <!-- Search + store filter -->
      <div class="flex gap-2">
        <select v-if="stores.length > 1"
          :value="storeFilter"
          @change="setStore($event.target.value)"
          class="rounded-lg border border-card-border px-3 py-2 text-sm font-medium bg-white text-text-primary">
          <option value="">All Stores ({{ stores.length }})</option>
          <option v-for="s in stores" :key="s.id" :value="s.id">{{ s.name }} ({{ s.open_order_count ?? 0 }})</option>
        </select>
        <!-- The input's `size` grows with what's typed (native HTML sizing, not a
             fixed/stretched box), so "Clear all" sits right after the typed text
             instead of stranded at the far edge of a wide, mostly-empty field. -->
        <div class="flex items-center gap-1.5">
          <input v-model="searchQ" @keyup.enter="doSearch"
            :size="Math.max((searchQ?.length || 0) + 4, 28)"
            :placeholder="t('orders.toolbar.searchPlaceholder')"
            class="rounded-lg border border-card-border px-3 py-2 text-sm" />
          <button v-if="searchQ" @click="clearSearch"
            class="shrink-0 text-xs font-medium text-text-muted hover:text-text-primary px-2.5 py-2 rounded-lg border border-card-border hover:bg-sidebar-bg transition">
            {{ t('orders.toolbar.clearAll') }}
          </button>
        </div>
        <button v-if="!auth.isTeamMember" @click="openManageTags"
          class="shrink-0 ml-auto rounded-lg border border-card-border bg-white px-3 py-2 text-sm font-medium text-text-primary hover:bg-sidebar-bg transition">
          🏷 {{ t('orders.toolbar.manageTags') }}
        </button>
      </div>

      <!-- Bulk selection toolbar + sort -->
      <div class="flex items-center justify-between gap-2">
        <div v-if="mainTab === 'new_orders'" class="flex items-center gap-2">
          <div class="flex items-center gap-2 rounded-lg border border-card-border bg-white px-3 py-1.5">
            <input type="checkbox" class="accent-accent scale-[2]"
              :checked="pageAllSelected" @change="toggleSelectAllOnPage" />
            <span class="text-base text-text-primary min-w-[1ch] text-center ml-1">{{ selectedIds.size }}</span>
            <button @click="toggleSelectMenu($event)" class="text-text-muted hover:text-text-primary text-sm px-0.5">▾</button>
          </div>

          <div class="rounded-lg border border-card-border bg-white px-4 py-1.5">
            <button @click="toggleMoreActionsMenu($event)" class="flex items-center gap-1.5 text-base font-medium text-text-primary">
              {{ t('orders.toolbar.moreActions') }} <span class="text-text-muted text-sm">▾</span>
            </button>
          </div>

        </div>
        <div v-else></div>

        <div class="flex items-center gap-2">
          <div class="rounded-lg border px-4 py-1.5"
            :class="shippingFilter ? 'border-[#ffcf68] bg-[#ffcf68]/20' : 'border-card-border bg-white'">
            <button @click="toggleShippingFilterMenu($event)" class="flex items-center gap-1.5 text-base font-medium text-text-primary">
              {{ t('orders.toolbar.shippingLabel') }}: {{ SHIPPING_FILTER_OPTIONS.find(o => o.key === shippingFilter)?.label }} <span class="text-text-muted text-sm">▾</span>
            </button>
          </div>
          <div class="rounded-lg border border-card-border bg-white px-4 py-1.5">
            <button @click="toggleSortMenu($event)" class="flex items-center gap-1.5 text-base font-medium text-text-primary">
              {{ t('orders.toolbar.sortLabel') }}: {{ SORT_OPTIONS.find(o => o.key === sortBy)?.label }} <span class="text-text-muted text-sm">▾</span>
            </button>
          </div>
          <select :value="pageSize" @change="setPageSize(Number($event.target.value))"
            class="rounded-lg border border-card-border px-3 py-1.5 text-base font-medium bg-white text-text-primary">
            <option v-for="n in PAGE_SIZE_OPTIONS" :key="n" :value="n">{{ t('orders.toolbar.pageSizeOption', { n }) }}</option>
          </select>
        </div>
      </div>
    </div>

    <!-- Loading skeleton -->
    <div v-if="loading" class="space-y-3">
      <div v-for="i in 4" :key="i" class="card h-44 animate-pulse bg-gray-100" />
    </div>

    <!-- Empty -->
    <div v-else-if="!orders.length"
      class="card p-12 text-center text-text-secondary text-sm">
      <span v-if="mainTab === 'all'">{{ t('orders.empty.noSearchResults', { query: searchQ }) }}</span>
      <span v-else-if="mainTab === 'new_orders'">{{ t('orders.empty.noNewOrders') }}</span>
      <span v-else-if="mainTab === 'ready_for_print'">{{ t('orders.empty.noReadyForPrint') }}</span>
      <span v-else-if="mainTab === 'in_production'">{{ t('orders.empty.noInProduction') }}</span>
      <span v-else>{{ t('orders.empty.noCompleted') }}</span>
    </div>

    <!-- Orders grouped by date -->
    <template v-else>
      <div v-for="group in grouped" :key="group.key" class="space-y-2">

        <!-- Date separator -->
        <div v-if="group.key !== 'status'" class="flex items-center gap-3 pt-2">
          <span class="text-[11px] font-bold text-text-muted uppercase tracking-widest shrink-0">
            {{ t('orders.group.orderedOn', { date: dateLabel(group.key) }) }}
          </span>
          <div class="flex-1 h-px bg-card-border" />
        </div>

        <!-- ── Order card ──────────────────────────────────────────────────── -->
        <div v-for="order in group.orders" :key="order.id" :id="`order-card-${order.id}`"
          class="rounded-xl overflow-hidden border-2 bg-white shadow-sm transition-shadow"
          :class="[
            flashOrderId === order.id ? 'border-red-500 ring-4 ring-red-200' : 'border-gray-900',
            mainTab === 'new_orders'
              ? (order.unmatched_count
                  ? 'border-l-[5px] border-l-amber-400'
                  : order.status === 'ready'
                    ? 'border-l-[5px] border-l-emerald-400'
                    : 'border-l-[5px] border-l-blue-400')
              : '',
          ]">

          <!-- Header bar — column widths mirror the body row below so "Order Cost"
               lands exactly on the items/design divider regardless of tab or content -->
          <div class="relative flex items-center border-b border-gray-100 bg-white"
            :style="order.status === 'cancelled' ? { backgroundColor: '#ffeded' } : null">

            <!-- Tracking tag + elapsed-since-ordered counter — centered over the whole header.
                 Only shown once a tag is applied; adding one happens from the ⋮ menu. -->
            <div v-if="order.tag" class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center gap-2 z-10">
              <button v-if="NEW_ORDER_STATUSES.includes(order.status)" @click="toggleTagMenu(order, $event)"
                class="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold text-text-primary transition"
                :style="{ backgroundColor: order.tag.color + '22', borderColor: order.tag.color }">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: order.tag.color }"></span>
                {{ order.tag.name }}
              </button>
              <span v-else
                class="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold text-text-primary"
                :style="{ backgroundColor: order.tag.color + '22', borderColor: order.tag.color }">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: order.tag.color }"></span>
                {{ order.tag.name }}
              </span>
            </div>

            <!-- Main-content cell: mirrors per-item row structure in body, except the
                 leading offset — deliberately tighter than the body's checkbox+image
                 columns so the order#/name sit close to the card's left edge. -->
            <div class="flex-1 min-w-0 flex">
            <!-- Items sub-cell -->
            <div class="flex-1 min-w-0 max-w-[750px] flex items-center gap-2 pl-3 pr-4 py-2.5">
              <!-- Marketplace order# — bold, prominent, with a copy button right against
                   it (not at the end of the reserved width). Fixed-width columns
                   (order#/name) keep every card's store badge and onward content
                   starting at the same x position regardless of content length. -->
              <div class="shrink-0 w-[15ch] flex items-center">
                <span @click.stop="copyOrderNumber(order, $event)" :title="t('orders.card.clickToCopy')"
                  class="font-bold font-mono text-base text-text-primary truncate cursor-pointer hover:text-accent transition">
                  {{ order.external_order_number }}
                </span>
              </div>
              <!-- Buyer / recipient name — bold -->
              <div class="shrink-0 w-[30ch] flex items-center">
                <span @click.stop="copyBuyerName(order, $event)" :title="t('orders.card.clickToCopy')"
                  class="text-sm font-bold text-text-primary truncate cursor-pointer hover:text-accent transition">
                  {{ order.ship_to_name || order.customer_name }}
                </span>
              </div>
              <span v-if="order.store_name"
                class="text-xs font-semibold px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 border border-gray-200 shrink-0">
                {{ order.store_name }}
              </span>
              <span v-if="order.shipstation_sync_error"
                :title="order.shipstation_sync_error"
                class="inline-flex items-center gap-1.5 text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700 border border-red-200 shrink-0 font-semibold">
                ⚠ {{ t('orders.card.notSyncedToShipStation') }}
                <button @click="retrySync(order)" :disabled="resyncingOrderId === order.id"
                  class="underline hover:no-underline disabled:opacity-50">
                  {{ resyncingOrderId === order.id ? t('orders.card.retrying') : t('orders.card.retrySync') }}
                </button>
              </span>
              <span v-if="order.sendError"
                :title="order.sendError"
                class="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700 border border-red-200 shrink-0 font-semibold">
                ⚠ {{ t('orders.card.notSentToPrint') }}
              </span>
            </div>

            <!-- Order Cost sub-cell -->
            <div class="flex-1 min-w-0 flex items-center justify-end px-4 py-2.5">
              <div class="relative">
                <button @click="toggleCostBreakdown(order)"
                  class="flex items-center gap-1.5 text-sm hover:bg-sidebar-bg rounded-lg px-1.5 py-0.5 -mx-1.5 transition">
                  <span class="text-text-muted font-bold shrink-0">{{ t('orders.card.orderCost') }}</span>
                  <span class="font-bold text-blue-600 tabular-nums text-right inline-block" style="min-width: 6.5ch">
                    ${{ orderCostTotal(order).toFixed(2) }}
                  </span>
                  <span class="text-text-muted text-xs shrink-0">▾</span>
                </button>

                <!-- Breakdown popover -->
                <template v-if="costBreakdownOrderId === order.id">
                <div class="fixed inset-0 z-40" @click="costBreakdownOrderId = null"></div>
                <div @click.stop
                  class="absolute right-0 top-full mt-1 w-56 z-50 bg-white rounded-xl shadow-2xl border border-card-border p-3 space-y-1.5">
                  <div class="flex items-center justify-between text-xs">
                    <span class="text-text-secondary">{{ t('orders.card.itemPrice') }}</span>
                    <span class="font-semibold text-text-primary tabular-nums">${{ Number(order.item_cost || 0).toFixed(2) }}</span>
                  </div>
                  <div class="flex items-center justify-between text-xs">
                    <span class="text-text-secondary">{{ t('orders.card.shipping') }}</span>
                    <span class="font-semibold text-text-primary tabular-nums">${{ Number(order.shipping_cost || 0).toFixed(2) }}</span>
                  </div>
                  <div v-if="Number(order.extra_print_area_fee) > 0" class="flex items-center justify-between text-xs">
                    <span class="text-text-secondary">{{ t('orders.card.extraPrintArea') }}</span>
                    <span class="font-semibold text-text-primary tabular-nums">${{ Number(order.extra_print_area_fee).toFixed(2) }}</span>
                  </div>
                  <div class="border-t border-card-border pt-1.5 flex items-center justify-between text-xs">
                    <span class="font-bold text-text-primary">{{ t('orders.card.total') }}</span>
                    <span class="font-bold text-blue-600 tabular-nums">${{ orderCostTotal(order).toFixed(2) }}</span>
                  </div>
                </div>
                </template>
              </div>
            </div>
            </div><!-- /main-content header cell -->

            <!-- Shipping-column-matching cell: status badge + ⋮ menu -->
            <div class="w-64 shrink-0 flex items-center justify-between gap-2 px-4 py-2.5">
              <!-- Time since the order dropped on the marketplace (order.ordered_at =
                   ShipStation's own orderDate) — left-aligned so it starts exactly where
                   this cell does, i.e. right on the items/shipping divider below. Hidden
                   once the order is no longer active (shipped/delivered/cancelled/refunded). -->
              <span v-if="order.ordered_at && ACTIVE_STATUSES.includes(order.status)"
                class="text-xs font-semibold whitespace-nowrap" :class="timeSinceOrderClass(order)" :title="t('orders.time.sinceOrderedTitle')">
                {{ timeSinceOrder(order) }}
              </span>
              <div class="flex items-center gap-2 ml-auto">
                <!-- Status badge — hide "new" label since the tab already communicates this;
                     New Orders tab uses the left-border color as the status indicator instead -->
                <span v-if="mainTab === 'all' || (order.status !== 'new' && mainTab !== 'new_orders')"
                  class="text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0"
                  :class="STATUS_CLS[order.status] ?? 'bg-gray-100 text-gray-600'">
                  {{ STATUS_LABEL[order.status] ?? order.status }}
                </span>

                <!-- ⋮ Order actions menu -->
                <button @click="openActionsMenu(order, $event)"
                  :title="t('orders.card.orderActions')"
                  class="w-7 h-7 rounded-full bg-white/90 border border-card-border shadow flex items-center justify-center hover:bg-sidebar-bg transition shrink-0">
                  <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-gray-700" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/>
                  </svg>
                </button>
              </div>
            </div>
          </div>

          <!-- Body: [checkbox col] [items col] [shipping col] -->
          <div class="flex divide-x divide-card-border">

            <!-- Checkbox column -->
            <div v-if="mainTab === 'new_orders'" class="w-8 shrink-0 flex items-start justify-center pt-5">
              <input type="checkbox" class="accent-accent scale-[2]"
                :checked="selectedIds.has(order.id)" @change="toggleSelect(order)" />
            </div>

            <!-- ── Main content: per-item rows (item info + design side by side) ── -->
            <div class="flex-1 min-w-0 flex flex-col">

              <template v-for="(item, idx) in order.items" :key="item.id">
                <!-- Skip discount/adjustment items (negative price) -->
                <div v-if="Number(item.unit_price) >= 0"
                  class="flex rounded-lg border border-card-border"
                  :class="idx > 0 ? 'mt-2' : ''">

                  <div class="relative flex gap-4 px-2 pt-2 pb-4 min-w-0"
                    :class="mainTab === 'new_orders' && item.is_matched ? 'flex-1 max-w-[750px]' : 'flex-1'">

                  <!-- Per-item ⋮ menu — sits at the right edge of the item-info column,
                       i.e. right against the divider with the design area, not the image -->
                  <div v-if="mainTab === 'new_orders' && ['new','matching','ready'].includes(order.status)"
                    class="absolute top-1.5 right-1.5 z-10">
                    <button @click="toggleItemMenu(item)"
                      :title="t('orders.itemMenu.itemActions')"
                      class="w-7 h-7 rounded-full bg-white/90 border border-card-border shadow flex items-center justify-center hover:bg-sidebar-bg transition">
                      <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-gray-700" viewBox="0 0 24 24" fill="currentColor">
                        <circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/>
                      </svg>
                    </button>
                    <div v-if="itemMenuOpenId === item.id" class="fixed inset-0 z-10" @click="itemMenuOpenId = null"></div>
                    <div v-if="itemMenuOpenId === item.id"
                      class="absolute right-0 top-full mt-1 w-48 z-20 bg-white rounded-lg shadow-xl border border-card-border py-1">
                      <button v-if="item.is_matched" @click="openQuickVariantEdit(order, item)"
                        class="w-full text-left px-3 py-2 text-sm font-medium text-text-primary hover:bg-sidebar-bg">
                        {{ t('orders.itemMenu.editItem') }}
                      </button>
                      <button v-if="!item.personalization" @click="itemMenuOpenId = null; startPersonalizationEdit(item)"
                        class="w-full text-left px-3 py-2 text-sm font-medium text-text-primary hover:bg-sidebar-bg">
                        {{ t('orders.itemMenu.addPersonalization') }}
                      </button>
                      <button @click="itemMenuOpenId = null; toggleDesignFree(order, item)"
                        :disabled="designFreeSaving === item.id"
                        class="w-full text-left px-3 py-2 text-sm font-medium text-text-primary hover:bg-sidebar-bg disabled:opacity-40">
                        {{ item.is_design_free ? t('orders.itemMenu.unmarkDesignFree') : t('orders.itemMenu.markDesignFree') }}
                      </button>
                      <button @click="cloneItem(order, item)"
                        :disabled="!canEditItemContent(order, item) || cloningItemId === item.id"
                        :title="canEditItemContent(order, item) ? '' : t('orders.itemMenu.matchFirstTitle')"
                        class="w-full text-left px-3 py-2 text-sm font-medium text-text-primary hover:bg-sidebar-bg disabled:opacity-40 disabled:cursor-not-allowed">
                        {{ cloningItemId === item.id ? t('orders.itemMenu.cloning') : t('orders.itemMenu.cloneItem') }}
                      </button>
                      <button @click="itemMenuOpenId = null; openAddItem(order)"
                        :disabled="order.shipping_cost == null"
                        :title="order.shipping_cost == null ? t('orders.itemMenu.getRateFirstTitle') : ''"
                        class="w-full text-left px-3 py-2 text-sm font-medium text-text-primary hover:bg-sidebar-bg disabled:opacity-40 disabled:cursor-not-allowed">
                        {{ t('orders.itemMenu.addItem') }}
                      </button>
                      <button @click="deleteItem(order, item)"
                        :disabled="!canDeleteItem(order, item) || deletingItemId === item.id"
                        :title="canDeleteItem(order, item) ? '' : t('orders.itemMenu.deleteDisabledTitle')"
                        class="w-full text-left px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent">
                        {{ deletingItemId === item.id ? t('orders.itemMenu.removing') : t('orders.itemMenu.deleteItem') }}
                      </button>
                    </div>
                  </div>

                  <!-- Product image -->
                  <div class="shrink-0 relative group w-44 h-52">
                    <img v-if="item.display_image_url || item.image_url"
                      :src="item.display_image_url || item.image_url" :alt="item.raw_product_name"
                      @click="zoomedImage = item.display_image_url || item.image_url; zoomedImageKind = 'item'"
                      class="w-44 h-52 rounded-lg object-cover border border-card-border cursor-zoom-in" />
                    <div v-else
                      class="w-44 h-52 rounded-lg bg-gray-100 flex items-center justify-center text-text-muted text-[10px]">
                      {{ t('orders.item.noImage') }}
                    </div>
                    <!-- Replace image button -->
                    <label class="absolute bottom-1.5 left-1.5 w-6 h-6 rounded-full bg-white/90 shadow flex items-center justify-center cursor-pointer opacity-0 group-hover:opacity-100 transition-opacity" :title="t('orders.item.replaceImageTitle')">
                      <svg xmlns="http://www.w3.org/2000/svg" class="w-3.5 h-3.5 text-gray-700" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46A7.93 7.93 0 0 0 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74A7.93 7.93 0 0 0 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/>
                      </svg>
                      <input type="file" accept=".png,image/png" class="hidden"
                        @change="e => replaceItemImage(order, item, e.target.files[0])" />
                    </label>
                  </div>

                  <!-- Product details -->
                  <div class="flex-1 min-w-0 space-y-1 py-0.5">

                    <!-- Title: split at midpoint word into 2 lines -->
                    <div class="font-bold text-sm text-text-primary leading-snug">
                      <span>{{ splitTitle(item.raw_product_name).line1 }}</span>
                      <template v-if="splitTitle(item.raw_product_name).line2">
                        <br>
                        <span>{{ splitTitle(item.raw_product_name).line2 }}</span>
                      </template>
                    </div>

                    <!-- Qty -->
                    <div class="text-sm text-text-secondary flex items-center gap-1.5">
                      <template v-if="quantityDraft[item.id] !== undefined">
                        <span class="shrink-0">{{ t('orders.item.qty') }}</span>
                        <input type="number" min="1" v-model.number="quantityDraft[item.id]"
                          @keyup.enter="saveQuantity(order, item)"
                          class="w-16 border border-gray-300 rounded px-1.5 py-0.5 text-sm text-text-primary focus:outline-none focus:border-accent" />
                        <button @click="saveQuantity(order, item)" :disabled="quantitySaving === item.id"
                          class="shrink-0 text-xs font-semibold text-accent hover:underline disabled:opacity-50">
                          {{ quantitySaving === item.id ? t('common.saving') : t('common.save') }}
                        </button>
                        <button @click="delete quantityDraft[item.id]"
                          class="shrink-0 text-xs text-text-muted hover:underline">{{ t('common.cancel') }}</button>
                      </template>
                      <template v-else>
                        {{ t('orders.item.qty') }} <strong class="text-text-primary">{{ item.quantity }}</strong>
                        <button @click="startQuantityEdit(item)"
                          :disabled="!canEditItemContent(order, item)"
                          :title="canEditItemContent(order, item) ? '' : t('orders.itemMenu.matchFirstTitle')"
                          class="text-xs font-semibold text-accent hover:underline disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed">
                          {{ t('common.edit') }}
                        </button>
                      </template>
                      <span v-if="item.is_manual" class="badge bg-sky-100 text-sky-800 text-[10px]">{{ t('orders.item.manuallyAdded') }}</span>
                    </div>

                    <!-- PC product name (matched only) -->
                    <div v-if="item.pc_product_name" class="text-sm font-bold text-text-primary">
                      {{ item.pc_product_name }}
                    </div>

                    <!-- SKU -->
                    <div v-if="item.marketplace_sku || skuDraft[item.id] !== undefined" class="text-sm text-text-secondary flex items-center gap-1.5">
                      <template v-if="skuDraft[item.id] !== undefined">
                        <span class="shrink-0">{{ t('orders.item.sku') }}</span>
                        <input v-model="skuDraft[item.id]" @keyup.enter="saveSku(order, item)"
                          class="flex-1 min-w-0 border border-gray-300 rounded px-1.5 py-0.5 text-sm font-mono text-text-primary focus:outline-none focus:border-accent" />
                        <button @click="saveSku(order, item)" :disabled="skuSaving === item.id"
                          class="shrink-0 text-xs font-semibold text-accent hover:underline disabled:opacity-50">
                          {{ skuSaving === item.id ? t('common.saving') : t('common.save') }}
                        </button>
                        <button @click="delete skuDraft[item.id]"
                          class="shrink-0 text-xs text-text-muted hover:underline">{{ t('common.cancel') }}</button>
                      </template>
                      <template v-else>
                        {{ t('orders.item.sku') }} <strong class="font-mono text-text-primary">{{ item.marketplace_sku }}</strong>
                        <button @click="startSkuEdit(item)"
                          class="text-xs font-semibold text-accent hover:underline">{{ t('common.edit') }}</button>
                      </template>
                    </div>

                    <!-- Variant info + Match button -->
                    <div class="flex items-start gap-2">
                      <div class="space-y-1">
                        <template v-if="item.is_matched">
                          <div class="relative inline-block"
                            @mouseenter="formatOptions(item.raw_options).length && showOriginTooltip(item, $event)"
                            @mouseleave="hideOriginTooltip">
                            <div v-if="item.pc_variant_size" class="text-sm text-text-secondary">
                              {{ item.pc_variant1_label || t('orders.item.sizeLabel') }}: <strong class="text-text-primary">{{ comboLabel(item.pc_variant_size, item.pc_variant_2_size) }}</strong>
                            </div>
                            <div v-if="item.pc_variant_color" class="text-sm text-text-secondary">
                              {{ item.pc_variant2_label || t('orders.item.colorLabel') }}: <strong class="text-text-primary">{{ comboLabelByArea(item.pc_variant_color, item.pc_variant_2_color, item.pc_variant_size, item.pc_variant_2_size) }}</strong>
                            </div>
                          </div>
                        </template>
                        <template v-else>
                          <div v-for="[k, v] in formatOptions(item.raw_options).filter(([k]) => k.toLowerCase() !== 'personalization')" :key="k"
                            class="text-sm text-text-secondary">
                            {{ k }}:
                            <a v-if="isUrl(v)" :href="v" target="_blank" rel="noopener"
                              class="text-accent hover:underline break-all">{{ v }}</a>
                            <strong v-else class="text-text-primary">{{ v }}</strong>
                          </div>
                        </template>
                      </div>

                      <!-- Match button — unmatched items only; a matched item is changed either
                           via Matching Settings (the general rule) or Edit Item (this order only) -->
                      <button
                        v-if="!item.is_matched && mainTab === 'new_orders' && ['new','matching','ready'].includes(order.status)"
                        @click="openMatch(order, item)"
                        :title="t('orders.item.matchProductTitle')"
                        class="shrink-0 flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-semibold transition bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100">
                        <svg xmlns="http://www.w3.org/2000/svg" class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M16 17H5v-3l-4 4 4 4v-3h13v-6h-2v4zM3 7h11v3l4-4-4-4v3H3v6h2V7z"/>
                        </svg>
                        {{ t('orders.item.match') }}
                      </button>
                    </div>

                    <!-- Personalization — separate block, full width -->
                    <div v-if="item.personalization || editingPersonalizationId === item.id" class="text-sm text-text-secondary select-none">
                      <template v-if="editingPersonalizationId === item.id">
                        <div class="flex items-start gap-1.5">
                          <span class="shrink-0 mt-0.5">{{ t('orders.item.personalization') }}</span>
                          <textarea ref="personalizationTextarea" v-model="personalizationDraft" rows="1"
                            @input="autoGrowTextarea($event.target)"
                            class="flex-1 min-w-0 border border-gray-300 rounded px-2 py-0.5 text-sm text-text-primary focus:outline-none focus:border-accent resize-none overflow-hidden"></textarea>
                          <button @click="savePersonalization(order, item)" :disabled="personalizationSaving"
                            class="shrink-0 text-xs font-semibold text-accent hover:underline disabled:opacity-50 mt-0.5">
                            {{ personalizationSaving ? t('common.saving') : t('common.save') }}
                          </button>
                          <button @click="editingPersonalizationId = null"
                            class="shrink-0 text-xs text-text-muted hover:underline mt-0.5">{{ t('common.cancel') }}</button>
                        </div>
                      </template>
                      <template v-else>
                        <div class="flex items-start gap-1.5">
                          <span class="min-w-0">{{ t('orders.item.personalization') }} <strong :title="mainTab === 'completed' ? undefined : item.personalization" :class="['text-text-primary select-text', mainTab === 'completed' ? '' : 'cursor-help']">{{ item.personalization }}</strong></span>
                          <button @click="startPersonalizationEdit(item)"
                            class="shrink-0 text-xs font-semibold text-accent hover:underline">{{ t('common.edit') }}</button>
                          <!-- Canva integration: hidden for now, re-enable when ready (flow untouched below) -->
                          <button v-if="false && mainTab === 'new_orders' && item.is_matched" @click="openCanvaModal(order, item)"
                            class="shrink-0 text-xs font-semibold text-accent hover:underline">{{ t('orders.canva.generateButton') }}</button>
                          <button v-if="mainTab === 'new_orders' && item.is_matched" @click="openCdModal(order, item)"
                            :title="t('orders.customDesign.generateButton')" class="shrink-0 -my-0.5">
                            <img :src="iconMagicWand" class="w-5 h-5" :alt="t('orders.customDesign.generateButton')" />
                          </button>
                        </div>
                      </template>
                    </div>

                    <!-- Seller-named custom fields (CUSTOM, PHOTO, ...) — read-only,
                         URL-looking values shown as clickable links. Only needed once
                         matched: unmatched items already show every raw option above
                         (the formatOptions loop), so this would otherwise duplicate it. -->
                    <template v-if="item.is_matched">
                      <div v-for="pe in extraPersonalizationEntries(item)" :key="pe.key"
                        class="text-sm text-text-secondary select-none">
                        {{ pe.key }}:
                        <a v-if="isUrl(pe.value)" :href="pe.value" target="_blank" rel="noopener"
                          class="text-accent hover:underline break-all">{{ pe.value }}</a>
                        <strong v-else class="text-text-primary select-text">{{ pe.value }}</strong>
                      </div>
                    </template>

                  </div>
                </div>
                <!-- Design-free: no drop strip, just a short explanation + undo -->
                <div v-if="mainTab === 'new_orders' && item.is_matched && item.is_design_free"
                  class="flex-1 min-w-0 border-l border-card-border pt-1 pb-4 px-4 flex items-center">
                  <p class="text-sm text-text-secondary">
                    {{ t('orders.item.designFreeMessage') }}
                    <button @click="toggleDesignFree(order, item)" :disabled="designFreeSaving === item.id"
                      class="font-semibold text-accent hover:underline disabled:opacity-50">{{ t('orders.item.undo') }}</button>
                  </p>
                </div>

                <!-- Design area: in same flex row as item info — heights auto-match via flexbox -->
                <div v-else-if="mainTab === 'new_orders' && item.is_matched"
                  class="flex-1 min-w-0 border-l border-card-border pt-1 pb-4">

                  <!-- Horizontal scroll strip — drag to scroll, also accepts file drops on empty space -->
                  <div class="relative">
                    <!-- Scroll buttons: appear when strip content overflows -->
                    <button type="button" @mousedown.stop @click="scrollStrip($event, 'left')"
                      class="absolute left-0 top-1/2 -translate-y-1/2 z-10 w-6 h-12 bg-white/90 border border-card-border rounded-r shadow flex items-center justify-center text-text-muted text-lg leading-none hover:text-text-primary transition"
                      :class="stripHasOverflow(item) ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'">‹</button>
                    <button type="button" @mousedown.stop @click="scrollStrip($event, 'right')"
                      class="absolute right-0 top-1/2 -translate-y-1/2 z-10 w-6 h-12 bg-white/90 border border-card-border rounded-l shadow flex items-center justify-center text-text-muted text-lg leading-none hover:text-text-primary transition"
                      :class="stripHasOverflow(item) ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'">›</button>
                  <div data-scroll-strip class="px-4 pt-3 pb-1 select-none"
                    style="cursor:grab; scrollbar-width:none; -ms-overflow-style:none; overflow-x:auto;"
                    @mousedown="onStripMouseDown"
                    @mousemove="onStripMouseMove"
                    @mouseup="onStripMouseUp"
                    @mouseleave="onStripMouseLeave"
                    @dragover.prevent
                    @drop.prevent="e => { dragOverTarget = null; addDesignFiles(item, e.dataTransfer.files) }">
                    <div class="flex gap-3 w-max">

                      <!-- Saved cards (SkuDesign library entries) — matched ones first, non-matched dimmed -->
                      <div v-for="design in sortedDesigns(item)" :key="design.id"
                        :data-design-card="`${item.id}:${design.print_area_name}`"
                        class="relative group shrink-0 w-40 flex flex-col transition-opacity"
                        :class="design.is_matched ? '' : 'opacity-50'">
                        <!-- Matched badge: sits on the top border of the card (half above, half below).
                             Visible because the strip has pt-3 padding that is not clipped by overflow-x-auto. -->
                        <span v-if="design.is_matched"
                          class="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 text-xs font-bold bg-accent text-white rounded px-2 py-0.5 leading-tight whitespace-nowrap ring-2 ring-white">
                          {{ t('orders.design.matched') }}
                        </span>
                        <div class="relative w-40 h-40 rounded-lg border overflow-hidden"
                          :class="design.is_matched ? 'border-accent' : 'border-card-border'"
                          :style="CHECKER_BG">
                          <span v-if="item.personalization" :title="t('orders.design.customTitle')"
                            class="absolute bottom-1.5 right-1.5 z-10 text-[10px] font-bold bg-purple-600 text-white rounded px-1.5 py-0.5 leading-tight whitespace-nowrap">
                            {{ t('orders.design.custom') }}
                          </span>
                          <img :src="design.file" :alt="design.print_area_name"
                            class="w-full h-full object-contain cursor-zoom-in"
                            @mousedown.stop @click="zoomedImage = design.file; zoomedImageKind = 'design'" />
                          <button @mousedown.stop @click="zoomedImage = design.file; zoomedImageKind = 'design'"
                            class="absolute top-1.5 left-1.5 w-6 h-6 rounded-full bg-white/80 shadow flex items-center justify-center text-gray-500 text-xs opacity-0 group-hover:opacity-100 transition-opacity">🔍</button>
                          <button v-if="auth.user?.profile?.can_resize_designs"
                            @mousedown.stop @click.stop="openResizePopup(order, item, design, $event)"
                            :title="t('orders.design.adjustPrintSizeTitle')"
                            class="absolute top-9 left-1.5 w-6 h-6 rounded-full bg-white/80 shadow flex items-center justify-center text-gray-500 text-xs opacity-0 group-hover:opacity-100 transition-opacity">📏</button>
                          <button @mousedown.stop @click.stop="deleteDesign(order, item, design)"
                            class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-red-500 shadow flex items-center justify-center text-white text-xs font-bold opacity-0 group-hover:opacity-100 transition-opacity">✕</button>
                        </div>
                        <div class="flex gap-1 mt-1.5">
                          <span class="flex-1 min-w-0 text-center text-xs font-semibold tracking-tight text-text-primary bg-gray-100 rounded px-1 py-0.5 truncate" style="word-spacing:-1px">{{ design.print_area_name }}</span>
                          <span class="flex-1 min-w-0 text-center text-xs font-semibold tracking-tight rounded px-1 py-0.5 truncate" style="word-spacing:-1px"
                            :class="design.color_scope === 'dark' ? 'bg-gray-800 text-white' : design.color_scope === 'light' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-text-primary'">
                            {{ design.color_scope === 'all' ? t('orders.design.allShirts') : design.color_scope === 'dark' ? t('orders.design.darkShirts') : design.color_scope === 'light' ? t('orders.design.lightShirts') : design.specific_color }}
                          </span>
                        </div>
                      </div>

                      <!-- Draft cards -->
                      <template v-if="_getDrafts(item.id).length">
                        <div v-for="draft in _getDrafts(item.id)" :key="draft._id"
                          class="relative shrink-0 w-40 flex flex-col">
                          <label class="relative w-40 h-40 rounded-lg border-2 border-dashed flex items-center justify-center cursor-pointer overflow-hidden transition group"
                            :style="draft.file ? CHECKER_BG : {}"
                            :class="[dragOverTarget === 'draft-' + draft._id ? 'border-accent bg-accent/5' : 'border-card-border hover:border-accent', !draft.file ? 'bg-gray-50' : '']"
                            @mousedown.stop
                            @dragover.prevent.stop="dragOverTarget = 'draft-' + draft._id"
                            @dragleave.prevent="dragOverTarget = null"
                            @drop.prevent.stop="e => { dragOverTarget = null; replaceDraftFile(item, draft._id, e.dataTransfer.files) }">
                            <template v-if="draft.file">
                              <img :src="draft.preview" class="w-full h-full object-contain" />
                              <div class="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                <span class="text-white text-xs font-semibold">{{ t('orders.design.change') }}</span>
                              </div>
                            </template>
                            <template v-else>
                              <span class="text-3xl text-text-muted">+</span>
                              <span class="absolute bottom-1.5 left-0 right-0 text-center text-xs font-semibold text-text-muted truncate px-1">{{ draft.print_area_name }}</span>
                            </template>
                            <input type="file" accept=".png,image/png" class="hidden"
                              @change="e => replaceDraftFile(item, draft._id, e.target.files)" />
                            <!-- Magnifier top-left -->
                            <button v-if="draft.file" @mousedown.stop @click.stop="zoomedImage = draft.preview; zoomedImageKind = 'design'"
                              class="absolute top-1.5 left-1.5 w-6 h-6 rounded-full bg-white/80 shadow flex items-center justify-center text-gray-500 text-xs opacity-0 group-hover:opacity-100 transition-opacity">🔍</button>
                            <!-- Remove draft top-right -->
                            <button @mousedown.stop @click.stop="cancelDraft(item.id, draft._id)"
                              class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-red-500 shadow flex items-center justify-center text-white text-xs font-bold opacity-0 group-hover:opacity-100 transition-opacity">✕</button>
                          </label>

                          <!-- Two independent triggers — print area / color — each opens its own
                               popover (Teleported to body, see below, since this card sits inside an
                               overflow-x-auto strip that would otherwise clip them). A Print Layout
                               match fixes the area outright, so it renders as a plain label instead
                               of a picker trigger (see printLayoutAreas/_fixedArea). -->
                          <div class="mt-1.5 flex gap-0.5">
                            <span v-if="draft._fixedArea"
                              class="flex-1 min-w-0 text-center text-xs font-semibold tracking-tight bg-gray-100 rounded px-1 py-1 text-text-primary truncate"
                              style="word-spacing:-1px">{{ draft.print_area_name }}</span>
                            <button v-else type="button" @mousedown.stop @click.stop="toggleDraftPicker(draft, 'area', $event)"
                              class="flex-1 min-w-0 flex items-center justify-between text-xs font-semibold tracking-tight bg-gray-100 rounded px-1 py-1 hover:bg-gray-200 transition"
                              style="word-spacing:-1px"
                              :class="draft.print_area_name ? 'text-text-primary' : 'text-text-muted'">
                              <span class="truncate">{{ areaSummaryLabel(draft) }}</span>
                              <span class="text-text-muted shrink-0 text-[8px] ml-0.5">▾</span>
                            </button>
                            <button v-if="hasProductColors(item)" type="button" @mousedown.stop @click.stop="toggleDraftPicker(draft, 'color', $event)"
                              class="flex-1 min-w-0 flex items-center justify-between text-xs font-semibold tracking-tight bg-gray-100 rounded px-1 py-1 hover:bg-gray-200 transition"
                              style="word-spacing:-1px"
                              :class="draft.color_scope ? 'text-text-primary' : 'text-text-muted'">
                              <span class="truncate">{{ colorSummaryLabel(draft) }}</span>
                              <span class="text-text-muted shrink-0 text-[8px] ml-0.5">▾</span>
                            </button>
                          </div>

                          <div v-if="draft.error" class="mt-1 text-[10px] text-red-600">{{ draft.error }}</div>
                        </div>
                      </template>

                      <!-- Add slot — hidden for a Print Layout match: its area count is
                           fixed by the match itself (see ensureLayoutEmptySlots), not
                           something the seller can add more of, unlike a regular shirt. -->
                      <div v-if="!printLayoutAreas(item)" class="shrink-0 w-40 flex flex-col">
                        <label class="w-40 h-40 rounded-lg border-2 border-dashed bg-gray-50 flex items-center justify-center text-3xl transition cursor-pointer"
                          :class="dragOverTarget === 'add-' + item.id
                            ? 'border-accent text-accent bg-accent/5 scale-[1.02]'
                            : 'border-card-border text-text-muted hover:border-accent hover:text-accent'"
                          @mousedown.stop
                          @dragover.prevent.stop="dragOverTarget = 'add-' + item.id"
                          @dragleave.prevent="dragOverTarget = null"
                          @drop.prevent.stop="e => { dragOverTarget = null; addDesignFiles(item, e.dataTransfer.files) }">
                          +
                          <input type="file" accept=".png,image/png" multiple class="hidden"
                            @change="e => addDesignFiles(item, e.target.files)" />
                        </label>
                        <div class="mt-1.5 h-[22px]"></div>
                      </div>

                      <!-- Save/Update — a slot inside the horizontal strip itself, not a separate
                           row below it: the strip just scrolls further right when it appears, so the
                           card's height never changes (no layout shift, no permanently reserved gap). -->
                      <div v-if="_getDrafts(item.id).length" class="shrink-0 w-32 flex flex-col items-start">
                        <button @mousedown.stop @click="saveAllDrafts(order, item)"
                          :disabled="_getSaving(item.id)"
                          class="rounded-lg text-sm font-bold text-white disabled:opacity-50 transition px-6 py-2.5"
                          style="background-color:#3EB489">
                          {{ _getSaving(item.id) ? t('common.saving') : item.designs?.length ? t('orders.design.update') : t('common.save') }}
                        </button>
                        <div class="mt-1 h-[20px] flex items-center">
                          <span v-if="_getDrafts(item.id).some(d => d.error)"
                            :title="t('orders.design.fixErrorsTitle')"
                            class="text-[10px] text-red-600 truncate">{{ t('orders.design.fixErrors') }}</span>
                        </div>
                      </div>

                    </div>
                  </div><!-- /data-scroll-strip -->
                  </div><!-- /relative scroll wrapper -->
                </div>

                <!-- Design area (read-only) — order already committed, editing is locked -->
                <div v-else-if="item.is_matched && item.designs?.length"
                  class="flex-1 min-w-0 border-l border-card-border pt-1 pb-4">
                  <div class="overflow-x-auto px-4 pt-3 pb-1" style="scrollbar-width:none; -ms-overflow-style:none">
                    <div class="flex gap-3 w-max">
                      <div v-for="design in sortedDesigns(item)" :key="design.id"
                        class="relative shrink-0 w-40 flex flex-col transition-opacity"
                        :class="design.is_matched ? '' : 'opacity-50'">
                        <span v-if="design.is_matched"
                          class="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 text-xs font-bold bg-accent text-white rounded px-2 py-0.5 leading-tight whitespace-nowrap ring-2 ring-white">
                          {{ t('orders.design.matched') }}
                        </span>
                        <div class="relative w-40 h-40 rounded-lg border overflow-hidden"
                          :class="design.is_matched ? 'border-accent' : 'border-card-border'"
                          :style="CHECKER_BG">
                          <img :src="design.file" :alt="design.print_area_name"
                            class="w-full h-full object-contain cursor-zoom-in"
                            @click="zoomedImage = design.file; zoomedImageKind = 'design'" />
                        </div>
                        <div class="flex gap-1 mt-1.5">
                          <span class="flex-1 min-w-0 text-center text-xs font-semibold tracking-tight text-text-primary bg-gray-100 rounded px-1 py-0.5 truncate" style="word-spacing:-1px">{{ design.print_area_name }}</span>
                          <span class="flex-1 min-w-0 text-center text-xs font-semibold tracking-tight rounded px-1 py-0.5 truncate" style="word-spacing:-1px"
                            :class="design.color_scope === 'dark' ? 'bg-gray-800 text-white' : design.color_scope === 'light' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-text-primary'">
                            {{ design.color_scope === 'all' ? t('orders.design.allShirts') : design.color_scope === 'dark' ? t('orders.design.darkShirts') : design.color_scope === 'light' ? t('orders.design.lightShirts') : design.specific_color }}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <div v-else-if="item.is_matched && item.is_design_free"
                  class="flex-1 min-w-0 border-l border-card-border pt-1 pb-4 px-4 flex items-center">
                  <span class="inline-flex items-center gap-1.5 text-sm font-bold text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {{ t('orders.item.noDesignPrintBlank') }}
                  </span>
                </div>
                </div><!-- /per-item row -->
              </template>

              <!-- Buyer note / Internal note / Gift — each its own compact inline row,
                   same icon+text+"Edit" pattern as item personalization -->
              <div v-if="order.buyer_note || editingBuyerNoteId === order.id"
                class="border-t border-amber-100 px-4 py-1 bg-amber-50 text-[14.5px] text-amber-800 flex items-start gap-1.5">
                <img :src="iconBuyerNote" class="w-5 h-5 shrink-0 mt-0.5" alt="" />
                <template v-if="editingBuyerNoteId === order.id">
                  <span class="font-semibold shrink-0 mt-0.5">{{ t('orders.notes.buyerNote') }}</span>
                  <textarea ref="buyerNoteTextarea" v-model="buyerNoteDraft" rows="1" maxlength="350"
                    @input="autoGrowTextarea($event.target)"
                    class="flex-1 min-w-0 border border-gray-300 rounded px-2 py-1 text-[14.5px] text-text-primary focus:outline-none focus:border-accent resize-none overflow-hidden"></textarea>
                  <button @click="saveBuyerNote(order)" :disabled="buyerNoteSaving"
                    class="shrink-0 text-sm font-semibold text-accent hover:underline disabled:opacity-50 mt-0.5">
                    {{ buyerNoteSaving ? t('common.saving') : t('common.save') }}
                  </button>
                  <button @click="editingBuyerNoteId = null" class="shrink-0 text-sm text-text-muted hover:underline mt-0.5">{{ t('common.cancel') }}</button>
                </template>
                <template v-else>
                  <span class="flex-1 min-w-0 break-words"><span class="font-semibold">{{ t('orders.notes.buyerNote') }}</span> {{ order.buyer_note }}</span>
                  <button v-if="['new','matching','ready'].includes(order.status)" @click="startBuyerNoteEdit(order)"
                    class="shrink-0 font-semibold text-accent hover:underline mt-0.5">{{ t('common.edit') }}</button>
                </template>
              </div>

              <div v-if="order.internal_note || editingInternalNoteId === order.id"
                class="border-t border-blue-100 px-4 py-1 bg-blue-50 text-[14.5px] text-blue-800 flex items-start gap-1.5">
                <img :src="iconInternalNote" class="w-5 h-5 shrink-0 mt-0.5" alt="" />
                <template v-if="editingInternalNoteId === order.id">
                  <span class="font-semibold shrink-0 mt-0.5">{{ t('orders.notes.internalNote') }}</span>
                  <textarea ref="internalNoteTextarea" v-model="internalNoteDraft" rows="1" maxlength="350"
                    @input="autoGrowTextarea($event.target)"
                    class="flex-1 min-w-0 border border-gray-300 rounded px-2 py-1 text-[14.5px] text-text-primary focus:outline-none focus:border-accent resize-none overflow-hidden"></textarea>
                  <button @click="saveInternalNote(order)" :disabled="internalNoteSaving"
                    class="shrink-0 text-sm font-semibold text-accent hover:underline disabled:opacity-50 mt-0.5">
                    {{ internalNoteSaving ? t('common.saving') : t('common.save') }}
                  </button>
                  <button @click="editingInternalNoteId = null" class="shrink-0 text-sm text-text-muted hover:underline mt-0.5">{{ t('common.cancel') }}</button>
                </template>
                <template v-else>
                  <span class="flex-1 min-w-0 break-words"><span class="font-semibold">{{ t('orders.notes.internalNote') }}</span> {{ order.internal_note }}</span>
                  <button v-if="['new','matching','ready'].includes(order.status)" @click="startInternalNoteEdit(order)"
                    class="shrink-0 font-semibold text-accent hover:underline mt-0.5">{{ t('common.edit') }}</button>
                </template>
              </div>

              <div v-if="order.is_gift"
                class="border-t border-pink-100 pl-6 pr-4 py-2 bg-pink-50 text-[14.5px] text-pink-800 flex items-start gap-1.5">
                <img :src="iconGiftNote" class="w-5 h-5 shrink-0 mt-0.5" alt="" />
                <template v-if="editingGiftId === order.id">
                  <span class="font-semibold shrink-0 mt-0.5">{{ t('orders.notes.giftNote') }}</span>
                  <textarea ref="giftNoteTextarea" v-model="giftMessageDraft" rows="1" maxlength="350"
                    @input="autoGrowTextarea($event.target)"
                    class="flex-1 min-w-0 border border-gray-300 rounded px-2 py-1 text-[14.5px] text-text-primary focus:outline-none focus:border-accent resize-none overflow-hidden"></textarea>
                  <button @click="saveGiftMessage(order)" :disabled="giftSaving"
                    class="shrink-0 text-sm font-semibold text-accent hover:underline disabled:opacity-50 mt-0.5">
                    {{ giftSaving ? t('common.saving') : t('common.save') }}
                  </button>
                  <button @click="editingGiftId = null" class="shrink-0 text-sm text-text-muted hover:underline mt-0.5">{{ t('common.cancel') }}</button>
                </template>
                <template v-else>
                  <span class="min-w-0 break-words" :class="order.gift_message ? 'flex-1' : 'shrink-0'">
                    <span class="font-semibold">{{ t('orders.notes.giftOrder') }}</span><template v-if="order.gift_message"> — {{ order.gift_message }}</template>
                  </span>
                  <button v-if="['new','matching','ready'].includes(order.status)" @click="startGiftEdit(order)"
                    class="shrink-0 font-semibold text-accent hover:underline mt-0.5">
                    {{ order.gift_message ? t('common.edit') : t('orders.notes.addGiftNote') }}
                  </button>
                </template>
              </div>

              <!-- Reship / Refund badge -->
              <div v-if="order.reship_info" class="border-t border-purple-100 px-4 py-2 bg-purple-50 text-xs text-purple-800">
                <span class="font-medium">
                  {{ order.reship_info.role === 'reship'
                      ? t('orders.reship.thisIsAReship')
                      : (order.reship_info.request_type === 'refund' ? t('orders.reship.refundPrefix') : t('orders.reship.reshipPrefix')) + order.reship_info.status }}
                </span>
                <span v-if="order.reship_info.request_type === 'refund' && order.reship_info.refund_amount != null">
                  — ${{ order.reship_info.refund_amount }} {{ t('orders.reship.credited') }}
                </span>
                <span v-if="order.reship_info.reason_display"> — {{ order.reship_info.reason_display }}</span>
                <span v-if="order.reship_info.note"> · {{ order.reship_info.note }}</span>
              </div>

              <!-- Completed: label download -->
              <div v-if="mainTab === 'completed' && order.label_url"
                class="px-4 py-3 border-t border-card-border">
                <a :href="order.label_url" target="_blank" class="btn-secondary text-xs py-1.5 px-3">
                  {{ t('orders.completedPanel.downloadLabel') }}
                </a>
              </div>

            </div><!-- /main content column -->

            <!-- ── RIGHT: shipping / logistics info ──────────────────────── -->
            <div class="w-64 shrink-0 flex flex-col gap-1 px-4 pt-1 pb-2.5 text-sm">

              <!-- Ship by date -->
              <div class="flex items-start justify-between gap-2 relative">
                <div>
                  <div v-if="order.ship_by_date"
                    class="font-bold leading-tight text-sm"
                    :class="isOverdue(order.ship_by_date) ? 'text-red-600' : 'text-text-primary'">
                    <span v-if="isOverdue(order.ship_by_date)" class="mr-0.5">⚠</span>
                    {{ t('orders.shipPanel.shipBy', { date: formatDate(order.ship_by_date) }) }}
                  </div>
                  <div v-if="order.ordered_at" class="text-text-primary text-xs mt-0.5">
                    {{ t('orders.shipPanel.ordered', { date: formatDate(order.ordered_at?.slice(0,10)) }) }}
                  </div>
                </div>
              </div>

              <template v-if="order.label_source !== 'uploaded'">
              <!-- Ship to -->
              <div class="border-t border-card-border pt-1">
                <div class="flex items-center justify-between mb-1">
                  <span class="text-[11px] font-semibold text-text-muted uppercase tracking-wide">{{ t('orders.shipPanel.shipTo') }}</span>
                  <button v-if="NEW_ORDER_STATUSES.includes(order.status)" @click="startAddressEdit(order)"
                    class="text-[11px] text-accent hover:underline">{{ t('orders.shipPanel.edit') }}</button>
                </div>
                <div class="space-y-0 text-sm leading-tight">
                  <div class="font-bold text-text-primary text-[14px] leading-tight">{{ order.ship_to_name }}</div>
                  <div v-if="order.ship_to_company" class="text-text-secondary leading-tight">{{ order.ship_to_company }}</div>
                  <div class="text-text-secondary leading-tight">{{ order.ship_to_address1 }}</div>
                  <div v-if="order.ship_to_address2" class="text-text-secondary leading-tight">{{ order.ship_to_address2 }}</div>
                  <div class="text-text-secondary leading-tight">{{ [order.ship_to_city, order.ship_to_state].filter(Boolean).join(', ') }}{{ order.ship_to_postal_code ? ' ' + order.ship_to_postal_code : '' }}</div>
                  <div v-if="order.ship_to_country && order.ship_to_country !== 'US'"
                    class="text-text-muted leading-tight">{{ order.ship_to_country }}</div>
                  <div v-if="order.address_status === 'validated'"
                    class="flex items-center gap-1 text-[12px] font-semibold text-emerald-600 mt-1">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="w-3.5 h-3.5 shrink-0">
                      <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.567a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clip-rule="evenodd" />
                    </svg>
                    {{ t('orders.shipPanel.addressValidated') }}
                  </div>
                  <div v-else-if="order.address_status === 'warning'"
                    class="text-[11px] font-semibold text-amber-600 mt-1"
                    :title="t('orders.shipPanel.addressWarningTitle')">
                    {{ t('orders.shipPanel.addressWarning') }}
                  </div>
                  <div v-else-if="order.address_status === 'failed'"
                    class="text-[11px] font-semibold text-red-600 mt-1"
                    :title="t('orders.shipPanel.addressFailedTitle')">
                    {{ t('orders.shipPanel.addressFailed') }}
                  </div>
                </div>
              </div>

              <!-- ── Shipping (requested service + selected carrier/rate) ─── -->
              <div v-if="order.requested_service || mainTab === 'new_orders' || order.selected_service_name" class="border-t border-card-border pt-1">
                <div class="flex items-center justify-between mb-0.5">
                  <span class="text-xs text-text-muted truncate">
                    <template v-if="order.requested_service">
                      <span class="font-semibold uppercase tracking-wide">{{ t('orders.shippingBlock.reqShipping') }}</span>
                      {{ formatRequestedService(order.requested_service) }}
                    </template>
                    <template v-else>
                      <span class="font-semibold uppercase tracking-wide">{{ t('orders.shippingBlock.shipping') }}</span>
                    </template>
                  </span>
                  <button v-if="mainTab === 'new_orders' && order.unmatched_count === 0 && !orderRateState(order.id).loading && !order.selected_carrier_code"
                    @click="openRatesModal(order, $event)"
                    class="text-xs text-accent hover:underline shrink-0">
                    {{ t('orders.shippingBlock.select') }}
                  </button>
                </div>

                <!-- Already sent to print / in production / completed — the rate is
                     final, just show what was actually selected + charged, same as
                     the PC panel's read-only shipping display. -->
                <div v-if="mainTab !== 'new_orders' && order.selected_service_name"
                  class="flex items-center justify-between gap-2 text-sm">
                  <span class="flex items-center gap-1.5 min-w-0">
                    <img v-if="carrierMeta(order.selected_carrier_code)" :src="carrierMeta(order.selected_carrier_code).logo"
                      @error="e => e.target.style.display='none'" class="w-7 h-7 object-contain shrink-0" />
                    <span class="text-text-primary font-semibold leading-snug truncate">
                      {{ order.selected_service_name || titleCase(order.selected_service_code) }}
                    </span>
                  </span>
                  <span v-if="order.shipping_cost" class="text-emerald-600 font-bold shrink-0">${{ Number(order.shipping_cost).toFixed(2) }}</span>
                </div>

                <div v-if="mainTab === 'new_orders' && order.unmatched_count === 0" class="flex gap-1 mb-1.5">
                  <button v-for="c in SHIPPING_CATEGORIES" :key="c.value"
                    @click="changeShippingCategory(order, c.value)"
                    :disabled="categoryChangingId === order.id || order.shipping_category === c.value"
                    class="text-[11px] px-2 py-0.5 rounded-full border transition disabled:cursor-default"
                    :class="order.shipping_category === c.value
                      ? ['border-[#ffcf68] bg-[#ffcf68] text-black font-semibold', c.value !== 'standard' ? 'animate-pulse' : '']
                      : 'border-card-border text-text-muted hover:border-gray-300 hover:text-text-primary'"
                    :title="order.shipping_category === c.value ? '' : t('orders.shippingBlock.rushToTitle', { label: c.label })">
                    {{ c.label }}
                  </button>
                </div>

                <div v-if="mainTab === 'new_orders' && order.unmatched_count === 0" class="relative">
                  <button v-if="order.selected_carrier_code"
                    @click="openRatesModal(order, $event)"
                    class="w-full flex items-center justify-between gap-2 text-sm rounded-lg border px-2 py-1.5 transition"
                    :class="ratesModalOrder?.id === order.id
                      ? 'border-accent bg-accent/5'
                      : 'border-card-border hover:border-gray-300 hover:bg-sidebar-bg'">
                    <span class="flex items-center gap-1.5 min-w-0">
                      <img v-if="carrierMeta(order.selected_carrier_code)" :src="carrierMeta(order.selected_carrier_code).logo"
                        @error="e => e.target.style.display='none'" class="w-7 h-7 object-contain shrink-0" />
                      <span class="text-text-primary font-semibold leading-snug truncate">
                        {{ order.selected_service_name || titleCase(order.selected_service_code) }}
                      </span>
                    </span>
                    <span class="flex items-center gap-1 shrink-0">
                      <span class="text-emerald-600 font-bold">${{ Number(order.shipping_cost).toFixed(2) }}</span>
                      <span class="text-text-muted text-xs">{{ ratesModalOrder?.id === order.id ? '▴' : '▾' }}</span>
                    </span>
                  </button>
                  <div v-else-if="orderRateState(order.id).loading" class="text-text-muted text-sm">{{ t('orders.shippingBlock.fetchingRates') }}</div>
                  <button v-else-if="order.default_shipping_option"
                    @click="openRatesModal(order, $event)"
                    class="w-full flex items-center justify-between gap-2 text-sm rounded-lg border px-2 py-1.5 transition"
                    :class="ratesModalOrder?.id === order.id
                      ? 'border-accent bg-accent/5'
                      : 'border-card-border hover:border-gray-300 hover:bg-sidebar-bg'">
                    <span class="flex items-center gap-1.5 min-w-0">
                      <img v-if="carrierMeta(order.default_shipping_option.carrier_code)" :src="carrierMeta(order.default_shipping_option.carrier_code).logo"
                        @error="e => e.target.style.display='none'" class="w-7 h-7 object-contain shrink-0" />
                      <span class="text-text-primary font-semibold leading-snug truncate">
                        {{ order.default_shipping_option.service_name || titleCase(order.default_shipping_option.service_code) }}
                      </span>
                    </span>
                    <span class="text-text-muted text-xs italic shrink-0">{{ ratesModalOrder?.id === order.id ? '▴' : '▾' }} {{ t('orders.shippingBlock.select') }}</span>
                  </button>
                  <div v-else class="text-text-muted text-sm italic">{{ t('orders.shippingBlock.notSelected') }}</div>
                </div>
                <div v-else-if="mainTab === 'new_orders'" class="text-text-muted text-sm italic">
                  {{ t('orders.shippingBlock.matchItemsToEnable') }}
                </div>
              </div>
              <!-- /shipping -->
              </template>

              <!-- ── Uploaded shipping label — flippable label/address panel ── -->
              <div v-else class="border-t border-card-border pt-1">
                <span class="hidden">{{ ensureLabelPreview(order) }}</span>
                <div class="flex items-center justify-between mb-1.5">
                  <span class="text-[11px] font-semibold text-text-muted uppercase tracking-wide">
                    {{ (labelPanelIndex[order.id] || 0) === 0 ? t('orders.labelPanel.shippingLabel') : t('orders.labelPanel.shipTo') }}
                  </span>
                  <div class="flex items-center gap-1.5">
                    <button v-if="NEW_ORDER_STATUSES.includes(order.status)" @click="removeLabel(order)" :title="t('orders.labelPanel.removeLabelTitle')"
                      class="text-text-muted hover:text-red-600 p-0.5 leading-none">
                      <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M4 7h16M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3m3 0-1 13a2 2 0 01-2 2H8a2 2 0 01-2-2L5 7h14z"
                          stroke-linecap="round" stroke-linejoin="round" />
                      </svg>
                    </button>
                    <button @click="flipLabelPanel(order)" :title="t('orders.labelPanel.previousTitle')"
                      class="text-text-muted hover:text-text-primary px-1 text-xl leading-none font-bold">‹</button>
                    <button @click="flipLabelPanel(order)" :title="t('orders.labelPanel.nextTitle')"
                      class="text-text-muted hover:text-text-primary px-1 text-xl leading-none font-bold">›</button>
                  </div>
                </div>

                <div v-if="(labelPanelIndex[order.id] || 0) === 0"
                  class="rounded-lg border border-card-border bg-sidebar-bg p-2 flex items-center justify-center min-h-[110px]">
                  <img v-if="labelPreviewUrls[order.id]" :src="labelPreviewUrls[order.id]"
                    @click="zoomedImage = labelPreviewUrls[order.id]; zoomedImageKind = 'item'"
                    class="max-w-full max-h-56 object-contain cursor-zoom-in" />
                  <div v-else class="text-text-muted text-xs italic">{{ t('orders.labelPanel.loadingLabel') }}</div>
                </div>

                <div v-else class="space-y-0 text-sm leading-tight">
                  <div class="font-bold text-text-primary text-[14px] leading-tight">{{ order.ship_to_name }}</div>
                  <div v-if="order.ship_to_company" class="text-text-secondary leading-tight">{{ order.ship_to_company }}</div>
                  <div class="text-text-secondary leading-tight">{{ order.ship_to_address1 }}</div>
                  <div v-if="order.ship_to_address2" class="text-text-secondary leading-tight">{{ order.ship_to_address2 }}</div>
                  <div class="text-text-secondary leading-tight">{{ [order.ship_to_city, order.ship_to_state].filter(Boolean).join(', ') }}{{ order.ship_to_postal_code ? ' ' + order.ship_to_postal_code : '' }}</div>
                  <div v-if="order.ship_to_country && order.ship_to_country !== 'US'"
                    class="text-text-muted leading-tight">{{ order.ship_to_country }}</div>
                </div>
              </div>

              <!-- Tracking (completed / in_production) — a voided label shows struck
                   through, with whatever replaced it (if anything yet) below it -->
              <div v-if="(mainTab === 'completed' || mainTab === 'in_production') && order.label_attempts?.length"
                class="border-t border-card-border pt-1">
                <div v-for="a in order.label_attempts" :key="a.id" class="flex items-center gap-1">
                  <a v-if="a.tracking_url" :href="a.tracking_url" target="_blank" rel="noopener" :title="a.tracking_number"
                    class="font-mono font-bold text-[13px] hover:underline truncate whitespace-nowrap overflow-hidden min-w-0"
                    :class="a.status === 'voided' ? 'line-through text-text-muted' : ''"
                    :style="a.status === 'voided' ? '' : 'color:#124b9f'">
                    {{ a.tracking_number }}
                  </a>
                  <span v-else :title="a.tracking_number"
                    class="font-mono font-bold text-[13px] truncate whitespace-nowrap overflow-hidden min-w-0"
                    :class="a.status === 'voided' ? 'line-through text-text-muted' : 'text-text-primary'">
                    {{ a.tracking_number }}
                  </span>
                  <button v-if="a.tracking_number" @click="copyTrackingNumber(a.tracking_number, $event)" :title="t('orders.tracking.copyTitle')"
                    class="shrink-0 text-text-muted hover:text-accent transition">
                    <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <rect x="9" y="9" width="12" height="12" rx="1.5" /><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1" />
                    </svg>
                  </button>
                  <span v-if="a.status === 'voided'" class="text-[10px] text-red-500 shrink-0">{{ t('orders.tracking.voided') }}</span>
                </div>
              </div>
              <div v-else-if="(mainTab === 'completed' || mainTab === 'in_production') && order.tracking_number"
                class="border-t border-card-border pt-1 flex items-center gap-1">
                <a v-if="order.tracking_url" :href="order.tracking_url" target="_blank" rel="noopener" :title="order.tracking_number"
                  class="font-mono font-bold text-[13px] hover:underline truncate whitespace-nowrap overflow-hidden min-w-0"
                  style="color:#124b9f">
                  {{ order.tracking_number }}
                </a>
                <div v-else :title="order.tracking_number"
                  class="font-mono font-bold text-[13px] text-text-primary truncate whitespace-nowrap overflow-hidden min-w-0">
                  {{ order.tracking_number }}
                </div>
                <button @click="copyTrackingNumber(order.tracking_number, $event)" :title="t('orders.tracking.copyTitle')"
                  class="shrink-0 text-text-muted hover:text-accent transition">
                  <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="9" y="9" width="12" height="12" rx="1.5" /><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1" />
                  </svg>
                </button>
              </div>

            </div><!-- /shipping panel -->

          </div><!-- /body -->

        </div><!-- /order card -->
      </div><!-- /group -->
    </template>

    <!-- Pagination -->
    <div v-if="totalPages > 1" class="flex items-center justify-center gap-1 pt-2">
      <button @click="goPage(page - 1)" :disabled="page === 1"
        class="px-3 py-1.5 rounded border border-card-border text-sm disabled:opacity-40 hover:bg-sidebar-bg transition">
        {{ t('orders.pagination.prev') }}
      </button>
      <template v-for="p in visiblePages" :key="p">
        <span v-if="p === '…'" class="px-2 text-sm text-text-muted">…</span>
        <button v-else @click="goPage(p)"
          class="min-w-[2rem] px-2 py-1.5 rounded border text-sm transition"
          :class="p === page
            ? 'bg-accent text-white border-accent'
            : 'border-card-border hover:bg-sidebar-bg text-text-primary'">
          {{ p }}
        </button>
      </template>
      <button @click="goPage(page + 1)" :disabled="page >= totalPages"
        class="px-3 py-1.5 rounded border border-card-border text-sm disabled:opacity-40 hover:bg-sidebar-bg transition">
        {{ t('orders.pagination.next') }}
      </button>
    </div>

  </div>

  <!-- ── Copy-to-clipboard toast — fixed at the click point, outside every
       card's overflow-hidden boundary ──────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="copyToast.visible" :style="{ left: copyToast.x + 'px', top: (copyToast.y - 40) + 'px' }"
      class="fixed z-[100] -translate-x-1/2 text-[11px] font-semibold text-emerald-600 bg-white px-2 py-1 rounded shadow-lg border border-emerald-200 whitespace-nowrap pointer-events-none">
      {{ copyToast.text }}
    </div>
  </Teleport>

  <!-- Auto-Trim-off "has surrounding space" warning(s) — viewport-fixed (not
       nested in the horizontally-scrolling design strip, which clips
       anything extending much past its own bounds), positioned from the
       uploaded card's own on-screen rect. -->
  <Teleport to="body">
    <div v-for="w in designWarnings" :key="w.key"
      :style="{ top: w.top + 'px', left: w.left + 'px' }"
      class="fixed z-[100] w-60 text-xs font-medium bg-amber-50 border border-amber-200 text-amber-800 rounded-lg shadow-lg px-3 py-2 pointer-events-none"
      :class="w.placement === 'left' ? '-translate-x-full -translate-y-full' : '-translate-y-full'">
      {{ w.message }}
    </div>
  </Teleport>

  <!-- ── Match modal ──────────────────────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="matchModal"
      class="fixed inset-0 bg-black/40 flex items-center justify-center z-50 pl-[28%] pr-4">
      <div class="relative bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">

        <div class="flex flex-col flex-1 min-h-0 transition-[filter] duration-150"
          :class="(showQuickEditNotice || variationSelect) ? 'blur-sm pointer-events-none select-none' : ''">

        <!-- Header -->
        <div class="flex items-start justify-between px-5 py-4 border-b border-card-border shrink-0">
          <div class="min-w-0 flex-1 pr-4">
            <h3 class="font-bold">{{ t('orders.matchModal.title') }}</h3>
            <div class="text-xs text-text-secondary mt-0.5 leading-snug line-clamp-2">
              {{ matchingItem?.raw_product_name }}
            </div>
            <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              <span v-if="matchingItem?.marketplace_sku" class="text-xs font-mono text-text-muted">
                {{ t('orders.item.sku') }} {{ matchingItem.marketplace_sku }}
              </span>
              <template v-for="[k, v] in formatOptions(matchingItem?.raw_options || {}).filter(([k]) => k.toLowerCase() !== 'personalization')" :key="k">
                <span class="text-xs text-text-secondary">
                  {{ k }}: <strong class="text-text-primary">{{ v }}</strong>
                </span>
              </template>
              <span v-if="matchingItem?.personalization" class="text-xs text-text-secondary">
                {{ t('orders.item.personalization') }} <strong :title="matchingItem.personalization" class="text-text-primary cursor-help">{{ matchingItem.personalization }}</strong>
              </span>
            </div>
          </div>
          <button @click="matchModal = false" :disabled="matchSaving"
            class="text-text-muted hover:text-text-primary text-xl leading-none shrink-0 disabled:opacity-40 disabled:cursor-not-allowed">✕</button>
        </div>

        <!-- Search -->
        <div class="px-4 py-3 border-b border-card-border shrink-0 flex gap-2">
          <input v-model="matchSearch" @keyup.enter="loadMatchProducts"
            :placeholder="t('orders.matchModal.searchPlaceholder')"
            class="flex-1 rounded-lg border border-card-border px-3 py-2 text-sm" />
          <button @click="loadMatchProducts" class="btn-secondary text-sm px-4">{{ t('orders.matchModal.search') }}</button>
        </div>

        <!-- Body: products | variants -->
        <div class="relative flex flex-1 overflow-hidden">

          <!-- Products -->
          <div class="w-1/2 border-r border-card-border overflow-y-auto">
            <div v-if="matchProductLoad" class="p-4 text-center text-sm text-text-secondary">{{ t('orders.matchModal.loading') }}</div>
            <div v-else-if="!matchProducts.length" class="p-4 text-center text-sm text-text-muted">{{ t('orders.matchModal.noProductsFound') }}</div>
            <button v-else v-for="p in matchProducts" :key="p.id"
              @click="selectProduct(p)"
              class="w-full flex items-stretch gap-3 text-left pr-4 border-b border-card-border text-sm transition hover:bg-sidebar-bg"
              :class="matchSelectedProd?.id === p.id ? 'bg-accent-light' : ''">
              <div class="w-16 self-stretch shrink-0">
                <img v-if="p.primary_image" :src="p.primary_image" :alt="p.name" class="w-full h-full object-cover" />
                <div v-else class="w-full h-full bg-gray-100" />
              </div>
              <div class="min-w-0 py-3">
                <div class="font-semibold leading-tight">{{ p.name }}</div>
                <div class="text-xs text-text-secondary font-mono mt-0.5">{{ p.sku }}</div>
                <div class="text-xs text-text-muted mt-0.5">{{ t('orders.matchModal.sizesAndColors', { sizes: p.size_count, colors: p.color_count }) }}</div>
              </div>
            </button>
          </div>

          <!-- Variants -->
          <div class="flex-1 overflow-y-auto">
            <div v-if="!matchSelectedProd" class="p-6 text-center text-sm text-text-muted">{{ t('orders.matchModal.selectProductPrompt') }}</div>
            <div v-else-if="matchVariantLoad" class="p-6 text-center text-sm text-text-secondary">{{ t('orders.matchModal.loadingVariants') }}</div>
            <div v-else-if="!sortedVariants.length" class="p-6 text-center text-sm text-text-muted">{{ t('orders.matchModal.noVariants') }}</div>
            <template v-else>
              <div class="px-4 py-2 text-xs font-semibold text-text-secondary border-b border-card-border bg-sidebar-bg/50 sticky top-0">
                {{ matchSelectedProd.name }}
              </div>
              <!-- Size-axis picker shown up front (like a shirt's size buttons) when
                   there's more than one — a product like DTF has 6 Print Layouts ×
                   ~19 Transfer Sizes each, which is overwhelming flattened into one
                   list (see matchSizeOptions/matchDisplayVariants). Combo buttons
                   (e.g. "Front + Sleeve") cover real two-area orders — see
                   comboLayoutOptions/matchComboSelected. -->
              <div v-if="matchSizeOptions.length > 1 || matchComboOptions.length"
                class="flex flex-wrap gap-1.5 px-4 py-3 border-b border-card-border">
                <button v-for="s in matchSizeOptions" :key="s" type="button"
                  @click="selectMatchSize(s)"
                  class="text-xs font-semibold px-2.5 py-1 rounded-full border transition"
                  :class="matchSizeFilter === s ? 'bg-accent text-white border-accent' : 'bg-gray-100 text-gray-700 border-transparent hover:bg-gray-200'">
                  {{ s }}
                </button>
                <button v-for="combo in matchComboOptions" :key="combo.key" type="button"
                  @click="selectMatchCombo(combo)"
                  class="text-xs font-semibold px-2.5 py-1 rounded-full border transition"
                  :class="matchComboSelected?.key === combo.key ? 'bg-accent text-white border-accent' : 'bg-gray-100 text-gray-700 border-transparent hover:bg-gray-200'">
                  {{ combo.key }}
                </button>
              </div>

              <!-- Combo selected: one dropdown per print area, prices summed below. -->
              <div v-if="matchComboSelected" class="p-4 space-y-3">
                <div v-for="(areaVariants, idx) in [matchComboVariants1, matchComboVariants2]" :key="idx">
                  <label class="text-xs font-medium text-text-muted block mb-1">
                    {{ matchComboSelected.areas[idx] }}
                  </label>
                  <select
                    :value="(idx === 0 ? matchComboVar1 : matchComboVar2)?.id ?? ''"
                    @change="(e) => { const v = areaVariants.find(x => x.id === Number(e.target.value)) || null; if (idx === 0) matchComboVar1 = v; else matchComboVar2 = v }"
                    class="w-full rounded-lg border border-card-border px-2 py-1.5 text-sm">
                    <option value="" disabled>{{ t('orders.matchModal.selectSizePrompt') }}</option>
                    <option v-for="v in areaVariants" :key="v.id" :value="v.id">
                      {{ v.color }} — ${{ Number(v.cost).toFixed(2) }}
                    </option>
                  </select>
                </div>
                <div v-if="matchComboVar1 && matchComboVar2" class="text-sm font-semibold text-text-primary text-right">
                  ${{ Number(matchComboVar1.cost).toFixed(2) }} + ${{ Number(matchComboVar2.cost).toFixed(2) }}
                  = ${{ matchComboTotal.toFixed(2) }}
                </div>
              </div>

              <template v-else>
                <div v-if="matchSizeOptions.length > 1 && !matchSizeFilter" class="p-6 text-center text-sm text-text-muted">
                  {{ t('orders.matchModal.selectSizePrompt') }}
                </div>
                <button v-for="v in matchDisplayVariants" :key="v.id"
                  @click="matchSelectedVar = v"
                  class="w-full text-left flex items-center gap-3 px-4 py-3 border-b border-card-border transition hover:bg-sidebar-bg"
                  :class="matchSelectedVar?.id === v.id ? 'bg-accent-light' : ''">
                  <span v-if="v.size && matchSizeOptions.length <= 1"
                    class="shrink-0 min-w-[36px] text-center text-xs font-bold px-2 py-0.5 rounded bg-gray-100 text-gray-700">
                    {{ v.size }}
                  </span>
                  <span v-else-if="matchSizeOptions.length <= 1" class="shrink-0 min-w-[36px] text-center text-xs text-text-muted">—</span>
                  <span class="flex-1 text-sm">{{ v.color || '—' }}</span>
                  <span :title="v.is_dark ? t('orders.matchModal.darkGarmentTitle') : t('orders.matchModal.lightGarmentTitle')"
                    class="w-3.5 h-3.5 rounded-full border shrink-0"
                    :class="v.is_dark ? 'bg-gray-900 border-gray-600' : 'bg-white border-gray-400'"></span>
                  <span class="text-xs text-text-secondary font-medium shrink-0">
                    ${{ Number(v.cost).toFixed(2) }}
                  </span>
                  <span v-if="matchSelectedVar?.id === v.id" class="text-accent shrink-0">✓</span>
                </button>
              </template>
            </template>
          </div>

        </div>

        <!-- Footer -->
        <div class="px-5 py-4 border-t border-card-border shrink-0 flex items-center justify-end gap-3">
          <div class="flex gap-2 shrink-0">
            <button @click="matchModal = false" :disabled="matchSaving" class="btn-secondary text-sm disabled:opacity-50">{{ t('common.cancel') }}</button>
            <button @click="saveMatch"
              :disabled="!matchVariantPayload() || matchSaving"
              class="btn-primary text-sm disabled:opacity-50">
              {{ matchSaving ? t('orders.matchModal.saving') : t('orders.matchModal.confirmMatch') }}
            </button>
          </div>
        </div>

        </div>

        <!-- Quick-edit notice — blocks the card until acknowledged -->
        <div v-if="showQuickEditNotice"
          class="absolute inset-0 z-10 flex items-center justify-center bg-black/10 rounded-2xl">
          <div class="bg-white rounded-xl shadow-2xl border border-amber-200 max-w-sm w-full mx-6 p-5 text-center space-y-3">
            <svg class="w-8 h-8 mx-auto text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M12 9v4m0 4h.01M10.29 3.86l-8.18 14.18A1 1 0 003 19.6h18a1 1 0 00.89-1.56L13.71 3.86a1 1 0 00-1.73 0z" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <p class="text-sm font-semibold text-text-primary">
              {{ t('orders.quickEditNotice.title') }}
            </p>
            <p class="text-sm text-text-secondary">
              {{ t('orders.quickEditNotice.message') }}
            </p>
            <button @click="showQuickEditNotice = false" class="btn-primary text-sm w-full">{{ t('orders.quickEditNotice.gotIt') }}</button>
          </div>
        </div>

        <!-- Cold-start variation selection — which of these fields define the
             product (vs. order-specific text)? Only shown once per field
             name per store; see askVariationKeys(). -->
        <div v-if="variationSelect"
          class="absolute inset-0 z-10 flex items-center justify-center bg-black/10 rounded-2xl">
          <div class="bg-white rounded-xl shadow-2xl border border-card-border max-w-sm w-full mx-6 p-5 space-y-3">
            <p class="text-sm font-semibold text-text-primary">
              {{ t('orders.variationSelect.title') }}
            </p>
            <p class="text-xs text-text-secondary">
              {{ t('orders.variationSelect.message') }}
            </p>
            <div v-if="Object.keys(variationSelect.establishedFields).length" class="space-y-1.5">
              <label v-for="(value, name) in variationSelect.establishedFields" :key="name"
                class="flex items-start gap-2 text-sm opacity-60" :title="t('orders.variationSelect.alreadyKnownTitle')">
                <input type="checkbox" checked disabled class="mt-0.5" />
                <span><strong class="text-text-primary">{{ name }}:</strong> {{ value }}</span>
              </label>
            </div>
            <div class="space-y-1.5">
              <label v-for="(value, name) in variationSelect.fields" :key="name"
                class="flex items-start gap-2 text-sm cursor-pointer">
                <input type="checkbox" v-model="variationSelect.checked[name]" class="mt-0.5" />
                <span><strong class="text-text-primary">{{ name }}:</strong> {{ value }}</span>
              </label>
            </div>
            <div class="flex gap-2 pt-1">
              <button @click="skipVariationKeys" class="btn-secondary text-sm flex-1">{{ t('orders.variationSelect.notNow') }}</button>
              <button @click="confirmVariationKeys" class="btn-primary text-sm flex-1">{{ t('common.save') }}</button>
            </div>
          </div>
        </div>

      </div>
    </div>
  </Teleport>

  <!-- ── Add Item modal (covers both "clone this item" and "+ Add Item") ──────── -->
  <Teleport to="body">
    <div v-if="addItemModal"
      class="fixed inset-0 bg-black/40 flex items-center justify-center z-50 pl-[28%] pr-4">
      <div class="relative bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">

        <!-- Header -->
        <div class="flex items-start justify-between px-5 py-4 border-b border-card-border shrink-0">
          <div class="min-w-0 flex-1 pr-4">
            <h3 class="font-bold">{{ t('orders.addItemModal.title') }}</h3>
            <div class="text-xs text-text-secondary mt-0.5">
              {{ t('orders.addItemModal.description') }}
            </div>
          </div>
          <button @click="addItemModal = false" :disabled="addItemSaving"
            class="text-text-muted hover:text-text-primary text-xl leading-none shrink-0 disabled:opacity-40 disabled:cursor-not-allowed">✕</button>
        </div>

        <!-- Search -->
        <div class="px-4 py-3 border-b border-card-border shrink-0 flex gap-2">
          <input v-model="addItemSearch" @keyup.enter="loadAddItemProducts"
            :placeholder="t('orders.matchModal.searchPlaceholder')"
            class="flex-1 rounded-lg border border-card-border px-3 py-2 text-sm" />
          <button @click="loadAddItemProducts" class="btn-secondary text-sm px-4">{{ t('orders.matchModal.search') }}</button>
        </div>

        <!-- Body: products | variants -->
        <div class="relative flex flex-1 overflow-hidden">

          <!-- Products -->
          <div class="w-1/2 border-r border-card-border overflow-y-auto">
            <div v-if="addItemProductLoad" class="p-4 text-center text-sm text-text-secondary">{{ t('orders.matchModal.loading') }}</div>
            <div v-else-if="!addItemProducts.length" class="p-4 text-center text-sm text-text-muted">{{ t('orders.matchModal.noProductsFound') }}</div>
            <button v-else v-for="p in addItemProducts" :key="p.id"
              @click="selectAddItemProduct(p)"
              class="w-full flex items-stretch gap-3 text-left pr-4 border-b border-card-border text-sm transition hover:bg-sidebar-bg"
              :class="addItemSelectedProd?.id === p.id ? 'bg-accent-light' : ''">
              <div class="w-16 self-stretch shrink-0">
                <img v-if="p.primary_image" :src="p.primary_image" :alt="p.name" class="w-full h-full object-cover" />
                <div v-else class="w-full h-full bg-gray-100" />
              </div>
              <div class="min-w-0 py-3">
                <div class="font-semibold leading-tight">{{ p.name }}</div>
                <div class="text-xs text-text-secondary font-mono mt-0.5">{{ p.sku }}</div>
                <div class="text-xs text-text-muted mt-0.5">{{ t('orders.matchModal.sizesAndColors', { sizes: p.size_count, colors: p.color_count }) }}</div>
              </div>
            </button>
          </div>

          <!-- Variants -->
          <div class="flex-1 overflow-y-auto">
            <div v-if="!addItemSelectedProd" class="p-6 text-center text-sm text-text-muted">{{ t('orders.matchModal.selectProductPrompt') }}</div>
            <div v-else-if="addItemVariantLoad" class="p-6 text-center text-sm text-text-secondary">{{ t('orders.matchModal.loadingVariants') }}</div>
            <div v-else-if="!addItemSortedVariants.length" class="p-6 text-center text-sm text-text-muted">{{ t('orders.matchModal.noVariants') }}</div>
            <template v-else>
              <div class="px-4 py-2 text-xs font-semibold text-text-secondary border-b border-card-border bg-sidebar-bg/50 sticky top-0">
                {{ addItemSelectedProd.name }}
              </div>
              <div v-if="addItemSizeOptions.length > 1 || addItemComboOptions.length"
                class="flex flex-wrap gap-1.5 px-4 py-3 border-b border-card-border">
                <button v-for="s in addItemSizeOptions" :key="s" type="button"
                  @click="selectAddItemSize(s)"
                  class="text-xs font-semibold px-2.5 py-1 rounded-full border transition"
                  :class="addItemSizeFilter === s ? 'bg-accent text-white border-accent' : 'bg-gray-100 text-gray-700 border-transparent hover:bg-gray-200'">
                  {{ s }}
                </button>
                <button v-for="combo in addItemComboOptions" :key="combo.key" type="button"
                  @click="selectAddItemCombo(combo)"
                  class="text-xs font-semibold px-2.5 py-1 rounded-full border transition"
                  :class="addItemComboSelected?.key === combo.key ? 'bg-accent text-white border-accent' : 'bg-gray-100 text-gray-700 border-transparent hover:bg-gray-200'">
                  {{ combo.key }}
                </button>
              </div>

              <div v-if="addItemComboSelected" class="p-4 space-y-3">
                <div v-for="(areaVariants, idx) in [addItemComboVariants1, addItemComboVariants2]" :key="idx">
                  <label class="text-xs font-medium text-text-muted block mb-1">
                    {{ addItemComboSelected.areas[idx] }}
                  </label>
                  <select
                    :value="(idx === 0 ? addItemComboVar1 : addItemComboVar2)?.id ?? ''"
                    @change="(e) => { const v = areaVariants.find(x => x.id === Number(e.target.value)) || null; if (idx === 0) addItemComboVar1 = v; else addItemComboVar2 = v }"
                    class="w-full rounded-lg border border-card-border px-2 py-1.5 text-sm">
                    <option value="" disabled>{{ t('orders.matchModal.selectSizePrompt') }}</option>
                    <option v-for="v in areaVariants" :key="v.id" :value="v.id">
                      {{ v.color }} — ${{ Number(v.cost).toFixed(2) }}
                    </option>
                  </select>
                </div>
                <div v-if="addItemComboVar1 && addItemComboVar2" class="text-sm font-semibold text-text-primary text-right">
                  ${{ Number(addItemComboVar1.cost).toFixed(2) }} + ${{ Number(addItemComboVar2.cost).toFixed(2) }}
                  = ${{ addItemComboTotal.toFixed(2) }}
                </div>
              </div>

              <template v-else>
                <div v-if="addItemSizeOptions.length > 1 && !addItemSizeFilter" class="p-6 text-center text-sm text-text-muted">
                  {{ t('orders.matchModal.selectSizePrompt') }}
                </div>
                <button v-for="v in addItemDisplayVariants" :key="v.id"
                  @click="addItemSelectedVar = v"
                  class="w-full text-left flex items-center gap-3 px-4 py-3 border-b border-card-border transition hover:bg-sidebar-bg"
                  :class="addItemSelectedVar?.id === v.id ? 'bg-accent-light' : ''">
                  <span v-if="v.size && addItemSizeOptions.length <= 1"
                    class="shrink-0 min-w-[36px] text-center text-xs font-bold px-2 py-0.5 rounded bg-gray-100 text-gray-700">
                    {{ v.size }}
                  </span>
                  <span v-else-if="addItemSizeOptions.length <= 1" class="shrink-0 min-w-[36px] text-center text-xs text-text-muted">—</span>
                  <span class="flex-1 text-sm">{{ v.color || '—' }}</span>
                  <span :title="v.is_dark ? t('orders.matchModal.darkGarmentTitle') : t('orders.matchModal.lightGarmentTitle')"
                    class="w-3.5 h-3.5 rounded-full border shrink-0"
                    :class="v.is_dark ? 'bg-gray-900 border-gray-600' : 'bg-white border-gray-400'"></span>
                  <span class="text-xs text-text-secondary font-medium shrink-0">
                    ${{ Number(v.cost).toFixed(2) }}
                  </span>
                  <span v-if="addItemSelectedVar?.id === v.id" class="text-accent shrink-0">✓</span>
                </button>
              </template>
            </template>
          </div>
        </div>

        <!-- Footer -->
        <div class="px-5 py-4 border-t border-card-border shrink-0 space-y-3">
          <div class="flex gap-3">
            <div class="flex-1">
              <label class="text-xs text-text-secondary block mb-1">{{ t('orders.addItemModal.itemNameLabel') }}</label>
              <input v-model="addItemName" class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
            </div>
            <div class="w-32">
              <label class="text-xs text-text-secondary block mb-1">{{ t('orders.addItemModal.skuLabel') }}</label>
              <input v-model="addItemSku" class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
            </div>
            <div class="w-20">
              <label class="text-xs text-text-secondary block mb-1">{{ t('orders.addItemModal.qtyLabel') }}</label>
              <input type="number" min="1" v-model.number="addItemQty"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
            </div>
          </div>
          <div class="flex justify-end gap-2">
            <button @click="addItemModal = false" :disabled="addItemSaving" class="btn-secondary text-sm disabled:opacity-50">{{ t('common.cancel') }}</button>
            <button @click="saveAddItem"
              :disabled="!addItemVariantPayload() || addItemSaving"
              class="btn-primary text-sm disabled:opacity-50">
              {{ addItemSaving ? t('orders.addItemModal.adding') : t('orders.addItemModal.title') }}
            </button>
          </div>
        </div>

      </div>
    </div>
  </Teleport>

  <!-- ── Address Edit Modal ──────────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="editingAddressId" class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      @click.self="cancelAddressEdit">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-2xl">

        <!-- Header -->
        <div class="flex items-center justify-between px-5 py-4 border-b border-card-border">
          <div>
            <h3 class="font-bold text-base leading-tight">{{ t('orders.addressModal.title') }}</h3>
            <p v-if="addressEditMeta.name" class="text-xs text-text-secondary mt-0.5">
              {{ addressEditMeta.name }}
              <span v-if="addressEditMeta.orderNo" class="text-text-muted">({{ addressEditMeta.orderNo }})</span>
            </p>
          </div>
          <button @click="cancelAddressEdit" class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
        </div>

        <!-- Fields -->
        <div class="px-5 py-4 flex gap-3 items-stretch">
          <div class="flex-1 min-w-0 space-y-2">
            <div>
              <label class="text-[11px] text-text-muted font-semibold uppercase tracking-wide">{{ t('orders.addressModal.nameLabel') }}</label>
              <input v-model="addressDraft.ship_to_name" class="addr-input mt-0.5"
                :class="addressDraft.ship_to_name ? '' : 'border-red-400'" :placeholder="t('orders.addressModal.namePlaceholder')" />
            </div>
            <div>
              <label class="text-[11px] text-text-muted font-semibold uppercase tracking-wide">{{ t('orders.addressModal.companyLabel') }}</label>
              <input v-model="addressDraft.ship_to_company" class="addr-input mt-0.5" :placeholder="t('orders.addressModal.companyPlaceholder')" />
            </div>
            <div>
              <label class="text-[11px] text-text-muted font-semibold uppercase tracking-wide">{{ t('orders.addressModal.address1Label') }}</label>
              <input v-model="addressDraft.ship_to_address1" class="addr-input mt-0.5"
                :class="addressDraft.ship_to_address1 ? '' : 'border-red-400'" />
            </div>
            <div>
              <label class="text-[11px] text-text-muted font-semibold uppercase tracking-wide">{{ t('orders.addressModal.address2Label') }}</label>
              <input v-model="addressDraft.ship_to_address2" class="addr-input mt-0.5" :placeholder="t('orders.addressModal.address2Placeholder')" />
            </div>
            <div>
              <label class="text-[11px] text-text-muted font-semibold uppercase tracking-wide">{{ t('orders.addressModal.cityLabel') }}</label>
              <input v-model="addressDraft.ship_to_city" class="addr-input mt-0.5"
                :class="addressDraft.ship_to_city ? '' : 'border-red-400'" />
            </div>
            <div class="flex gap-2">
              <div class="w-24">
                <label class="text-[11px] text-text-muted font-semibold uppercase tracking-wide">{{ t('orders.addressModal.stateLabel') }}</label>
                <input v-model="addressDraft.ship_to_state" class="addr-input mt-0.5"
                  :class="addressDraft.ship_to_state ? '' : 'border-red-400'" placeholder="KY" />
              </div>
              <div class="flex-1">
                <label class="text-[11px] text-text-muted font-semibold uppercase tracking-wide">{{ t('orders.addressModal.zipLabel') }}</label>
                <input v-model="addressDraft.ship_to_postal_code" class="addr-input mt-0.5"
                  :class="addressDraft.ship_to_postal_code ? '' : 'border-red-400'" />
              </div>
              <div class="w-16">
                <label class="text-[11px] text-text-muted font-semibold uppercase tracking-wide">{{ t('orders.addressModal.countryLabel') }}</label>
                <input v-model="addressDraft.ship_to_country" class="addr-input mt-0.5" placeholder="US" />
              </div>
            </div>
          </div>

          <div class="w-[16rem] shrink-0 bg-sidebar-bg border border-card-border rounded-xl p-3 flex flex-col">
            <div class="text-[11px] font-semibold text-text-muted uppercase tracking-wide mb-1">{{ t('orders.addressModal.speedUpTitle') }}</div>
            <div class="text-[11px] text-text-muted mb-1.5">{{ t('orders.addressModal.speedUpDescription') }}</div>
            <textarea v-model="addressPasteText" @paste="onAddressPaste"
              :placeholder="t('orders.addressModal.pastePlaceholder')"
              class="flex-1 w-full rounded-lg border border-dashed border-card-border px-2 py-1.5 text-xs text-text-muted bg-white focus:outline-none focus:border-accent resize-none"></textarea>
          </div>
        </div>

        <!-- Footer -->
        <div class="px-5 py-4 border-t border-card-border flex gap-2 justify-end">
          <button @click="cancelAddressEdit" class="btn-secondary text-sm">{{ t('common.cancel') }}</button>
          <button @click="saveAddress()" :disabled="addressSaving"
            class="btn-primary text-sm disabled:opacity-50">
            {{ addressSaving ? t('common.saving') : t('common.save') }}
          </button>
        </div>

      </div>
    </div>
  </Teleport>

  <!-- ── Send to Print confirmation ───────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="sendConfirmOrders.length" class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      @click.self="closeSendConfirm">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col">

        <!-- Header -->
        <div class="px-5 py-4 border-b border-card-border shrink-0">
          <h3 class="font-bold text-base leading-tight">
            {{ sendConfirmOrders.length > 1 ? t('orders.sendConfirmModal.titlePlural', { count: sendConfirmOrders.length }) : t('orders.sendConfirmModal.titleSingle') }}
          </h3>
          <p class="text-xs text-text-secondary mt-1">
            {{ t('orders.sendConfirmModal.balanceWarning') }}
          </p>
        </div>

        <!-- Tagged-order warning — a tag marks "deliberately held back"; sending
             clears it automatically, so make sure that's really intended. -->
        <div v-if="sendConfirmOrders.some(o => o.tag)"
          class="mx-5 mt-4 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-900 space-y-1.5 shrink-0">
          <div class="font-semibold">
            ⚠ {{ sendConfirmOrders.filter(o => o.tag).length === 1 ? t('orders.sendConfirmModal.taggedWarningSingle') : t('orders.sendConfirmModal.taggedWarningPlural') }}
          </div>
          <div>
            {{ t('orders.sendConfirmModal.taggedExplain') }}
          </div>
          <div class="flex flex-wrap gap-1.5 pt-0.5">
            <span v-for="order in sendConfirmOrders.filter(o => o.tag)" :key="order.id"
              class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-text-primary"
              :style="{ backgroundColor: order.tag.color + '22', borderColor: order.tag.color }">
              <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: order.tag.color }"></span>
              {{ order.external_order_number }} — {{ order.tag.name }}
            </span>
          </div>
        </div>

        <!-- Order / item breakdown -->
        <div class="px-5 py-4 space-y-4 overflow-y-auto">
          <div v-for="order in sendConfirmOrders" :key="order.id" class="space-y-1.5">
            <div class="flex items-center justify-between text-sm">
              <span class="font-mono font-semibold text-text-primary">{{ order.external_order_number }}</span>
              <span class="font-bold text-blue-600 tabular-nums">${{ orderCostTotal(order).toFixed(2) }}</span>
            </div>
            <div class="space-y-1 pl-3 border-l-2 border-card-border">
              <div v-for="item in order.items.filter(i => Number(i.unit_price) >= 0)" :key="item.id"
                class="flex items-center justify-between text-xs text-text-secondary gap-2">
                <span class="truncate">{{ item.pc_product_name || item.raw_product_name }}</span>
                <span class="shrink-0">× {{ item.quantity }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Cost breakdown -->
        <div class="px-5 py-3 border-t border-card-border bg-sidebar-bg space-y-1 shrink-0">
          <div class="flex items-center justify-between text-xs text-text-secondary">
            <span>{{ t('orders.sendConfirmModal.itemCost') }}</span>
            <span class="tabular-nums">${{ sendConfirmOrders.reduce((s, o) => s + Number(o.item_cost || 0), 0).toFixed(2) }}</span>
          </div>
          <div class="flex items-center justify-between text-xs text-text-secondary">
            <span>{{ t('orders.sendConfirmModal.shipping') }}</span>
            <span class="tabular-nums">${{ sendConfirmOrders.reduce((s, o) => s + Number(o.shipping_cost || 0), 0).toFixed(2) }}</span>
          </div>
          <div v-if="sendConfirmOrders.some(o => Number(o.extra_print_area_fee) > 0)"
            class="flex items-center justify-between text-xs text-text-secondary">
            <span>{{ t('orders.sendConfirmModal.extraPrintArea') }}</span>
            <span class="tabular-nums">${{ sendConfirmOrders.reduce((s, o) => s + Number(o.extra_print_area_fee || 0), 0).toFixed(2) }}</span>
          </div>
          <div class="flex items-center justify-between font-bold text-sm pt-1.5 border-t border-card-border">
            <span>{{ t('orders.sendConfirmModal.total') }}</span>
            <span class="text-blue-600 tabular-nums">${{ sendConfirmTotal.toFixed(2) }}</span>
          </div>
        </div>

        <!-- Footer -->
        <div class="px-5 py-4 border-t border-card-border flex gap-2 justify-end shrink-0">
          <button @click="closeSendConfirm" :disabled="sendConfirmLoading" class="btn-secondary text-sm">{{ t('common.cancel') }}</button>
          <button @click="confirmSendToPrint" :disabled="sendConfirmLoading"
            class="btn-primary text-sm disabled:opacity-50">
            {{ sendConfirmLoading ? t('orders.sendConfirmModal.sending') : t('orders.sendConfirmModal.confirmSend') }}
          </button>
        </div>

      </div>
    </div>
  </Teleport>

  <!-- ── Manage Tags modal (sub-user only) ───────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="manageTagsModal" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="font-semibold text-lg">{{ t('orders.tagsModal.title') }}</h3>
          <button @click="manageTagsModal = false" class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
        </div>

        <div v-if="tagError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ tagError }}</div>

        <div class="space-y-1.5 max-h-56 overflow-y-auto">
          <div v-for="tag in availableTags" :key="tag.id"
            class="flex items-center gap-2 px-2 py-1.5 rounded-lg border border-card-border">
            <span class="w-3 h-3 rounded-full shrink-0" :style="{ backgroundColor: tag.color }"></span>
            <span class="flex-1 min-w-0 text-sm truncate">{{ tag.name }}</span>
            <button @click="removeTag(tag)" class="text-xs text-red-600 hover:underline shrink-0">{{ t('common.delete') }}</button>
          </div>
          <div v-if="!availableTags.length" class="text-sm text-text-muted text-center py-3">{{ t('orders.tagsModal.noTagsYet') }}</div>
        </div>

        <div class="border-t border-card-border pt-4 space-y-2">
          <label class="text-xs text-text-secondary block mb-1">{{ t('orders.tagsModal.newTagLabel') }}</label>
          <div class="flex gap-2">
            <input v-model="newTagColor" type="color" class="w-10 h-10 rounded-lg border border-card-border shrink-0 cursor-pointer p-0.5" />
            <input v-model="newTagName" @keyup.enter="createTag" :placeholder="t('orders.tagsModal.newTagPlaceholder')"
              class="flex-1 min-w-0 rounded-lg border border-card-border px-3 py-2 text-sm" />
            <button @click="createTag" :disabled="tagSaving || !newTagName.trim()"
              class="btn-primary text-sm px-3 shrink-0 disabled:opacity-50">
              {{ tagSaving ? '…' : t('common.add') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- ── Original Listing Tooltip ─────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="originTooltipItem && formatOptions(originTooltipItem.raw_options).length"
      class="fixed pointer-events-none whitespace-nowrap text-xs bg-gray-900 text-white px-2.5 py-1.5 rounded shadow-lg z-50 space-y-0.5"
      :style="originTooltipStyle">
      <div class="text-[10px] uppercase tracking-wide text-gray-400 font-semibold mb-0.5">{{ t('orders.originTooltip.originalListing') }}</div>
      <div v-for="[k, v] in formatOptions(originTooltipItem.raw_options).filter(([k]) => k.toLowerCase() !== 'personalization')" :key="k">
        {{ k }}: <strong>{{ v }}</strong>
      </div>
    </div>
  </Teleport>

  <!-- ── Order Actions Menu (⋮) ───────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="actionsMenuOrder">
      <!-- backdrop (click to close) -->
      <div class="fixed inset-0 z-40" @click="actionsMenuOrder = null"></div>

      <div class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border overflow-hidden py-1"
        :style="actionsMenuStyle">
        <button v-if="NEW_ORDER_STATUSES.includes(actionsMenuOrder.status) && !actionsMenuOrder.buyer_note && !actionsMenuOrder.internal_note"
          @click="addNote(actionsMenuOrder); actionsMenuOrder = null"
          class="w-full flex items-center gap-2 px-3 py-2 text-base text-left hover:bg-sidebar-bg transition">
          {{ t('orders.actionsMenu.addNote') }}
        </button>
        <button v-if="NEW_ORDER_STATUSES.includes(actionsMenuOrder.status) && !actionsMenuOrder.is_gift"
          @click="toggleGift(actionsMenuOrder); actionsMenuOrder = null"
          class="w-full flex items-center gap-2 px-3 py-2 text-base text-left hover:bg-sidebar-bg transition">
          {{ t('orders.actionsMenu.markAsGift') }}
        </button>
        <button v-else-if="NEW_ORDER_STATUSES.includes(actionsMenuOrder.status)"
          @click="toggleGift(actionsMenuOrder); actionsMenuOrder = null"
          class="w-full flex items-center gap-2 px-3 py-2 text-base text-left text-text-secondary hover:bg-sidebar-bg transition">
          {{ t('orders.actionsMenu.removeGiftMark') }}
        </button>
        <button v-if="NEW_ORDER_STATUSES.includes(actionsMenuOrder.status) && !actionsMenuOrder.tag" @click.stop="toggleTagSubmenu($event)"
          class="w-full flex items-center justify-between px-3 py-2 text-base text-left transition"
          :class="tagSubmenuOpen ? 'bg-sidebar-bg' : 'hover:bg-sidebar-bg'">
          <span>{{ t('orders.actionsMenu.addTag') }}</span>
          <span class="text-text-muted text-sm">▸</span>
        </button>
        <button v-if="actionsMenuOrder.status === 'ready'"
          @click="openSendConfirm(actionsMenuOrder); actionsMenuOrder = null"
          class="w-full flex items-center gap-2 px-3 py-2 text-base text-left hover:bg-sidebar-bg transition disabled:opacity-50">
          {{ t('orders.actionsMenu.sendToPrint') }}
        </button>
        <button v-if="actionsMenuOrder.status === 'sent_to_print'"
          @click="recallOrder(actionsMenuOrder); actionsMenuOrder = null"
          :disabled="recallLoadingId === actionsMenuOrder.id"
          class="w-full flex items-center gap-2 px-3 py-2 text-base text-left hover:bg-sidebar-bg transition disabled:opacity-50">
          {{ t('orders.actionsMenu.moveBackToNewOrders') }}
        </button>
        <button v-if="RESHIPPABLE_STATUSES.includes(actionsMenuOrder.status) &&
            (!actionsMenuOrder.reship_info || actionsMenuOrder.reship_info.can_reship_again)"
          @click="openReshipModal(actionsMenuOrder); actionsMenuOrder = null"
          class="w-full flex items-center gap-2 px-3 py-2 text-base text-left hover:bg-sidebar-bg transition">
          {{ t('orders.actionsMenu.reshipRefundRequest') }}
        </button>
        <button v-if="NEW_ORDER_STATUSES.includes(actionsMenuOrder.status) && actionsMenuOrder.label_source !== 'uploaded' && !actionsMenuOrder.tracking_number"
          @click="triggerLabelUpload(actionsMenuOrder); actionsMenuOrder = null"
          class="w-full flex items-center gap-2 px-3 py-2 text-base text-left hover:bg-sidebar-bg transition">
          {{ t('orders.actionsMenu.uploadShippingLabel') }}
        </button>
        <button v-if="NEW_ORDER_STATUSES.includes(actionsMenuOrder.status)"
          @click="hideOrder(actionsMenuOrder); actionsMenuOrder = null"
          :disabled="hideLoadingId === actionsMenuOrder.id"
          class="w-full flex items-center gap-2 px-3 py-2 text-base text-left text-red-600 hover:bg-red-50 transition disabled:opacity-50">
          {{ t('orders.actionsMenu.remove') }}
        </button>
      </div>
    </div>
  </Teleport>

  <input ref="labelFileInputEl" type="file"
    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
    class="hidden" @change="onLabelFileChosen" />

  <!-- ── Add Tag flyout — own fixed-position Teleport, not nested inside the
       actions menu panel above: that panel has overflow-hidden (to keep hover
       backgrounds inside its rounded corners), which clips anything positioned
       outside its own box, same issue the rates modal comment below describes. -->
  <Teleport to="body">
    <div v-if="tagSubmenuOpen">
      <div class="fixed inset-0 z-40" @click="tagSubmenuOpen = false"></div>
      <div class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border overflow-hidden py-1"
        :style="tagSubmenuStyle">
        <button v-for="tag in availableTags" :key="tag.id"
          @click="setOrderTag(actionsMenuOrder, tag.id); tagSubmenuOpen = false; actionsMenuOrder = null"
          class="w-full flex items-center gap-2 text-left px-3 py-2 text-base hover:bg-sidebar-bg transition">
          <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: tag.color }"></span>
          {{ tag.name }}
        </button>
        <div v-if="!availableTags.length" class="px-3 py-2 text-sm text-text-muted">
          {{ t('orders.tagSubmenu.noTagsYet') }}{{ auth.isTeamMember ? '' : t('orders.tagSubmenu.createOneSuffix') }}
        </div>
        <button v-if="!auth.isTeamMember"
          @click="tagSubmenuOpen = false; actionsMenuOrder = null; openManageTags()"
          class="w-full text-left px-3 py-2 text-base text-accent font-medium border-t border-card-border hover:bg-sidebar-bg transition">
          {{ t('orders.tagSubmenu.manageTags') }}
        </button>
      </div>
    </div>
  </Teleport>

  <!-- ── Change Tag flyout (click the applied-tag pill in a card's header) ──── -->
  <Teleport to="body">
    <div v-if="tagMenuOrder">
      <div class="fixed inset-0 z-40" @click="tagMenuOrder = null"></div>
      <div class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border overflow-hidden py-1"
        :style="tagMenuStyle">
        <button @click="setOrderTag(tagMenuOrder, null)"
          class="w-full text-left px-3 py-2 text-sm text-text-secondary hover:bg-sidebar-bg">
          {{ t('orders.tagChangeMenu.noTag') }}
        </button>
        <button v-for="tag in availableTags" :key="tag.id" @click="setOrderTag(tagMenuOrder, tag.id)"
          class="w-full flex items-center gap-2 text-left px-3 py-2 text-sm text-text-primary hover:bg-sidebar-bg">
          <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: tag.color }"></span>
          {{ tag.name }}
        </button>
        <button v-if="!auth.isTeamMember" @click="tagMenuOrder = null; openManageTags()"
          class="w-full text-left px-3 py-2 text-sm text-accent font-medium border-t border-card-border hover:bg-sidebar-bg">
          {{ t('orders.tagChangeMenu.manageTags') }}
        </button>
      </div>
    </div>
  </Teleport>

  <!-- ── Shipping rates panel ─────────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="ratesModalOrder">
      <div class="fixed inset-0 z-40" @click="ratesModalOrder = null"></div>

      <div class="fixed z-50 bg-white border border-card-border rounded-xl shadow-2xl overflow-hidden"
        :style="ratesModalStyle">
        <div class="px-3 py-2.5 space-y-1.5 max-h-72 overflow-y-auto">
          <div v-if="orderRateState(ratesModalOrder.id).loading"
            class="text-center text-text-muted text-sm py-4">{{ t('orders.ratesPanel.fetchingRates') }}</div>
          <div v-else-if="orderRateState(ratesModalOrder.id).error"
            class="text-red-500 text-sm text-center py-3">
            {{ orderRateState(ratesModalOrder.id).error }}
            <button @click="fetchRates(ratesModalOrder)" class="block mx-auto mt-1 text-xs text-accent hover:underline">{{ t('orders.ratesPanel.tryAgain') }}</button>
          </div>
          <template v-else-if="orderRateState(ratesModalOrder.id).rates.length">
            <button
              v-for="rate in orderRateState(ratesModalOrder.id).rates"
              :key="rate.service_code"
              @click="selectShipping(ratesModalOrder, rate); ratesModalOrder = null"
              :disabled="selectingShippingId === ratesModalOrder.id"
              class="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border-2 transition text-left"
              :class="(ratesModalOrder.selected_service_code === rate.service_code || (!ratesModalOrder.selected_service_code && rate.is_default))
                ? 'border-emerald-400 bg-emerald-50'
                : 'border-card-border hover:border-gray-300 hover:bg-sidebar-bg'">
              <div class="flex items-center gap-2 min-w-0">
                <img v-if="carrierMeta(rate.carrier_code)" :src="carrierMeta(rate.carrier_code).logo"
                  @error="e => e.target.style.display='none'" class="w-6 h-6 object-contain shrink-0" />
                <div class="min-w-0">
                  <div class="font-semibold text-text-primary text-xs leading-snug">
                    {{ rate.service_name }}
                    <span v-if="rate.is_default" class="text-[10px] text-emerald-600 font-semibold ml-1">{{ t('orders.ratesPanel.default') }}</span>
                  </div>
                  <div class="text-[10px] text-text-muted">{{ carrierMeta(rate.carrier_code)?.name || rate.carrier_code?.toUpperCase() }}</div>
                </div>
              </div>
              <div class="shrink-0 text-right">
                <div class="font-bold text-sm"
                  :class="(ratesModalOrder.selected_service_code === rate.service_code || (!ratesModalOrder.selected_service_code && rate.is_default)) ? 'text-emerald-600' : 'text-text-primary'">
                  ${{ rate.displayed_rate.toFixed(2) }}
                </div>
                <div v-if="ratesModalOrder.selected_service_code === rate.service_code"
                  class="text-[10px] text-emerald-600 font-semibold">{{ t('orders.ratesPanel.selected') }}</div>
              </div>
            </button>
          </template>
          <button @click="fetchRates(ratesModalOrder)"
            :disabled="orderRateState(ratesModalOrder.id).loading"
            class="w-full text-[11px] text-text-muted hover:text-text-primary text-center py-1 disabled:opacity-50">
            {{ t('orders.ratesPanel.refresh') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- ── Design draft pickers — print area / color, two independent popovers ─ -->
  <Teleport to="body">
    <div v-if="activeDraftForPicker">
      <div class="fixed inset-0 z-40" @click="draftPickerOpenId = null"></div>

      <!-- Print area popover -->
      <div v-if="draftPickerKind === 'area'"
        class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border overflow-hidden p-2"
        :style="[draftPickerStyle, { minWidth: '220px', maxWidth: '380px' }]">
        <template v-if="activeItemForPicker?.available_print_areas?.length">
          <!-- Visual grid when any area has an icon -->
          <div v-if="activeItemForPicker.available_print_areas.some(a => a.icon)"
            class="grid gap-1.5"
            :style="`grid-template-columns: repeat(${Math.min(3, activeItemForPicker.available_print_areas.length)}, minmax(0, 1fr))`">
            <button v-for="area in activeItemForPicker.available_print_areas" :key="area.name" type="button"
              @click="!isPrintAreaFull(activeItemForPicker, area.name) && selectPrintArea(activeDraftForPicker, activeItemForPicker, area.name)"
              :disabled="isPrintAreaFull(activeItemForPicker, area.name)"
              class="flex flex-col items-center gap-1 p-1.5 rounded-lg border-2 transition w-20"
              :class="[
                activeDraftForPicker.print_area_name === area.name ? 'border-accent bg-accent/5' : 'border-transparent hover:border-gray-200 hover:bg-gray-50',
                isPrintAreaFull(activeItemForPicker, area.name) ? 'opacity-40 cursor-not-allowed' : '',
              ]">
              <div class="w-[60px] h-[60px] flex items-center justify-center shrink-0">
                <img v-if="area.icon" :src="area.icon" :alt="area.name"
                  class="max-w-full max-h-full object-contain" />
                <div v-else
                  class="w-full h-full rounded-lg bg-gray-100 flex items-center justify-center text-text-muted text-xs font-semibold text-center leading-tight px-1">
                  {{ area.name }}
                </div>
              </div>
              <span class="text-xs font-semibold text-text-primary text-center leading-tight">{{ area.name }}</span>
              <span v-if="isPrintAreaFull(activeItemForPicker, area.name)" class="text-[10px] text-text-muted leading-none">{{ t('orders.design.taken') }}</span>
            </button>
          </div>
          <!-- Text list fallback (no icons uploaded yet) -->
          <template v-else>
            <button v-for="area in activeItemForPicker.available_print_areas" :key="area.name" type="button"
              @click="!isPrintAreaFull(activeItemForPicker, area.name) && selectPrintArea(activeDraftForPicker, activeItemForPicker, area.name)"
              :disabled="isPrintAreaFull(activeItemForPicker, area.name)"
              class="w-full text-left px-2 py-1.5 text-sm font-semibold leading-tight transition rounded-lg"
              :class="[
                activeDraftForPicker.print_area_name === area.name ? 'bg-accent text-white' : 'text-text-primary hover:bg-sidebar-bg',
                isPrintAreaFull(activeItemForPicker, area.name) ? 'opacity-40 cursor-not-allowed' : '',
              ]">
              {{ area.name }}
              <span v-if="isPrintAreaFull(activeItemForPicker, area.name)" class="ml-1 text-xs text-text-muted font-normal">{{ t('orders.design.takenParenthetical') }}</span>
            </button>
          </template>
        </template>
        <input v-else v-model="activeDraftForPicker.print_area_name"
          :placeholder="t('orders.design.printAreaPlaceholder')"
          class="w-full text-sm font-semibold px-2 py-1.5 focus:outline-none focus:border-accent" />
      </div>

      <!-- Color / color-group popover -->
      <div v-else-if="draftPickerKind === 'color'"
        class="fixed z-50 w-56 bg-white rounded-lg shadow-2xl border border-card-border overflow-hidden"
        :style="draftPickerStyle">
        <!-- Group rows: All / Dark / Light -->
        <label v-for="grp in COLOR_GROUPS" :key="grp.value"
          class="flex items-center gap-1.5 px-2 py-1.5 text-sm font-semibold leading-tight transition"
          :class="isScopeBlocked(activeItemForPicker, activeDraftForPicker, grp.value) ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer hover:bg-sidebar-bg'">
          <input type="checkbox" class="accent-accent shrink-0"
            :checked="activeDraftForPicker.color_scope === grp.value"
            :disabled="isScopeBlocked(activeItemForPicker, activeDraftForPicker, grp.value)"
            @click="!isScopeBlocked(activeItemForPicker, activeDraftForPicker, grp.value) && selectColorGroup(activeDraftForPicker, grp.value)" />
          <span class="truncate">{{ grp.label }}</span>
        </label>

        <!-- Individual colors — expand/collapse with chevron -->
        <template v-if="activeItemForPicker?.pc_product_colors?.length">
          <button type="button" @mousedown.stop @click.stop="colorPickerExpanded = !colorPickerExpanded"
            class="w-full flex items-center justify-center py-1.5 border-t border-card-border text-text-muted hover:bg-sidebar-bg transition text-sm leading-none">
            {{ colorPickerExpanded ? '▴' : '▾' }}
          </button>
          <template v-if="colorPickerExpanded">
            <label v-for="c in sortedProductColors(activeItemForPicker)" :key="c.name"
              class="flex items-center gap-1.5 px-2 py-1.5 text-sm leading-tight transition"
              :class="isColorBlockedByOthers(activeItemForPicker, activeDraftForPicker, c.name, c.is_dark) ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer hover:bg-sidebar-bg'">
              <input type="checkbox" class="accent-accent shrink-0"
                :checked="isColorChecked(activeItemForPicker, activeDraftForPicker, c.name)"
                :disabled="isColorBlockedByOthers(activeItemForPicker, activeDraftForPicker, c.name, c.is_dark)"
                @click="!isColorBlockedByOthers(activeItemForPicker, activeDraftForPicker, c.name, c.is_dark) && toggleColorCheckbox(activeItemForPicker, activeDraftForPicker, c.name)" />
              <span class="truncate">{{ c.name }}</span>
            </label>
          </template>
        </template>

        <input v-else-if="activeDraftForPicker.color_scope === 'specific'"
          :value="activeDraftForPicker.specific_colors[0] || ''"
          @input="e => activeDraftForPicker.specific_colors = e.target.value ? [e.target.value] : []"
          :placeholder="t('orders.design.colorNamePlaceholder')"
          class="w-full text-sm border-t border-card-border px-2 py-1.5 focus:outline-none focus:border-accent" />
      </div>
    </div>
  </Teleport>

  <!-- ── Selection Menu (select-all-on-page / all-pages / deselect) ───────── -->
  <Teleport to="body">
    <div v-if="selectMenuOpen">
      <div class="fixed inset-0 z-40" @click="selectMenuOpen = false"></div>

      <div class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border overflow-hidden py-1"
        :style="selectMenuStyle">
        <button @click="selectedIds = new Set(orders.map(o => o.id)); selectMenuOpen = false"
          class="w-full flex items-center px-3 py-2 text-sm text-left hover:bg-sidebar-bg transition">
          {{ t('orders.selectMenu.selectAllOnPage', { count: orders.length }) }}
        </button>
        <button @click="selectAllAcrossPages(); selectMenuOpen = false"
          class="w-full flex items-center px-3 py-2 text-sm text-left hover:bg-sidebar-bg transition">
          {{ t('orders.selectMenu.selectAllPages', { count: totalCount }) }}
        </button>
        <button @click="deselectAll(); selectMenuOpen = false"
          class="w-full flex items-center px-3 py-2 text-sm text-left hover:bg-sidebar-bg transition">
          {{ t('orders.selectMenu.deselectAll') }}
        </button>
      </div>
    </div>
  </Teleport>

  <!-- ── More Actions Menu (bulk) ──────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="moreActionsOpen">
      <div class="fixed inset-0 z-40" @click="moreActionsOpen = false"></div>

      <div class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border overflow-hidden py-1"
        :style="moreActionsStyle">
        <button @click="bulkRemoveFromPlatform(); moreActionsOpen = false"
          :disabled="!selectedIds.size || bulkSending"
          class="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-red-600 hover:bg-red-50 transition disabled:opacity-40 disabled:cursor-not-allowed">
          {{ t('orders.moreActionsMenu.remove') }}
        </button>
        <button @click="openBulkSendConfirm(); moreActionsOpen = false"
          :disabled="!allSelectedReady || bulkSending"
          class="w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-sidebar-bg transition disabled:opacity-40 disabled:cursor-not-allowed">
          {{ t('orders.moreActionsMenu.sendToPrint') }}
        </button>
      </div>
    </div>
  </Teleport>

  <!-- ── Shipping Filter Menu ──────────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="shippingFilterMenuOpen">
      <div class="fixed inset-0 z-40" @click="shippingFilterMenuOpen = false"></div>

      <div class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border overflow-hidden py-1"
        :style="shippingFilterMenuStyle">
        <button v-for="opt in SHIPPING_FILTER_OPTIONS" :key="opt.key" @click="setShippingFilter(opt.key)"
          class="w-full flex items-center justify-between px-3 py-2 text-sm text-left hover:bg-sidebar-bg transition"
          :class="shippingFilter === opt.key ? 'font-semibold text-accent' : ''">
          {{ opt.label }}
          <span v-if="shippingFilter === opt.key">✓</span>
        </button>
      </div>
    </div>
  </Teleport>

  <!-- ── Sort Menu ─────────────────────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="sortMenuOpen">
      <div class="fixed inset-0 z-40" @click="sortMenuOpen = false"></div>

      <div class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border overflow-hidden py-1"
        :style="sortMenuStyle">
        <button v-for="opt in SORT_OPTIONS" :key="opt.key" @click="setSortBy(opt.key)"
          class="w-full flex items-center justify-between px-3 py-2 text-sm text-left hover:bg-sidebar-bg transition"
          :class="sortBy === opt.key ? 'font-semibold text-accent' : ''">
          {{ opt.label }}
          <span v-if="sortBy === opt.key">✓</span>
        </button>
      </div>
    </div>
  </Teleport>


  <!-- Design print-size popup -->
  <Teleport to="body">
    <div v-if="resizePopup">
      <div class="fixed inset-0 z-40" @click="closeResizePopup"></div>
      <div class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border p-3 space-y-2"
        :style="resizeStyle">
        <div class="text-sm font-semibold text-text-primary">{{ t('orders.resizePopup.title', { area: resizePopup.design.print_area_name }) }}</div>

        <div v-if="resizePopup.loading" class="text-xs text-text-muted py-2">{{ t('orders.matchModal.loading') }}</div>
        <div v-else-if="resizePopup.error" class="text-xs text-red-600 py-1">{{ resizeError }}</div>
        <template v-else>
          <div class="text-xs text-text-muted">{{ t('orders.resizePopup.catalogSize', { size: resizePopup.catalog_size_in }) }}</div>

          <!-- Catalog-defined sizes for this print area (e.g. DTF's per-area Back/
               Pocket/Sleeve options) — picking one just fills the number input below,
               which stays the single source of truth saveResize() reads from. -->
          <select v-if="resizePopup.available_sizes?.length" :value="resizeDraft"
            @change="e => resizeDraft = Number(e.target.value)"
            class="w-full rounded-lg border border-card-border px-2 py-1 text-xs">
            <option v-for="opt in resizePopup.available_sizes" :key="opt.label" :value="opt.size_in">{{ opt.label }}</option>
            <option v-if="!resizePopup.available_sizes.some(o => o.size_in === resizeDraft)" :value="resizeDraft">
              {{ t('orders.resizePopup.customSize') }}
            </option>
          </select>

          <div class="flex items-center justify-center gap-2">
            <button type="button" @click="stepResize(-1)" :disabled="resizeDraft <= resizePopup.min_size_in"
              class="w-7 h-7 rounded-full border border-card-border text-text-secondary font-bold hover:bg-sidebar-bg disabled:opacity-40 transition">−</button>
            <input type="number" step="0.25" v-model.number="resizeDraft" @blur="clampResizeDraft"
              style="appearance: textfield; -moz-appearance: textfield"
              class="w-16 text-center rounded-lg border border-card-border px-1 py-1 text-sm [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
            <span class="text-xs text-text-muted">"</span>
            <button type="button" @click="stepResize(1)" :disabled="resizeDraft >= resizePopup.max_size_in"
              class="w-7 h-7 rounded-full border border-card-border text-text-secondary font-bold hover:bg-sidebar-bg disabled:opacity-40 transition">+</button>
          </div>
          <div class="text-[11px] text-text-muted text-center">
            {{ t('orders.resizePopup.range', { min: resizePopup.min_size_in, max: resizePopup.max_size_in }) }}
          </div>

          <label class="flex items-start gap-1.5 text-xs text-text-secondary pt-1 cursor-pointer">
            <input type="checkbox" v-model="resizeAlwaysApply" @change="onToggleResizeAlwaysApply"
              class="mt-0.5 accent-accent" />
            <span>{{ t('orders.resizePopup.alwaysApply') }}</span>
          </label>

          <div v-if="resizeError" class="text-xs text-red-600">{{ resizeError }}</div>

          <div class="flex gap-2 pt-1">
            <button @click="closeResizePopup" class="btn-secondary flex-1 text-xs py-1.5">{{ t('common.cancel') }}</button>
            <button @click="saveResize" :disabled="resizeSaving"
              class="btn-primary flex-1 text-xs py-1.5 disabled:opacity-50">
              {{ resizeSaving ? t('common.saving') : t('common.save') }}
            </button>
          </div>
        </template>
      </div>
    </div>
  </Teleport>

  <!-- Image lightbox -->
  <Teleport to="body">
    <div v-if="zoomedImage"
      @click="zoomedImage = ''"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 cursor-zoom-out">
      <img :src="zoomedImage" :class="zoomedImageKind === 'design' ? 'max-w-5xl max-h-[90vh]' : 'max-w-full max-h-full'"
        class="rounded-xl shadow-2xl object-contain" />
    </div>
  </Teleport>

  <ReshipRequestModal :order="reshipModalOrder" @close="reshipModalOrder = null" @created="loadOrders()" />

  <!-- Canva auto-generate -->
  <Teleport to="body">
    <div v-if="canvaModal" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="font-semibold text-lg">{{ t('orders.canva.modalTitle') }}</h3>
          <button @click="closeCanvaModal" class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
        </div>

        <!-- Loading -->
        <div v-if="canvaStep === 'loading'" class="py-8 text-center text-sm text-text-secondary">
          {{ t('orders.canva.generating') }}
        </div>

        <!-- Ambiguous personalization — manual review -->
        <template v-else-if="canvaStep === 'review'">
          <p class="text-sm text-text-secondary">{{ t('orders.canva.reviewHint') }}</p>
          <textarea v-model="canvaReviewText" rows="6"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono"></textarea>
          <div class="flex gap-3">
            <button @click="closeCanvaModal" class="btn-secondary flex-1 text-sm">{{ t('common.cancel') }}</button>
            <button @click="submitCanvaReview" :disabled="canvaBusy" class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ canvaBusy ? t('orders.canva.generating') : t('orders.canva.generateButton') }}
            </button>
          </div>
        </template>

        <!-- Preview -->
        <template v-else-if="canvaStep === 'preview'">
          <div class="rounded-lg border border-card-border p-2 flex justify-center" :style="CHECKER_BG">
            <img :src="`data:image/png;base64,${canvaPreviewPng}`" class="max-h-[50vh] max-w-full w-auto object-contain" />
          </div>
          <p class="text-xs text-text-muted">{{ canvaParsed?.names?.join(', ') }} — {{ canvaParsed?.ink_color }}</p>
          <div class="flex gap-3">
            <a :href="canvaEditUrl" target="_blank" rel="noopener" class="btn-secondary flex-1 text-sm text-center">
              {{ t('orders.canva.editInCanvaButton') }}
            </a>
            <button @click="confirmUseCanvaDesign" :disabled="canvaBusy" class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ canvaBusy ? t('common.saving') : t('orders.canva.useButton') }}
            </button>
          </div>
        </template>

        <!-- Error -->
        <template v-else-if="canvaStep === 'error'">
          <div class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ canvaErrorMsg }}</div>
          <button @click="closeCanvaModal" class="btn-secondary w-full text-sm">{{ t('common.cancel') }}</button>
        </template>
      </div>
    </div>
  </Teleport>

  <!-- Custom design generator (native) -->
  <Teleport to="body">
    <div v-if="cdModal" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="font-semibold text-lg">{{ t('orders.customDesign.modalTitle') }}</h3>
          <button @click="closeCdModal" class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
        </div>

        <!-- Loading -->
        <div v-if="cdStep === 'loading'" class="py-8 text-center text-sm text-text-secondary">
          {{ t('orders.customDesign.generating') }}
        </div>

        <!-- Ambiguous personalization — manual review -->
        <template v-else-if="cdStep === 'review'">
          <p class="text-sm text-text-secondary">{{ t('orders.customDesign.reviewHint') }}</p>
          <textarea v-model="cdReviewText" rows="6"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono"></textarea>
          <div class="flex gap-3">
            <button @click="closeCdModal" class="btn-secondary flex-1 text-sm">{{ t('common.cancel') }}</button>
            <button @click="submitCdReview" :disabled="cdBusy" class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ cdBusy ? t('orders.customDesign.generating') : t('orders.customDesign.generateButton') }}
            </button>
          </div>
        </template>

        <!-- Preview -->
        <template v-else-if="cdStep === 'preview'">
          <div class="rounded-lg border border-card-border p-2 relative flex justify-center" :style="CHECKER_BG">
            <img :src="`data:image/png;base64,${cdPreviewPng}`" class="max-h-[50vh] max-w-full w-auto object-contain" :class="cdBusy ? 'opacity-50' : ''" />
          </div>
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs text-text-muted">{{ cdParsed?.names?.join(', ') }} — {{ cdParsed?.ink_color }}</p>
            <button @click="editCdText" :disabled="cdBusy" class="text-xs text-accent hover:underline disabled:opacity-50 whitespace-nowrap">
              {{ t('orders.customDesign.editTextButton') }}
            </button>
          </div>

          <div class="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2">
            <span class="text-xs text-text-secondary">{{ t('orders.customDesign.lineSpacingLabel') }}</span>
            <div class="flex items-center gap-2">
              <button @click="adjustCdSpacing(-CD_SPACING_STEP)" :disabled="cdBusy"
                class="w-7 h-7 rounded-lg border border-card-border text-sm font-semibold disabled:opacity-50">−</button>
              <input type="number" step="0.01" min="-1" max="1" v-model.number="cdLineSpacing" :disabled="cdBusy"
                @change="submitCdSpacingInput" @keyup.enter="submitCdSpacingInput"
                class="w-14 text-xs font-mono text-center rounded-lg border border-card-border px-1 py-1 disabled:opacity-50" />
              <button @click="adjustCdSpacing(CD_SPACING_STEP)" :disabled="cdBusy"
                class="w-7 h-7 rounded-lg border border-card-border text-sm font-semibold disabled:opacity-50">+</button>
            </div>
            <button @click="saveCdSpacingAsDefault" :disabled="cdBusy || cdSpacingSaved" class="text-xs text-accent hover:underline disabled:opacity-50 whitespace-nowrap">
              {{ cdSpacingSaved ? t('orders.customDesign.spacingSaved') : t('orders.customDesign.saveSpacingAsDefault') }}
            </button>
          </div>

          <div class="flex gap-3">
            <button @click="closeCdModal" class="btn-secondary flex-1 text-sm">{{ t('common.cancel') }}</button>
            <button @click="confirmUseCdDesign" :disabled="cdBusy" class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ cdBusy ? t('orders.customDesign.generating') : t('orders.customDesign.useButton') }}
            </button>
          </div>
        </template>

        <!-- Error -->
        <template v-else-if="cdStep === 'error'">
          <div class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ cdErrorMsg }}</div>
          <button @click="closeCdModal" class="btn-secondary w-full text-sm">{{ t('common.cancel') }}</button>
        </template>
      </div>
    </div>
  </Teleport>
</template>
