<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ordersApi, shippingApi, subUsersApi, productionApi } from '@/api/endpoints'
import { confirmDialog } from '@/composables/useConfirm'
import { showToast } from '@/composables/useToast'
import { carrierMeta } from '@/utils/carriers'
import iconBuyerNote from '@/assets/icons/buyer-note.png'
import iconInternalNote from '@/assets/icons/internal-note.png'
import iconShipmentPreTransit from '@/assets/icons/shipment-pre-transit.png'
import iconShipmentInTransit from '@/assets/icons/shipment-in-transit.png'
import iconShipmentDelivered from '@/assets/icons/shipment-delivered.png'
import MultiSelectFilter from '@/components/ui/MultiSelectFilter.vue'
import OdometerNumber from '@/components/ui/OdometerNumber.vue'

const { t } = useI18n()
const route  = useRoute()
const router = useRouter()
const MAIN_TABS = ['new_orders', 'ready_for_print', 'in_progress', 'in_production', 'completed']

// ── Constants ─────────────────────────────────────────────────────────────────

const STATUS_CLS = {
  new:           'bg-gray-100 text-gray-700',
  matching:      'bg-amber-100 text-amber-800',
  ready:         'bg-blue-100 text-blue-800',
  sent_to_print: 'bg-purple-100 text-purple-800',
  in_progress:   'bg-purple-100 text-purple-800',
  in_production: 'bg-indigo-100 text-indigo-800',
  shipped:       'bg-emerald-100 text-emerald-800',
  delivered:     'bg-emerald-100 text-emerald-800',
  cancelled:     'bg-red-100 text-red-700',
  refunded:      'bg-orange-100 text-orange-700',
}

const STATUS_LABEL = computed(() => ({
  new: t('printCenterOrders.statusNew'), matching: t('printCenterOrders.statusMatching'), ready: t('printCenterOrders.statusReady'),
  sent_to_print: t('printCenterOrders.statusSentToPrint'), in_progress: t('printCenterOrders.statusInProgress'), in_production: t('printCenterOrders.statusInProduction'),
  shipped: t('printCenterOrders.statusShipped'), delivered: t('printCenterOrders.statusDelivered'),
  cancelled: t('printCenterOrders.statusCancelled'), refunded: t('printCenterOrders.statusRefunded'),
}))

const ACTIVE_STATUSES = ['new', 'matching', 'ready', 'sent_to_print', 'in_progress', 'in_production']

// New Orders tab only — a tagged order was deliberately held back from print
// by the sub-user/team member (see OrderTag); surfacing it here gives the PC
// the same "why isn't this one coming through" visibility the sub-user has.
const TAG_FILTERS = computed(() => [
  { key: '',       label: t('printCenterOrders.tagFilterAll') },
  { key: 'true',   label: t('printCenterOrders.tagFilterTagged') },
])

// Live-ticking clock for the order-age display — re-evaluated every minute
// so the header updates without a page reload.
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
  if (days >= 1)  return days === 1 ? t('printCenterOrders.daySingular', { count: days }) : t('printCenterOrders.dayPlural', { count: days })
  if (hours >= 1) return hours === 1 ? t('printCenterOrders.hourSingular', { count: hours }) : t('printCenterOrders.hourPlural', { count: hours })
  return mins === 1 ? t('printCenterOrders.minuteSingular', { count: mins }) : t('printCenterOrders.minutePlural', { count: mins })
}

function timeSinceOrderClass(order) {
  if (!order.ordered_at) return ''
  const diffMs = nowTick.value - new Date(order.ordered_at).getTime()
  const days = Math.floor(diffMs / 3600000 / 24)
  if (days >= 2) return 'text-red-600'
  if (days >= 1) return 'text-amber-600'
  return 'text-emerald-600'
}

const CHECKER_BG = {
  backgroundColor: '#049900',
}

// ── State ─────────────────────────────────────────────────────────────────────

// 'all' is a virtual tab, not one of the clickable MAIN_TABS — it's only
// reached via the sidebar's global order search (see Sidebar.vue), and
// means "every status, ignore the usual tab filter" (see get_queryset()).
const mainTab       = ref(route.query.tab === 'all' ? 'all' : (MAIN_TABS.includes(route.query.tab) ? route.query.tab : 'new_orders'))
const storeFilter   = ref([])  // array of store ids — multi-select
const subUserFilter = ref([])  // array of sub_user ids — multi-select
const categoryFilter = ref([]) // array of category ids — multi-select
const productFilter  = ref([]) // array of pc_product ids — multi-select
const tagFilter      = ref('') // '' | 'true' — New Orders tab only, see TAG_FILTERS
const searchQ       = ref(mainTab.value === 'all' ? (route.query.search || '') : '')
const page          = ref(1)
const PAGE_SIZE_KEY = 'pc_orders_page_size'
const PAGE_SIZE_OPTIONS = [25, 50, 100]
const pageSize      = ref(Number(localStorage.getItem(PAGE_SIZE_KEY)) || 100)
if (!PAGE_SIZE_OPTIONS.includes(pageSize.value)) pageSize.value = 100

const orders     = ref([])
const totalCount = ref(0)
const totalItemCount = ref(0)

// Same split as the sub-user Orders page: the count always leads the
// translated string, so the trailing word can be pulled off without a
// separate i18n key, letting the leading number roll as an odometer.
const ordersCountSuffix = computed(() => t('printCenterOrders.ordersCount', { count: totalCount.value }).replace(/^[\d.,\-]+\s*/, ''))
const itemsCountSuffix  = computed(() => t('printCenterOrders.itemsCountLabel', { count: totalItemCount.value }).replace(/^[\d.,\-]+\s*/, ''))
const loading    = ref(true)
const loadError  = ref('')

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
  copyWithToast(order.external_order_number || order.shipstation_order_number || '', t('printCenterOrders.orderNumberCopied'), event)
}
function copyBuyerName(order, event) {
  copyWithToast(order.ship_to_name || order.customer_name || '', t('printCenterOrders.buyerNameCopied'), event)
}
function copyTrackingNumber(trackingNumber, event) {
  copyWithToast(trackingNumber || '', t('printCenterOrders.trackingNumberCopied'), event)
}

// ── Buyer note / Internal note editing — same action as the seller's Orders
// page (update_notes now allows either the owning sub-user or the print center).
const editingBuyerNoteId = ref(null)
const buyerNoteDraft     = ref('')
const buyerNoteSaving    = ref(false)

function startBuyerNoteEdit(order) {
  editingBuyerNoteId.value = order.id
  buyerNoteDraft.value     = order.buyer_note || ''
}

async function saveBuyerNote(order) {
  buyerNoteSaving.value = true
  try {
    const { data } = await ordersApi.updateNotes(order.id, { buyer_note: buyerNoteDraft.value })
    order.buyer_note = data.buyer_note
    if (data.shipstation_sync_error) loadError.value = t('printCenterOrders.savedButSyncFailed', { error: data.shipstation_sync_error })
    editingBuyerNoteId.value = null
  } catch {
    loadError.value = t('printCenterOrders.failedToSaveBuyerNote')
  } finally {
    buyerNoteSaving.value = false
  }
}

const editingInternalNoteId = ref(null)
const internalNoteDraft     = ref('')
const internalNoteSaving    = ref(false)

function startInternalNoteEdit(order) {
  editingInternalNoteId.value = order.id
  internalNoteDraft.value     = order.internal_note || ''
}

async function saveInternalNote(order) {
  internalNoteSaving.value = true
  try {
    const { data } = await ordersApi.updateNotes(order.id, { internal_note: internalNoteDraft.value })
    order.internal_note = data.internal_note
    if (data.shipstation_sync_error) loadError.value = t('printCenterOrders.savedButSyncFailed', { error: data.shipstation_sync_error })
    editingInternalNoteId.value = null
  } catch {
    loadError.value = t('printCenterOrders.failedToSaveInternalNote')
  } finally {
    internalNoteSaving.value = false
  }
}

const stores   = ref([])
const subUsers = ref([])
const storeOptions   = computed(() => stores.value.map(s => ({ value: s.id, label: `${s.name} (${s.open_order_count ?? 0})` })))
const subUserOptions = computed(() => subUsers.value.map(su => ({ value: su.id, label: su.full_name || su.email })))

const tabCounts = ref({ new_orders: 0, ready_for_print: 0, in_progress: 0, in_production: 0, completed: 0 })

const zoomedImage = ref('')
const zoomedImageKind = ref('item') // 'item' (product photo) | 'design' (print artwork)

// ── Order cost breakdown popover ───────────────────────────────────────────────
const costBreakdownOrderId = ref(null)

function toggleCostBreakdown(order) {
  costBreakdownOrderId.value = costBreakdownOrderId.value === order.id ? null : order.id
}

// ── Weight/dims verification popover — temporary debugging aid, checking that
// the auto-calculated weight/dims actually came from the catalog correctly ──
const weightInfoOrderId = ref(null)

function toggleWeightInfo(order) {
  weightInfoOrderId.value = weightInfoOrderId.value === order.id ? null : order.id
}

function orderCostTotal(order) {
  return Number(order.item_cost || 0) + Number(order.shipping_cost || 0) + Number(order.extra_print_area_fee || 0)
}

async function loadFilters() {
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
  try {
    const { data } = await subUsersApi.list()
    subUsers.value = data.results ?? data
  } catch { subUsers.value = [] }
}

// Multi-select filters post a comma-joined list of ids — the backend's
// OrderFilterSet accepts that same format for store/sub_user/category_id/product_id.
function csv(arr) { return arr.length ? arr.join(',') : '' }

async function loadOrders() {
  loading.value   = true
  loadError.value = ''
  try {
    const params = { tab: mainTab.value, page: page.value, page_size: pageSize.value, ...tabCountParams() }
    if (mainTab.value === 'new_orders' && tagFilter.value) params.tagged = tagFilter.value
    const { data } = await ordersApi.list(params)
    orders.value     = data.results ?? data
    totalCount.value = data.count      ?? orders.value.length
    totalItemCount.value = data.total_items ?? 0
  } catch (e) {
    const msg = e?.response?.data?.detail ?? e?.response?.statusText ?? e?.message ?? t('printCenterOrders.unknownError')
    loadError.value = t('printCenterOrders.failedToLoadOrders', { msg })
  } finally {
    loading.value = false
  }
}

const SHIPPING_CATEGORIES = computed(() => [
  { value: 'standard', label: t('printCenterOrders.standardLabel') },
  { value: 'priority', label: t('printCenterOrders.priorityLabel') },
  { value: 'express',  label: t('printCenterOrders.expressLabel') },
])
const categoryChangingId = ref(null)

// Rush/downgrade the shipping speed for an order — internal only, never changes
// what the marketplace was told the customer ordered. The backend re-picks a
// rate for the new category in the background; this view just reloads once
// that's had a moment to land, since it has no rate picker of its own.
async function changeShippingCategory(order, category) {
  categoryChangingId.value = order.id
  // Mutate the passed-in order object directly (whichever reference called
  // this — the card's own, or a modal's separate ref to the same order) so
  // both stay correct even if a later full loadOrders() swaps the list for
  // new object instances.
  Object.assign(order, { shipping_category: category, selected_service_name: '', shipping_cost: null, label_provider: null })
  try {
    await ordersApi.setShippingCategory(order.id, category)
    await pollForRate(order)
  } catch (e) {
    loadError.value = e?.response?.data?.detail ?? t('printCenterOrders.failedToChangeShippingCategory')
    try {
      const { data } = await ordersApi.detail(order.id)
      Object.assign(order, data)
      const oi = orders.value.findIndex(o => o.id === order.id)
      if (oi !== -1 && orders.value[oi] !== order) Object.assign(orders.value[oi], data)
    } catch { /* keep the optimistic state rather than nothing */ }
  } finally {
    categoryChangingId.value = null
  }
}

// ── Batch creation from the Ready for Print queue ──────────────────────────────

const SHEET_LENGTH_OPTIONS = [50, 100, 150, 200, 220, 250, 270, 300, 320, 350, 370, 400]
// Mirrors apps.production.models.LAYOUT_MODE_CHOICES exactly.
const LAYOUT_MODE_OPTIONS = computed(() => [
  { value: 'random', label: t('printCenterOrders.layoutModeRandom') },
  { value: 'product_aware', label: t('printCenterOrders.layoutModeProductAware') },
])

const selectedOrders  = ref([])
const batchNameModal  = ref(false)
const batchName       = ref('')
const batchSheetLength = ref(200)
const batchLayoutMode  = ref('random')
const batchSettingsOpen   = ref(false)
const savingBatchDefaults = ref(false)
const batchCreating   = ref(false)
const batchCreateError = ref('')

async function loadBatchDefaults() {
  try {
    const { data } = await productionApi.getBatchDefaults()
    batchSheetLength.value = data.default_gang_sheet_length_inches
    batchLayoutMode.value  = data.default_layout_mode || 'random'
  } catch { /* keep the built-in fallbacks (200, random) */ }
}

async function saveBatchDefaults() {
  savingBatchDefaults.value = true
  try {
    await productionApi.saveBatchDefaults({
      default_gang_sheet_length_inches: batchSheetLength.value,
      default_layout_mode: batchLayoutMode.value,
    })
    batchSettingsOpen.value = false
  } catch {
    batchCreateError.value = t('printCenterOrders.failedToSaveDefault')
  } finally {
    savingBatchDefaults.value = false
  }
}

function toggleOrderSelected(id) {
  const i = selectedOrders.value.indexOf(id)
  if (i === -1) selectedOrders.value.push(id)
  else selectedOrders.value.splice(i, 1)
}

function selectAllOrders() {
  selectedOrders.value = selectedOrders.value.length === orders.value.length
    ? []
    : orders.value.map(o => o.id)
}

function openBatchNameModal() {
  if (!selectedOrders.value.length) return
  batchName.value       = ''
  batchCreateError.value = ''
  batchSettingsOpen.value = false
  batchNameModal.value  = true
  loadBatchDefaults()
}

async function createBatchAndProcess() {
  batchCreating.value   = true
  batchCreateError.value = ''
  try {
    const { data } = await productionApi.createBatch({
      order_ids:           selectedOrders.value,
      name:                batchName.value,
      sheet_length_inches: batchSheetLength.value,
      layout_mode:         batchLayoutMode.value,
      gang_sheet_dpi:      300,
      margin_inches:       '0.20',
      skip_invalid:        true,   // never block the whole run — problem orders stay queued for later
    })
    const left = data.left_out?.length ?? 0
    loadError.value = ''
    batchNameModal.value = false
    selectedOrders.value = []
    await Promise.all([loadOrders(), loadTabCounts(), loadReadyForPrintSummary()])
    const batchLabel = data.name || `#${data.id}`
    showToast(
      left
        ? t('printCenterOrders.batchCreatedWithLeftOutToast', { name: batchLabel, left })
        : t('printCenterOrders.batchCreatedToast', { name: batchLabel }),
      { duration: 5000 },
    )
  } catch (e) {
    const d = e?.response?.data
    batchCreateError.value = d?.detail ?? t('printCenterOrders.failedToCreateBatch')
  } finally {
    batchCreating.value = false
  }
}

// ── Per-order actions menu (⋮) ─────────────────────────────────────────────
const actionsMenuOrder = ref(null)
const actionsMenuStyle = ref({})

function toggleActionsMenu(order, event) {
  if (actionsMenuOrder.value?.id === order.id) { actionsMenuOrder.value = null; return }
  const rect = event.currentTarget.getBoundingClientRect()
  actionsMenuStyle.value = {
    top:   dropdownTop(rect, 100),
    right: `${document.documentElement.clientWidth - rect.right}px`,
    width: '180px',
  }
  actionsMenuOrder.value = order
}

// ── Void a purchased label (in_production/shipped only) ───────────────────
// The popup is deliberately NOT a fire-and-forget confirmDialog: it stays
// open through the API call and shows the real result, so a rejected void
// (label already scanned, outside the window, etc.) can never be mistaken
// for a success just because the PC closed the popup too early.
const voidModalOrder   = ref(null)
const voidModalState   = ref('confirm') // confirm | loading | success | error
const voidModalMessage = ref('')

function openVoidModal(order) {
  voidModalOrder.value   = order
  voidModalState.value   = 'confirm'
  voidModalMessage.value = ''
}
function closeVoidModal() { voidModalOrder.value = null }

async function confirmVoid() {
  voidModalState.value = 'loading'
  const refundAmount = Number(voidModalOrder.value.shipping_cost || 0) // captured before the call clears it
  try {
    const { data } = await ordersApi.voidLabel(voidModalOrder.value.id)
    const oi = orders.value.findIndex(o => o.id === voidModalOrder.value.id)
    if (oi !== -1) Object.assign(orders.value[oi], data)
    Object.assign(voidModalOrder.value, data)
    voidModalState.value   = 'success'
    voidModalMessage.value = t('printCenterOrders.labelVoidedMessage', { amount: refundAmount.toFixed(2) })
    refreshSummaries()
  } catch (e) {
    voidModalState.value   = 'error'
    voidModalMessage.value = e?.response?.data?.detail || t('printCenterOrders.failedToVoidLabel')
  }
}

// After a void succeeds, the popup hands off to one of two follow-up modals
// instead of just closing — "decide later" is still one click away (closeVoidModal).
function proceedToCancelFromVoid() {
  const order = voidModalOrder.value
  closeVoidModal()
  openCancelModal(order)
}

// ── Manual shipment resolution (stuck-shipment detection) ─────────────────
// Pure notes — never touch billing (see Order.ShipmentResolution). A real
// panel void (above) already tags 'voided' automatically; these cover a
// claim filed outside the system, or a label voided outside the panel.
const resolutionLoadingId = ref(null)

function applyOrderPatch(id, data) {
  const oi = orders.value.findIndex(o => o.id === id)
  if (oi !== -1) Object.assign(orders.value[oi], data)
}

async function markShipmentResolution(order, kind) {
  if (!(await confirmDialog({
    title: kind === 'claimed' ? t('printCenterOrders.markClaimedConfirmTitle') : t('printCenterOrders.markVoidedConfirmTitle'),
    message: kind === 'claimed' ? t('printCenterOrders.markClaimedConfirmMessage') : t('printCenterOrders.markVoidedConfirmMessage'),
  }))) return
  resolutionLoadingId.value = order.id
  try {
    const { data } = kind === 'claimed' ? await ordersApi.markClaimed(order.id) : await ordersApi.markVoided(order.id)
    applyOrderPatch(order.id, data)
    showToast(kind === 'claimed' ? t('printCenterOrders.markedClaimedToast') : t('printCenterOrders.markedVoidedToast'))
  } catch (e) {
    showToast(e?.response?.data?.detail || t('printCenterOrders.failedToMarkResolution'), { type: 'error' })
  } finally {
    resolutionLoadingId.value = null
  }
}

async function undoShipmentResolution(order) {
  resolutionLoadingId.value = order.id
  try {
    const { data } = await ordersApi.clearShipmentResolution(order.id)
    applyOrderPatch(order.id, data)
    showToast(t('printCenterOrders.resolutionClearedToast'))
  } catch (e) {
    showToast(e?.response?.data?.detail || t('printCenterOrders.failedToMarkResolution'), { type: 'error' })
  } finally {
    resolutionLoadingId.value = null
  }
}

const SHIPMENT_STATUS_BADGE_CLASS = {
  pre_transit: 'text-orange-600',
  in_transit:  'text-blue-600',
  delivered:   'text-emerald-600',
  exception:   'text-red-600',
  unknown:     'text-text-muted',
}

const SHIPMENT_STATUS_ICON = {
  pre_transit: iconShipmentPreTransit,
  in_transit:  iconShipmentInTransit,
  delivered:   iconShipmentDelivered,
}

function shipmentStatusLabel(status) {
  return SHIPMENT_STATUS_OPTIONS.value.find(o => o.value === status)?.label
    ?? t('printCenterOrders.shipmentStatusUnknown')
}
function proceedToBuyLabelFromVoid() {
  const order = voidModalOrder.value
  closeVoidModal()
  openBuyLabelModal(order)
}

// ── Cancel modal — itemized refund breakdown, shown before actually cancelling ──
const cancelModalOrder   = ref(null)
const cancelModalState   = ref('confirm') // confirm | loading | success | error
const cancelModalMessage = ref('')

function openCancelModal(order) {
  cancelModalOrder.value   = order
  cancelModalState.value   = 'confirm'
  cancelModalMessage.value = ''
}
function closeCancelModal() { cancelModalOrder.value = null }

async function confirmCancel() {
  cancelModalState.value = 'loading'
  try {
    await ordersApi.cancel(cancelModalOrder.value.id)
    cancelModalState.value   = 'success'
    cancelModalMessage.value = t('printCenterOrders.orderCancelledMessage')
    await Promise.all([loadOrders(), refreshSummaries()])
  } catch (e) {
    cancelModalState.value   = 'error'
    cancelModalMessage.value = e?.response?.data?.detail || t('printCenterOrders.failedToCancelOrder')
  }
}

// ── Buy Label modal — address/weight/category editing + the final purchase ──
const addressForm  = ref({})
const addressSaving = ref(false)
const addressError  = ref({})

function startAddressEdit(order) {
  addressForm.value = {
    ship_to_name: order.ship_to_name || '', ship_to_company: order.ship_to_company || '',
    ship_to_address1: order.ship_to_address1 || '', ship_to_address2: order.ship_to_address2 || '',
    ship_to_city: order.ship_to_city || '', ship_to_state: order.ship_to_state || '',
    ship_to_postal_code: order.ship_to_postal_code || '', ship_to_country: order.ship_to_country || 'US',
    ship_to_phone: order.ship_to_phone || '',
  }
}

async function saveAddressEdit(order) {
  addressSaving.value = true
  addressError.value = { ...addressError.value, [order.id]: '' }
  try {
    const { data } = await ordersApi.pcUpdateAddress(order.id, { ...addressForm.value, skip_reselect: true })
    Object.assign(order, data)
  } catch (e) {
    addressError.value = { ...addressError.value, [order.id]: e?.response?.data?.detail || t('printCenterOrders.failedToUpdateAddress') }
  } finally {
    addressSaving.value = false
  }
}

// Deterministic (no AI) parser for a pasted "name + address block" — same
// convenience as ShipStation/USPS's own "paste to autofill" address field.
// Handles the common copy-paste shapes:
//   Name                      Name                       Name
//   Street                    Company                    Street 1
//   City, ST ZIP              Street                     Street 2
//                             City, ST ZIP                City, ST ZIP
//                                                          Phone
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

  const cityStateZipRe = /^(.+?),?\s+([A-Za-z]{2})\.?\s+(\d{5}(?:-\d{4})?)$/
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

const pasteAddressText = ref('')
function onAddressPaste(e) {
  const text = (e.clipboardData || window.clipboardData)?.getData('text') || ''
  if (!text.trim()) return
  // Don't preventDefault — the pasted text stays visible in the box (it may
  // need a manual touch-up if the parse below isn't perfect), it just also
  // fills the real fields.
  const parsed = parsePastedAddress(text)
  if (parsed) {
    addressForm.value = {
      ...addressForm.value,
      ship_to_name:        parsed.name        || addressForm.value.ship_to_name,
      ship_to_company:     parsed.company      || addressForm.value.ship_to_company,
      ship_to_address1:    parsed.address1     || addressForm.value.ship_to_address1,
      ship_to_address2:    parsed.address2     || addressForm.value.ship_to_address2,
      ship_to_city:        parsed.city         || addressForm.value.ship_to_city,
      ship_to_state:       parsed.state        || addressForm.value.ship_to_state,
      ship_to_postal_code: parsed.postal_code  || addressForm.value.ship_to_postal_code,
      ship_to_phone:       parsed.phone        || addressForm.value.ship_to_phone,
    }
  }
}

const weightForm   = ref({ weight_oz: '', length: '', width: '', height: '', note: '' })
const weightSaving = ref(false)
const weightError  = ref({})

function startWeightEdit(order) {
  // An explicit override wins if one's already set; otherwise prefill with
  // the order's actual current (auto-calculated) weight/dims, not blank
  // fields, so the PC sees what it really is before changing anything.
  const o = order.shipping_override || {}
  const auto = order.shipping_dims_auto || {}
  weightForm.value = {
    weight_oz: o.weight_oz ?? auto.weight_oz ?? '',
    length:    o.length    ?? auto.length    ?? '',
    width:     o.width     ?? auto.width     ?? '',
    height:    o.height    ?? auto.height    ?? '',
    note: o.note ?? '',
  }
}

async function saveWeightEdit(order) {
  weightSaving.value = true
  weightError.value = { ...weightError.value, [order.id]: '' }
  try {
    const f = weightForm.value
    const payload = {
      weight_oz: f.weight_oz === '' ? null : Number(f.weight_oz),
      length:    f.length === ''    ? null : Number(f.length),
      width:     f.width === ''     ? null : Number(f.width),
      height:    f.height === ''    ? null : Number(f.height),
      note: f.note || '',
      skip_reselect: true,
    }
    const { data } = await ordersApi.setShippingOverride(order.id, payload)
    Object.assign(order, data)
  } catch (e) {
    weightError.value = { ...weightError.value, [order.id]: e?.response?.data?.detail || t('printCenterOrders.failedToUpdateWeightDims') }
  } finally {
    weightSaving.value = false
  }
}

const rateRefreshing = ref({})

// A real rate-shop against the carrier can take several seconds (it tries
// multiple carriers/services), and it runs in a background thread server-side
// — so instead of a single fixed-delay refetch (which can lose the race and
// show nothing), poll a few times and stop as soon as a carrier lands.
async function pollForRate(order, { attempts = 8, intervalMs = 1200 } = {}) {
  for (let i = 0; i < attempts; i++) {
    await new Promise(resolve => setTimeout(resolve, intervalMs))
    try {
      const { data } = await ordersApi.detail(order.id)
      Object.assign(order, data)
      const oi = orders.value.findIndex(o => o.id === order.id)
      if (oi !== -1 && orders.value[oi] !== order) Object.assign(orders.value[oi], data)
      if (data.selected_carrier_code || data.shipping_cost !== null) return
    } catch { /* keep whatever we already have, try again */ }
  }
}

const buyLabelModalOrder   = ref(null)
const buyLabelLoadingId    = ref(null)
const buyLabelError        = ref({})
const buyLabelCategoryForm = ref('')

function openBuyLabelModal(order) {
  startAddressEdit(order)
  startWeightEdit(order)
  buyLabelCategoryForm.value = order.shipping_category || 'standard'
  buyLabelModalOrder.value = order
}
function closeBuyLabelModal() { buyLabelModalOrder.value = null }

// The rate query only fires once every field it depends on is actually
// filled in — editing a field no longer auto-fires a live rate-shop (that's
// what caused several queries to race each other); the user decides what to
// change, then explicitly asks for a rate.
function canGetRate(order) {
  const a = addressForm.value
  if (!a.ship_to_name || !a.ship_to_address1 || !a.ship_to_city || !a.ship_to_state || !a.ship_to_postal_code) return false
  if (!weightForm.value.weight_oz || Number(weightForm.value.weight_oz) <= 0) return false
  return true
}

// The fetched rate only counts for whatever category it was fetched under —
// switching the category tab stages a pick but does not carry the old quote
// over, so buying is blocked until a fresh Get Rate lands for that tab.
function canBuyLabel(order) {
  if (buyLabelLoadingId.value === order.id || rateRefreshing.value[order.id]) return false
  if (!order.shipping_cost) return false
  return buyLabelCategoryForm.value === order.shipping_category
}

async function fetchRate(order) {
  await saveAddressEdit(order)
  await saveWeightEdit(order)
  if (addressError.value[order.id] || weightError.value[order.id]) return

  buyLabelError.value = { ...buyLabelError.value, [order.id]: '' }

  if (buyLabelCategoryForm.value && buyLabelCategoryForm.value !== order.shipping_category) {
    try {
      // The category save itself only stages the override — skip_reselect
      // defers the actual rate-shop to the single synchronous call below.
      await ordersApi.setShippingCategory(order.id, buyLabelCategoryForm.value, { skip_reselect: true })
      order.shipping_category = buyLabelCategoryForm.value
    } catch (e) {
      buyLabelError.value = { ...buyLabelError.value, [order.id]: e?.response?.data?.detail || t('printCenterOrders.failedToSetShippingCategory') }
      return
    }
  }

  Object.assign(order, { selected_service_name: '', shipping_cost: null })
  rateRefreshing.value = { ...rateRefreshing.value, [order.id]: true }
  try {
    // Synchronous: the response IS the finished rate-shop result — no polling,
    // so there's nothing for a slow poll window to miss.
    const { data } = await ordersApi.triggerRateReselect(order.id)
    Object.assign(order, data)
    const oi = orders.value.findIndex(o => o.id === order.id)
    if (oi !== -1 && orders.value[oi] !== order) Object.assign(orders.value[oi], data)
  } catch (e) {
    buyLabelError.value = { ...buyLabelError.value, [order.id]: e?.response?.data?.detail || t('printCenterOrders.failedToFetchRate') }
  } finally {
    rateRefreshing.value = { ...rateRefreshing.value, [order.id]: false }
  }
}

async function buyLabel(order) {
  buyLabelLoadingId.value = order.id
  buyLabelError.value = { ...buyLabelError.value, [order.id]: '' }
  try {
    const { data } = await ordersApi.buyLabel(order.id)
    Object.assign(order, data)
    refreshSummaries()
    buyLabelModalOrder.value = null
  } catch (e) {
    buyLabelError.value = { ...buyLabelError.value, [order.id]: e?.response?.data?.detail || t('printCenterOrders.failedToBuyLabel') }
  } finally {
    buyLabelLoadingId.value = null
  }
}

// Every active filter, shared by the order list, tab badges, the "Ready for
// Print" running total, the Show Details breakdown panel, and the Supply
// List PDF — so they always agree on what's currently in view.
function tabCountParams() {
  const params = {}
  if (storeFilter.value.length)    params.store             = csv(storeFilter.value)
  if (subUserFilter.value.length)  params.sub_user          = csv(subUserFilter.value)
  if (categoryFilter.value.length) params.category_id       = csv(categoryFilter.value)
  if (productFilter.value.length)  params.product_id        = csv(productFilter.value)
  if (shippingFilter.value.length) params.shipping_category = csv(shippingFilter.value)
  if (searchQ.value)               params.search            = searchQ.value
  if (shipmentStatusFilter.value)  params.shipment_status    = shipmentStatusFilter.value
  if (claimOrVoidFilter.value)     params.claim_or_void      = 'true'
  return params
}

async function loadTabCounts() {
  try {
    const { data } = await ordersApi.tabCounts(tabCountParams())
    tabCounts.value = data
  } catch { /* badges are non-critical — keep previous counts on failure */ }
}

const readyForPrintSummary = ref({ count: 0, total: 0 })

async function loadReadyForPrintSummary() {
  try {
    const { data } = await ordersApi.readyForPrintSummary(tabCountParams())
    readyForPrintSummary.value = data
  } catch { /* non-critical — keep previous total on failure */ }
}

// ── Product breakdown (Ready for Print / In Production / Completed) ───────────
// "What garments are actually in this bucket right now" — not shown by default,
// opened on demand (Show Details), only for the tabs it makes sense for.
const BREAKDOWN_TABS = ['ready_for_print', 'in_production', 'completed']
const breakdownOpen     = ref(false)
const breakdownLoading  = ref(false)
const breakdownData     = ref([])
const expandedProductIds = ref(new Set())

// One summary per catalog category actually present (e.g. "Clothing") — same
// cost basis charged to the sub-user at send-to-print (pc_variant.cost ×
// quantity), not a marketplace price. Only categories with items show a card.
const breakdownCategoryTotals = computed(() => {
  const byCategory = {}
  for (const p of breakdownData.value) {
    const name = p.category_name || t('printCenterOrders.uncategorizedLabel')
    const bucket = byCategory[name] || (byCategory[name] = { name, quantity: 0, cost: 0 })
    bucket.quantity += p.total_quantity
    bucket.cost += Number(p.total_cost || 0)
  }
  return Object.values(byCategory).sort((a, b) => b.quantity - a.quantity)
})

// Category/product filter dropdown options — NOT the same data as the Show
// Details panel: this one deliberately leaves category_id/product_id out of
// its own request (store/sub_user/search/shipping still apply), or picking a
// category would immediately narrow the product list down to itself and a
// product selection would wipe out every other option. filterProductOptions
// still narrows client-side by the selected category — that's safe, it's
// just not round-tripped through the server.
const filterOptionsData = ref([])

async function loadFilterOptions() {
  if (!BREAKDOWN_TABS.includes(mainTab.value)) { filterOptionsData.value = []; return }
  try {
    const params = { tab: mainTab.value }
    if (storeFilter.value.length)    params.store             = csv(storeFilter.value)
    if (subUserFilter.value.length)  params.sub_user          = csv(subUserFilter.value)
    if (shippingFilter.value.length) params.shipping_category = csv(shippingFilter.value)
    if (searchQ.value)               params.search            = searchQ.value
    const { data } = await ordersApi.productBreakdown(params)
    filterOptionsData.value = data || []
  } catch {
    filterOptionsData.value = []
  }
}

const filterCategoryOptions = computed(() => {
  const seen = new Map()
  for (const p of filterOptionsData.value) {
    if (p.category_id != null && !seen.has(p.category_id)) seen.set(p.category_id, p.category_name)
  }
  return Array.from(seen, ([id, name]) => ({ value: id, label: name })).sort((a, b) => a.label.localeCompare(b.label))
})
const filterProductOptions = computed(() => {
  return filterOptionsData.value
    .filter(p => !categoryFilter.value.length || categoryFilter.value.includes(p.category_id))
    .map(p => ({ value: p.pc_product_id, label: p.product_name }))
    .sort((a, b) => a.label.localeCompare(b.label))
})

// Show Details panel — reflects every active filter (including category/
// product themselves), since its whole point is "what's actually in the
// filtered view right now".
async function loadBreakdown() {
  if (!BREAKDOWN_TABS.includes(mainTab.value)) return
  breakdownLoading.value = true
  try {
    const { data } = await ordersApi.productBreakdown({ tab: mainTab.value, ...tabCountParams() })
    breakdownData.value = data
  } catch {
    breakdownData.value = []
  } finally {
    breakdownLoading.value = false
  }
}

function toggleBreakdown() {
  breakdownOpen.value = !breakdownOpen.value
  if (breakdownOpen.value) loadBreakdown()
}

function toggleProductExpanded(id) {
  const next = new Set(expandedProductIds.value)
  next.has(id) ? next.delete(id) : next.add(id)
  expandedProductIds.value = next
}

// In Production only — same breakdown data as the panel, exported as a PDF.
const breakdownPdfDownloading = ref(false)

async function downloadBreakdownPdf() {
  breakdownPdfDownloading.value = true
  try {
    const { data } = await ordersApi.productBreakdownPdf({ tab: mainTab.value, ...tabCountParams() })
    const url  = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }))
    const link = document.createElement('a')
    link.href     = url
    link.download = 'supply-list.pdf'
    link.click()
    URL.revokeObjectURL(url)
  } catch {
    loadError.value = t('printCenterOrders.failedToGeneratePdf')
  } finally {
    breakdownPdfDownloading.value = false
  }
}

function refreshSummaries() {
  loadTabCounts()
  loadReadyForPrintSummary()
  // Always fetched (not just when the "Show Details" panel is open) — the
  // category/product filter dropdowns below read their options from this
  // same data, so they need it up front.
  loadBreakdown()
  loadFilterOptions()
}

onMounted(() => {
  loadFilters(); loadOrders(); refreshSummaries()
  nowTickInterval = setInterval(() => { nowTick.value = Date.now() }, 60000)
})
onUnmounted(() => { if (nowTickInterval) clearInterval(nowTickInterval) })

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
    // without going through this page's own tab buttons/Clear Filters —
    // snap back to the default tab instead of staying stuck on stale results.
    mainTab.value = 'new_orders'
    searchQ.value = ''
  }
  page.value = 1
  loadOrders(); loadTabCounts(); loadFilterOptions()
})

function setMainTab(t) {
  mainTab.value = t
  page.value = 1
  selectedOrders.value = []
  breakdownOpen.value = false
  expandedProductIds.value = new Set()
  tagFilter.value = ''
  shipmentStatusFilter.value = ''
  claimOrVoidFilter.value = false
  router.replace({ query: { ...route.query, tab: t } })
  loadOrders()
  loadBreakdown()
  loadFilterOptions()
}
function setTagFilter(f) { tagFilter.value = f; page.value = 1; loadOrders() }
function setStore(s)    { storeFilter.value = s; page.value = 1; loadOrders(); refreshSummaries() }
function setSubUser(s)  { subUserFilter.value = s; page.value = 1; loadOrders(); refreshSummaries() }
function setCategoryFilter(c) {
  categoryFilter.value = c
  productFilter.value  = []   // a product picked under the old category set may not exist in the new one
  page.value = 1
  loadOrders()
  // Tab badges / running total / Show Details should all reflect it too —
  // but not loadFilterOptions(): the dropdown option lists deliberately
  // don't round-trip category_id/product_id (see loadFilterOptions).
  loadTabCounts()
  loadReadyForPrintSummary()
  loadBreakdown()
}
function setProductFilter(p) {
  productFilter.value = p
  page.value = 1
  loadOrders()
  loadTabCounts()
  loadReadyForPrintSummary()
  loadBreakdown()
}
function doSearch()     { page.value = 1; loadOrders(); refreshSummaries() }

const anyFilterActive = computed(() =>
  storeFilter.value.length || subUserFilter.value.length || categoryFilter.value.length ||
  productFilter.value.length || shippingFilter.value.length || searchQ.value ||
  shipmentStatusFilter.value || claimOrVoidFilter.value
)
function clearAllFilters() {
  storeFilter.value    = []
  subUserFilter.value  = []
  categoryFilter.value = []
  productFilter.value  = []
  shippingFilter.value = []
  searchQ.value = ''
  shipmentStatusFilter.value = ''
  claimOrVoidFilter.value = false
  page.value = 1
  // Exiting the sidebar's global "all statuses" search this way, not just
  // clearing its term, otherwise the "All Search Results" banner (and the
  // tab=all/search querystring, which the route-query watcher would
  // otherwise restore) stick around with nothing in them.
  if (mainTab.value === 'all') {
    mainTab.value = 'new_orders'
    router.replace({ query: {} })
  }
  loadOrders()
  refreshSummaries()
}

let searchDebounceTimer = null
watch(searchQ, () => {
  clearTimeout(searchDebounceTimer)
  searchDebounceTimer = setTimeout(doSearch, 400)
})

const totalPages = computed(() => Math.max(1, Math.ceil(totalCount.value / pageSize.value)))
function goPage(p) { if (p >= 1 && p <= totalPages.value) { page.value = p; loadOrders() } }

function setPageSize(n) {
  pageSize.value = n
  localStorage.setItem(PAGE_SIZE_KEY, String(n))
  page.value = 1
  loadOrders()
}

// ── Sorting ──────────────────────────────────────────────────────────────────

const SORT_OPTIONS = computed(() => [
  { key: 'newest', label: t('printCenterOrders.sortNewest') },
  { key: 'oldest', label: t('printCenterOrders.sortOldest') },
  { key: 'status', label: t('printCenterOrders.sortStatus') },
])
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

// ── Date grouping — same presentation as the sub-user's Orders page ──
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

function dropdownTop(rect, estimatedHeight) {
  return window.innerHeight - rect.bottom >= estimatedHeight + 8
    ? `${rect.bottom + 4}px`
    : `${Math.max(4, rect.top - estimatedHeight - 4)}px`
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
}

function setSortBy(key) {
  sortBy.value = key
  sortMenuOpen.value = false
}

const SHIPPING_FILTER_OPTIONS = computed(() => [
  { value: 'standard',   label: t('printCenterOrders.standardLabel') },
  { value: 'priority',   label: t('printCenterOrders.priorityLabel') },
  { value: 'express',    label: t('printCenterOrders.expressLabel') },
  { value: 'media_mail', label: t('printCenterOrders.mediaMailLabel') },
])
const shippingFilter = ref([])  // array of shipping categories — multi-select

function setShippingFilter(v) {
  shippingFilter.value = v
  page.value = 1
  loadOrders()
  refreshSummaries()
}

// ── Shipment tracking filter (Completed tab only) — see Order.shipment_status
// / the stuck-shipment detection feature. Reset whenever another tab is picked
// (same scoping as tagFilter above).
const SHIPMENT_STATUS_OPTIONS = computed(() => [
  { value: 'pre_transit', label: t('printCenterOrders.shipmentStatusPreTransit') },
  { value: 'in_transit',  label: t('printCenterOrders.shipmentStatusInTransit') },
  { value: 'delivered',   label: t('printCenterOrders.shipmentStatusDelivered') },
  { value: 'exception',   label: t('printCenterOrders.shipmentStatusException') },
])
const shipmentStatusFilter = ref('')   // '' | pre_transit | in_transit | delivered | exception
const claimOrVoidFilter    = ref(false)

function setShipmentStatusFilter(v) {
  shipmentStatusFilter.value = v
  page.value = 1
  loadOrders()
}

function toggleClaimOrVoidFilter() {
  claimOrVoidFilter.value = !claimOrVoidFilter.value
  page.value = 1
  loadOrders()
}

function dateLabel(key) {
  if (key === '0000-00-00') return t('printCenterOrders.unknownDate')
  return new Date(key + 'T12:00:00').toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  })
}

function isOverdue(d) { return d && new Date(d) < new Date() }

function formatDate(d) {
  if (!d) return null
  return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

// "Standard Shipping" -> "Standard" — the "Req. Shipping:" label already says
// "Shipping", no need to repeat it in the value.
function formatRequestedService(s) {
  return (s || '').replace(/\s*shipping\s*$/i, '').trim() || s
}

function formatOptions(raw) {
  if (!raw || typeof raw !== 'object') return []
  return Object.entries(raw).filter(([k, v]) => v && v !== 'null' && k.toLowerCase() !== 'personalization')
}

function isUrl(v) {
  return typeof v === 'string' && /^https?:\/\//i.test(v.trim())
}

// Sellers name their own per-order custom fields however they like (CUSTOM,
// PHOTO, NOTE, ...) — anything in raw_options that isn't one of the store's
// own real variation axes (however it names them, e.g. "Item & Size",
// "Clothing Color") is customer-specific info the print center needs to see,
// same as the standard "Personalization" field. Once matched, the backend
// already knows exactly which option names are the store's saved variation
// axes and sends only the genuine extras as item.extra_options — no
// client-side keyword guessing needed.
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

function personalizationEntries(item) {
  // Unmatched items already show every raw option generically (see the
  // formatOptions loop above) — only add the extras here once matched, or
  // CUSTOM/PHOTO-style fields would be shown twice.
  const extra = item.is_matched
    ? Object.entries(item.extra_options || {}).map(([key, value]) => ({ key, value }))
    : []
  return item.personalization ? [{ key: t('printCenterOrders.personalizationLabel'), value: item.personalization }, ...extra] : extra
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
</script>

<template>
  <div class="space-y-4">

    <!-- Error -->
    <div v-if="loadError"
      class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex justify-between">
      {{ loadError }}
      <button @click="loadError = ''" class="text-red-400 hover:text-red-600">✕</button>
    </div>


    <!-- Global search results — reached via the sidebar's order search, every
         status at once, exit by clicking any tab below. -->
    <div v-if="mainTab === 'all'" class="flex items-center justify-between">
      <div class="text-sm text-text-secondary">
        {{ t('printCenterOrders.allSearchResultsFor') }} <span class="font-semibold text-text-primary">"{{ searchQ }}"</span>
      </div>
    </div>

    <!-- Main tabs -->
    <div class="flex items-center justify-between border-b border-card-border">
      <div class="flex">
      <button @click="setMainTab('new_orders')"
        class="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold border-b-2 transition"
        :class="mainTab === 'new_orders'
          ? 'border-accent text-accent'
          : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('printCenterOrders.newOrdersTab') }}
        <span v-if="tabCounts.new_orders" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
          :class="mainTab === 'new_orders' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
          {{ tabCounts.new_orders }}
        </span>
      </button>
      <button @click="setMainTab('ready_for_print')"
        class="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold border-b-2 transition"
        :class="mainTab === 'ready_for_print'
          ? 'border-accent text-accent'
          : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('printCenterOrders.readyForPrintTab') }}
        <span v-if="tabCounts.ready_for_print" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
          :class="mainTab === 'ready_for_print' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
          {{ tabCounts.ready_for_print }}
        </span>
      </button>
      <button @click="setMainTab('in_progress')"
        class="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold border-b-2 transition"
        :class="mainTab === 'in_progress'
          ? 'border-accent text-accent'
          : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('printCenterOrders.inProgressTab') }}
        <span v-if="tabCounts.in_progress" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
          :class="mainTab === 'in_progress' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
          {{ tabCounts.in_progress }}
        </span>
      </button>
      <button @click="setMainTab('in_production')"
        class="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold border-b-2 transition"
        :class="mainTab === 'in_production'
          ? 'border-accent text-accent'
          : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('printCenterOrders.inProductionTab') }}
        <span v-if="tabCounts.in_production" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
          :class="mainTab === 'in_production' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
          {{ tabCounts.in_production }}
        </span>
      </button>
      <button @click="setMainTab('completed')"
        class="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold border-b-2 transition"
        :class="mainTab === 'completed'
          ? 'border-accent text-accent'
          : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('printCenterOrders.completedTab') }}
        <span v-if="tabCounts.completed" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
          :class="mainTab === 'completed' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
          {{ tabCounts.completed }}
        </span>
      </button>
      </div>

      <div class="flex items-center gap-3 pr-1 shrink-0">
        <span class="text-base font-semibold text-text-primary"><OdometerNumber :value="totalCount" /> {{ ordersCountSuffix }}</span>
        <span class="text-base text-text-muted">· <OdometerNumber :value="totalItemCount" /> {{ itemsCountSuffix }}</span>
      </div>
    </div>

    <!-- Tag filter (New Orders tab only) -->
    <div v-if="mainTab === 'new_orders'" class="card px-3 py-2 flex gap-1 overflow-x-auto">
      <button v-for="f in TAG_FILTERS" :key="f.key" @click="setTagFilter(f.key)"
        class="shrink-0 py-1.5 px-3 rounded-lg text-sm font-medium transition"
        :class="tagFilter === f.key
          ? 'bg-accent text-white'
          : 'hover:bg-sidebar-bg text-text-secondary'">
        {{ f.label }}
      </button>
    </div>

    <!-- Ready for Print running total + batch selection -->
    <div v-if="mainTab === 'ready_for_print'"
      class="card px-4 py-2.5 flex items-center justify-between flex-wrap gap-2">
      <div class="flex items-center gap-3">
        <label class="flex items-center gap-1.5 text-sm text-text-secondary cursor-pointer select-none"
          v-if="orders.length">
          <input type="checkbox" class="accent-accent"
            :checked="orders.length > 0 && selectedOrders.length === orders.length"
            @change="selectAllOrders" />
          {{ t('printCenterOrders.selectAllLabel') }}
        </label>
        <span class="text-sm text-text-secondary">
          {{ readyForPrintSummary.count === 1 ? t('printCenterOrders.orderQueuedSingular', { count: readyForPrintSummary.count }) : t('printCenterOrders.orderQueuedPlural', { count: readyForPrintSummary.count }) }}
        </span>
      </div>
      <div class="flex items-center gap-3">
        <span class="text-sm">
          <span class="text-text-muted font-semibold">{{ t('printCenterOrders.totalLabel') }}</span>
          <span class="font-bold text-blue-600 tabular-nums ml-1.5">${{ Number(readyForPrintSummary.total || 0).toFixed(2) }}</span>
        </span>
        <button v-if="selectedOrders.length" @click="openBatchNameModal"
          class="btn-primary text-sm py-1.5 px-3">
          {{ t('printCenterOrders.createBatchButton', { count: selectedOrders.length }) }}
        </button>
      </div>
    </div>

    <!-- Product breakdown toggle — what garments are actually in this bucket -->
    <div v-if="BREAKDOWN_TABS.includes(mainTab)" class="flex justify-end">
      <button @click="toggleBreakdown"
        class="flex items-center gap-1 text-sm text-accent font-semibold hover:underline">
        {{ breakdownOpen ? t('printCenterOrders.hideDetailsButton') : t('printCenterOrders.showDetailsButton') }}
        <span class="text-xs">{{ breakdownOpen ? '▴' : '▾' }}</span>
      </button>
    </div>

    <!-- Product breakdown panel -->
    <div v-if="BREAKDOWN_TABS.includes(mainTab) && breakdownOpen" class="card p-4">
      <div v-if="mainTab === 'in_production' && breakdownData.length" class="flex justify-end mb-3">
        <button @click="downloadBreakdownPdf" :disabled="breakdownPdfDownloading"
          class="btn-secondary text-xs py-1.5 px-3 disabled:opacity-50">
          {{ breakdownPdfDownloading ? t('printCenterOrders.generatingEllipsis') : t('printCenterOrders.createSupplyListButton') }}
        </button>
      </div>
      <div v-if="breakdownLoading" class="text-sm text-text-secondary text-center py-6">{{ t('common.loading') }}</div>
      <div v-else-if="!breakdownData.length" class="text-sm text-text-secondary text-center py-6">
        {{ t('printCenterOrders.noItemsInStatus') }}
      </div>
      <div v-else class="flex flex-wrap gap-3">
        <div v-for="cat in breakdownCategoryTotals" :key="cat.name"
          class="rounded-xl border border-sky-200 bg-sky-50 overflow-hidden w-40 shrink-0 select-none">
          <div class="aspect-square bg-sky-100"></div>
          <div class="p-2 text-center">
            <div class="text-xs font-semibold text-sky-700 leading-tight line-clamp-2">{{ cat.name }}</div>
            <div class="text-2xl font-bold text-sky-900 mt-1">{{ cat.quantity }}</div>
            <div class="text-xs text-sky-700 mt-0.5">${{ cat.cost.toFixed(2) }}</div>
          </div>
        </div>
        <div v-for="p in breakdownData" :key="p.pc_product_id"
          @click="toggleProductExpanded(p.pc_product_id)"
          class="rounded-xl border border-card-border overflow-hidden w-40 shrink-0 cursor-pointer select-none hover:border-accent transition">
          <div class="aspect-square bg-gray-50 flex items-center justify-center overflow-hidden">
            <img v-if="p.image_url" :src="p.image_url" :alt="p.product_name" class="w-full h-full object-cover" />
            <span v-else class="text-text-muted text-xs">{{ t('printCenterOrders.noImageLabel') }}</span>
          </div>
          <div class="p-2 text-center">
            <div class="text-xs font-semibold text-text-primary leading-tight line-clamp-2">{{ p.product_name }}</div>
            <div class="text-2xl font-bold text-text-primary mt-1">{{ p.total_quantity }}</div>
            <div v-if="!expandedProductIds.has(p.pc_product_id)" class="text-text-muted text-xs mt-0.5">▼</div>
            <div v-else class="mt-1.5 space-y-0.5 text-left">
              <div v-for="v in p.variants" :key="v.size + '|' + v.color"
                class="flex items-center gap-1.5 text-[11px] text-text-secondary">
                <span class="flex-1 min-w-0 truncate text-left">{{ v.color || '—' }}</span>
                <span class="w-9 shrink-0 text-left">{{ v.size }}</span>
                <span class="font-semibold text-text-primary shrink-0 text-right">{{ v.quantity }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Toolbar -->
    <!-- Filters (left) + Sort/page size (right) — opposite ends of one row -->
    <div class="flex items-center justify-between gap-2">
      <div class="flex gap-2">
        <MultiSelectFilter :options="storeOptions" :model-value="storeFilter" :all-label="t('printCenterOrders.allStoresLabel')" @update:model-value="setStore" />
        <MultiSelectFilter :options="subUserOptions" :model-value="subUserFilter" :all-label="t('printCenterOrders.allSellersLabel')" @update:model-value="setSubUser" />
        <MultiSelectFilter v-if="BREAKDOWN_TABS.includes(mainTab)" :options="filterCategoryOptions" :model-value="categoryFilter" :all-label="t('printCenterOrders.allCategoriesLabel')" @update:model-value="setCategoryFilter" />
        <MultiSelectFilter v-if="BREAKDOWN_TABS.includes(mainTab)" :options="filterProductOptions" :model-value="productFilter" :all-label="t('printCenterOrders.allProductsLabel')" @update:model-value="setProductFilter" />
        <select v-if="mainTab === 'completed'" :value="shipmentStatusFilter"
          @change="setShipmentStatusFilter($event.target.value)"
          class="rounded-lg border border-card-border px-3 py-2 text-sm font-medium bg-white text-text-primary">
          <option value="">{{ t('printCenterOrders.allShipmentStatusLabel') }}</option>
          <option v-for="o in SHIPMENT_STATUS_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
        <button v-if="mainTab === 'completed'" @click="toggleClaimOrVoidFilter"
          class="shrink-0 text-sm font-semibold px-3 py-2 rounded-lg border transition"
          :class="claimOrVoidFilter
            ? 'bg-amber-500 border-amber-500 text-white'
            : 'border-card-border text-text-primary hover:bg-amber-50'"
          :title="t('printCenterOrders.claimOrVoidTooltip')">
          {{ t('printCenterOrders.claimOrVoidFilterLabel') }}
        </button>
        <div class="flex items-center gap-1.5">
          <input v-model="searchQ" @keyup.enter="doSearch"
            :size="Math.max((searchQ?.length || 0) + 4, 28)"
            :placeholder="t('printCenterOrders.searchPlaceholder')"
            class="rounded-lg border border-card-border px-3 py-2 text-sm" />
        </div>
        <button v-if="anyFilterActive" @click="clearAllFilters"
          class="shrink-0 text-xs font-semibold text-text-primary hover:text-white px-2.5 py-2 rounded-lg border border-card-border hover:bg-red-500 hover:border-red-500 transition">
          {{ t('printCenterOrders.clearFiltersButton') }}
        </button>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <MultiSelectFilter :options="SHIPPING_FILTER_OPTIONS" :model-value="shippingFilter" :all-label="t('printCenterOrders.allShippingLabel')" :searchable="false" @update:model-value="setShippingFilter" />
        <div class="rounded-lg border border-card-border bg-white px-4 py-1.5">
          <button @click="toggleSortMenu($event)" class="flex items-center gap-1.5 text-base font-medium text-text-primary">
            {{ t('printCenterOrders.sortPrefix') }} {{ SORT_OPTIONS.find(o => o.key === sortBy)?.label }} <span class="text-text-muted text-sm">▾</span>
          </button>
        </div>
        <select :value="pageSize" @change="setPageSize(Number($event.target.value))"
          class="rounded-lg border border-card-border px-3 py-1.5 text-base font-medium bg-white text-text-primary">
          <option v-for="n in PAGE_SIZE_OPTIONS" :key="n" :value="n">{{ t('printCenterOrders.ordersCount', { count: n }) }}</option>
        </select>
      </div>
    </div>

    <!-- Loading skeleton -->
    <div v-if="loading" class="space-y-3">
      <div v-for="i in 4" :key="i" class="card h-44 animate-pulse bg-gray-100" />
    </div>

    <!-- Empty -->
    <div v-else-if="!orders.length"
      class="card p-12 text-center text-text-secondary text-sm">
      <span v-if="mainTab === 'all'">{{ t('printCenterOrders.noOrdersMatchSearch', { search: searchQ }) }}</span>
      <span v-else-if="mainTab === 'new_orders'">{{ t('printCenterOrders.noNewOrders') }}</span>
      <span v-else-if="mainTab === 'ready_for_print'">{{ t('printCenterOrders.noOrdersReadyForPrint') }}</span>
      <span v-else-if="mainTab === 'in_progress'">{{ t('printCenterOrders.noOrdersInProgress') }}</span>
      <span v-else-if="mainTab === 'in_production'">{{ t('printCenterOrders.noOrdersInProduction') }}</span>
      <span v-else>{{ t('printCenterOrders.noCompletedOrders') }}</span>
    </div>

    <!-- Orders grouped by date -->
    <template v-else>
      <div v-for="group in grouped" :key="group.key" class="space-y-2">

        <!-- Date separator -->
        <div v-if="group.key !== 'status'" class="flex items-center gap-3 pt-2">
          <span class="text-[11px] font-bold text-text-muted uppercase tracking-widest shrink-0">
            {{ t('printCenterOrders.orderedOnPrefix') }} {{ dateLabel(group.key) }}
          </span>
          <div class="flex-1 h-px bg-card-border" />
        </div>

        <!-- ── Order card (read-only — same layout as the seller's Orders page) ── -->
        <div v-for="order in group.orders" :key="order.id"
          class="rounded-xl overflow-hidden border-2 border-gray-900 bg-white shadow-sm"
          :class="mainTab === 'new_orders'
            ? (order.unmatched_count
                ? 'border-l-[5px] border-l-amber-400'
                : order.status === 'ready'
                  ? 'border-l-[5px] border-l-blue-400'
                  : 'border-l-[5px] border-l-emerald-400')
            : ''">

          <!-- Header bar — column widths mirror the body row below so "Order Cost"
               lands exactly on the items/design divider regardless of content -->
          <div class="relative flex items-center border-b border-gray-100 bg-white"
            :style="order.status === 'cancelled' ? { backgroundColor: '#ffeded' } : null">

            <!-- Items-column-matching cell -->
            <div class="flex-1 min-w-0 max-w-[750px] flex items-center gap-2 px-4 py-2.5">
              <input v-if="mainTab === 'ready_for_print'" type="checkbox" class="accent-accent shrink-0"
                :checked="selectedOrders.includes(order.id)" @change="toggleOrderSelected(order.id)" />
              <div class="shrink-0 w-[15ch] flex items-center">
                <span @click.stop="copyOrderNumber(order, $event)" :title="t('printCenterOrders.clickToCopyTooltip')"
                  class="font-bold font-mono text-base text-text-primary truncate cursor-pointer hover:text-accent transition">
                  {{ order.external_order_number }}
                </span>
              </div>
              <div class="shrink-0 w-[30ch] flex items-center">
                <span @click.stop="copyBuyerName(order, $event)" :title="t('printCenterOrders.clickToCopyTooltip')"
                  class="text-sm font-bold text-text-primary truncate cursor-pointer hover:text-accent transition">
                  {{ order.ship_to_name || order.customer_name }}
                </span>
              </div>
              <span v-if="order.store_name"
                class="text-xs font-semibold px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 border border-gray-200 shrink-0">
                {{ order.store_name }}
              </span>
              <span v-if="order.sub_user_name"
                class="text-xs font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 shrink-0">
                {{ order.sub_user_name }}
              </span>
            </div>

            <!-- Design-column-matching cell: Order Cost — right-anchored so it sits
                 immediately left of the design/shipping divider below -->
            <div class="flex-1 min-w-0 flex items-center justify-end px-4 py-2.5">
              <div class="relative">
                <button @click="toggleCostBreakdown(order)"
                  class="flex items-center gap-1.5 text-sm hover:bg-sidebar-bg rounded-lg px-1.5 py-0.5 -mx-1.5 transition">
                  <span class="text-text-muted font-bold shrink-0">{{ t('printCenterOrders.orderCostLabel') }}</span>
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
                    <span class="text-text-secondary">{{ t('printCenterOrders.itemPriceLabel') }}</span>
                    <span class="font-semibold text-text-primary tabular-nums">${{ Number(order.item_cost || 0).toFixed(2) }}</span>
                  </div>
                  <div class="flex items-center justify-between text-xs">
                    <span class="text-text-secondary">{{ t('printCenterOrders.shippingLabel') }}</span>
                    <span class="font-semibold text-text-primary tabular-nums">${{ Number(order.shipping_cost || 0).toFixed(2) }}</span>
                  </div>
                  <div v-if="Number(order.extra_print_area_fee) > 0" class="flex items-center justify-between text-xs">
                    <span class="text-text-secondary">{{ t('printCenterOrders.extraPrintAreaLabel') }}</span>
                    <span class="font-semibold text-text-primary tabular-nums">${{ Number(order.extra_print_area_fee).toFixed(2) }}</span>
                  </div>
                  <div class="border-t border-card-border pt-1.5 flex items-center justify-between text-xs">
                    <span class="font-bold text-text-primary">{{ t('printCenterOrders.totalLabel') }}</span>
                    <span class="font-bold text-blue-600 tabular-nums">${{ orderCostTotal(order).toFixed(2) }}</span>
                  </div>
                </div>
                </template>
              </div>
            </div>

            <!-- Shipping-column-matching cell: order age + status badge + actions menu -->
            <div class="w-64 shrink-0 flex items-center justify-between gap-2 px-4 py-2.5">
              <!-- Time since the order dropped on the marketplace (order.ordered_at =
                   ShipStation's own orderDate) — left-aligned so it starts exactly where
                   this cell does, i.e. right on the items/shipping divider below. Hidden
                   once the order is no longer active (shipped/delivered/cancelled/refunded). -->
              <span v-if="order.ordered_at && ACTIVE_STATUSES.includes(order.status)"
                class="text-xs font-semibold whitespace-nowrap" :class="timeSinceOrderClass(order)" :title="t('printCenterOrders.timeSinceOrderedTooltip')">
                {{ timeSinceOrder(order) }}
              </span>
              <div class="flex items-center gap-2 ml-auto">
                <span v-if="mainTab === 'all' || (order.status !== 'new' && mainTab !== 'new_orders')"
                  class="text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0"
                  :class="STATUS_CLS[order.status] ?? 'bg-gray-100 text-gray-600'">
                  {{ STATUS_LABEL[order.status] ?? order.status }}
                </span>
                <button v-if="order.label_void_eligible || order.shipment_claim_or_void_eligible || order.shipment_resolution"
                  @click="toggleActionsMenu(order, $event)"
                  class="shrink-0 p-1 rounded hover:bg-sidebar-bg text-text-muted hover:text-text-primary transition">
                  <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/>
                  </svg>
                </button>
              </div>
            </div>
          </div>

          <!-- Body: [items+design col] [shipping col] -->
          <div class="flex divide-x divide-card-border">

            <!-- ── Items + design column — each item is one shared row (info sub-column +
                 design sub-column together), so the divider between items lines up across
                 both instead of drifting (two independent loops used to desync them). ── -->
            <div class="flex-1 min-w-0 flex flex-col">

              <template v-for="(item, idx) in order.items" :key="item.id">
                <div v-if="Number(item.unit_price) >= 0"
                  class="flex"
                  :class="idx > 0 ? 'border-t border-dashed border-card-border' : ''">

                  <!-- Product details sub-column -->
                  <div class="flex-1 min-w-0 max-w-[750px] flex gap-4 px-2 pt-2 pb-4">

                    <!-- Product image -->
                    <div class="shrink-0 w-40 h-48">
                      <img v-if="item.display_image_url || item.image_url"
                        :src="item.display_image_url || item.image_url" :alt="item.raw_product_name"
                        @click="zoomedImage = item.display_image_url || item.image_url; zoomedImageKind = 'item'"
                        class="w-40 h-48 rounded-lg object-cover border border-card-border cursor-zoom-in" />
                      <div v-else
                        class="w-40 h-48 rounded-lg bg-gray-100 flex items-center justify-center text-text-muted text-[10px]">
                        {{ t('printCenterOrders.noImageLabel') }}
                      </div>
                    </div>

                    <!-- Product details -->
                    <div class="flex-1 min-w-0 space-y-1 py-0.5">

                      <div class="font-bold text-sm text-text-primary leading-snug">
                        <span>{{ splitTitle(item.raw_product_name).line1 }}</span>
                        <template v-if="splitTitle(item.raw_product_name).line2">
                          <br>
                          <span>{{ splitTitle(item.raw_product_name).line2 }}</span>
                        </template>
                      </div>

                      <div class="text-sm text-text-secondary flex items-center gap-1.5">
                        {{ t('printCenterOrders.qtyLabel') }} <strong class="text-text-primary">{{ item.quantity }}</strong>
                        <span v-if="item.is_manual" class="badge bg-sky-100 text-sky-800 text-[10px]">{{ t('printCenterOrders.manuallyAddedBadge') }}</span>
                      </div>

                      <div v-if="item.pc_product_name" class="text-sm font-bold text-text-primary">
                        {{ item.pc_product_name }}
                      </div>

                      <div v-if="item.marketplace_sku" class="text-sm text-text-secondary">
                        {{ t('printCenterOrders.skuLabel') }} <strong class="font-mono text-text-primary">{{ item.marketplace_sku }}</strong>
                      </div>

                      <div class="space-y-1">
                        <template v-if="item.is_matched">
                          <div v-if="item.pc_variant_size" class="text-sm text-text-secondary">
                            {{ item.pc_variant1_label || t('printCenterOrders.sizeLabel') }}: <strong class="text-text-primary">{{ item.pc_variant_2_size ? `${item.pc_variant_size} + ${item.pc_variant_2_size}` : item.pc_variant_size }}</strong>
                          </div>
                          <div v-if="item.pc_variant_color" class="text-sm text-text-secondary">
                            {{ item.pc_variant2_label || t('printCenterOrders.colorLabel') }}: <strong class="text-text-primary">{{ item.pc_variant_2_color ? `${item.pc_variant_color} + ${item.pc_variant_2_color}` : item.pc_variant_color }}</strong>
                          </div>
                        </template>
                        <template v-else>
                          <div v-for="[k, v] in formatOptions(item.raw_options)" :key="k"
                            class="text-sm text-text-secondary">
                            {{ k }}:
                            <a v-if="isUrl(v)" :href="v" target="_blank" rel="noopener"
                              class="text-accent hover:underline break-all">{{ v }}</a>
                            <strong v-else class="text-text-primary">{{ v }}</strong>
                          </div>
                          <div class="text-xs font-semibold text-amber-600">{{ t('printCenterOrders.notMatchedYetLabel') }}</div>
                        </template>
                      </div>

                      <!-- Personalization (read-only) — includes the standard field plus any
                           seller-named custom fields (CUSTOM, PHOTO, ...); URL-looking values
                           are shown as clickable links instead of raw text. -->
                      <div v-for="pe in personalizationEntries(item)" :key="pe.key"
                        class="text-sm text-text-secondary select-none">
                        {{ pe.key }}:
                        <a v-if="isUrl(pe.value)" :href="pe.value" target="_blank" rel="noopener"
                          class="text-accent hover:underline break-all">{{ pe.value }}</a>
                        <strong v-else :title="mainTab === 'completed' ? undefined : pe.value"
                          :class="['text-text-primary select-text', mainTab === 'completed' ? '' : 'cursor-help']">{{ pe.value }}</strong>
                      </div>

                    </div>
                  </div>

                  <!-- Design sub-column (read-only thumbnails) -->
                  <div v-if="item.is_matched && item.designs?.length"
                    class="flex-1 min-w-0 border-l border-card-border py-4">
                    <div class="overflow-x-auto px-4 pb-1" style="scrollbar-width:none; -ms-overflow-style:none">
                      <div class="flex gap-3 w-max">
                        <div v-for="design in sortedDesigns(item)" :key="design.id"
                          class="relative shrink-0 w-40 flex flex-col">
                          <div class="relative w-40 h-40 rounded-lg border border-card-border overflow-hidden" :style="CHECKER_BG">
                            <span v-if="item.personalization" :title="t('printCenterOrders.customDesignTooltip')"
                              class="absolute bottom-1.5 right-1.5 z-10 text-[10px] font-bold bg-purple-600 text-white rounded px-1.5 py-0.5 leading-tight whitespace-nowrap">
                              {{ t('printCenterOrders.customBadge') }}
                            </span>
                            <img :src="design.file" :alt="design.print_area_name"
                              class="w-full h-full object-contain cursor-zoom-in"
                              @click="zoomedImage = design.file; zoomedImageKind = 'design'" />
                          </div>
                          <div class="flex gap-1 mt-1.5">
                            <span class="flex-1 min-w-0 text-center text-[11px] font-semibold tracking-tight text-text-primary bg-gray-100 rounded px-1 py-0.5 truncate" style="word-spacing:-1px">{{ design.print_area_name }}</span>
                            <!-- Only set when this design came from the sub-user's reusable library
                                 (sku_design) — a one-off upload for this order has no color scope. -->
                            <span v-if="design.color_scope" class="flex-1 min-w-0 text-center text-[11px] font-semibold tracking-tight text-text-primary bg-gray-100 rounded px-1 py-0.5 truncate" style="word-spacing:-1px">{{ design.color_scope === 'all' ? t('printCenterOrders.allShirtsLabel') : design.color_scope === 'dark' ? t('printCenterOrders.darkShirtsLabel') : design.color_scope === 'light' ? t('printCenterOrders.lightShirtsLabel') : design.specific_color }}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div v-else-if="item.is_matched && item.is_design_free"
                    class="flex-1 min-w-0 border-l border-card-border py-4 px-4 flex items-center">
                    <span class="inline-flex items-center gap-1.5 text-xs font-bold text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {{ t('printCenterOrders.noDesignPrintBlank') }}
                    </span>
                  </div>

                </div>
              </template>

              <!-- Buyer note / Internal note — editable, same action as the seller's Orders page -->
              <div v-if="order.buyer_note || order.internal_note || editingBuyerNoteId === order.id || editingInternalNoteId === order.id"
                class="border-t border-amber-100 divide-y divide-amber-100">
                <div v-if="order.buyer_note || editingBuyerNoteId === order.id"
                  class="px-4 py-2 bg-amber-50 text-[14.5px] text-amber-800 leading-relaxed flex items-start gap-1.5">
                  <img :src="iconBuyerNote" class="w-5 h-5 shrink-0" alt="" />
                  <template v-if="editingBuyerNoteId === order.id">
                    <div class="flex-1 min-w-0 flex items-start gap-1.5">
                      <textarea v-model="buyerNoteDraft" rows="2" maxlength="350"
                        class="flex-1 min-w-0 border border-amber-200 rounded px-2 py-1 text-[14.5px] text-text-primary bg-white focus:outline-none focus:border-accent resize-none"></textarea>
                      <button @click="saveBuyerNote(order)" :disabled="buyerNoteSaving"
                        class="shrink-0 text-sm font-semibold text-accent hover:underline disabled:opacity-50">
                        {{ buyerNoteSaving ? t('common.saving') : t('common.save') }}
                      </button>
                      <button @click="editingBuyerNoteId = null" class="shrink-0 text-sm text-text-muted hover:underline">{{ t('common.cancel') }}</button>
                    </div>
                  </template>
                  <template v-else>
                    <span class="line-clamp-2"><span class="font-medium">{{ t('printCenterOrders.buyerNoteLabel') }}</span> {{ order.buyer_note }}</span>
                    <button v-if="['new','matching','ready','sent_to_print'].includes(order.status)" @click="startBuyerNoteEdit(order)"
                      class="shrink-0 font-semibold text-accent hover:underline">{{ t('common.edit') }}</button>
                  </template>
                </div>
                <div v-if="order.internal_note || editingInternalNoteId === order.id"
                  class="px-4 py-2 bg-blue-50 text-[14.5px] text-blue-800 leading-relaxed flex items-start gap-1.5">
                  <img :src="iconInternalNote" class="w-5 h-5 shrink-0" alt="" />
                  <template v-if="editingInternalNoteId === order.id">
                    <div class="flex-1 min-w-0 flex items-start gap-1.5">
                      <textarea v-model="internalNoteDraft" rows="2" maxlength="350"
                        class="flex-1 min-w-0 border border-blue-200 rounded px-2 py-1 text-[14.5px] text-text-primary bg-white focus:outline-none focus:border-accent resize-none"></textarea>
                      <button @click="saveInternalNote(order)" :disabled="internalNoteSaving"
                        class="shrink-0 text-sm font-semibold text-accent hover:underline disabled:opacity-50">
                        {{ internalNoteSaving ? t('common.saving') : t('common.save') }}
                      </button>
                      <button @click="editingInternalNoteId = null" class="shrink-0 text-sm text-text-muted hover:underline">{{ t('common.cancel') }}</button>
                    </div>
                  </template>
                  <template v-else>
                    <span class="line-clamp-2"><span class="font-medium">{{ t('printCenterOrders.internalNoteLabel') }}</span> {{ order.internal_note }}</span>
                    <button v-if="['new','matching','ready','sent_to_print'].includes(order.status)" @click="startInternalNoteEdit(order)"
                      class="shrink-0 font-semibold text-accent hover:underline">{{ t('common.edit') }}</button>
                  </template>
                </div>
              </div>

              <!-- Reship / Refund badge -->
              <div v-if="order.reship_info" class="border-t border-purple-100 px-4 py-2 bg-purple-50 text-xs text-purple-800">
                <span class="font-medium">
                  {{ order.reship_info.role === 'reship'
                      ? t('printCenterOrders.thisIsAReshipLabel')
                      : (order.reship_info.request_type === 'refund' ? t('printCenterOrders.refundPrefixLabel') : t('printCenterOrders.reshipPrefixLabel')) + order.reship_info.status }}
                </span>
                <span v-if="order.reship_info.request_type === 'refund' && order.reship_info.refund_amount != null">
                  {{ t('printCenterOrders.creditedAmount', { amount: order.reship_info.refund_amount }) }}
                </span>
                <span v-if="order.reship_info.reason_display"> — {{ order.reship_info.reason_display }}</span>
                <span v-if="order.reship_info.note"> · {{ order.reship_info.note }}</span>
              </div>

              <!-- Completed: label download -->
              <div v-if="mainTab === 'completed' && order.label_url"
                class="px-4 py-3 border-t border-card-border">
                <a :href="order.label_url" target="_blank" class="btn-secondary text-xs py-1.5 px-3">
                  {{ t('printCenterOrders.downloadLabelButton') }}
                </a>
              </div>

            </div><!-- /items+design column -->

            <!-- ── Shipping / logistics column (read-only) ───────────────── -->
            <div class="w-64 shrink-0 flex flex-col gap-1 px-4 pt-1 pb-2.5 text-sm">

              <!-- Ship by date + gift icon -->
              <div class="flex items-start justify-between gap-2">
                <div>
                  <div v-if="order.ship_by_date"
                    class="font-bold leading-tight text-sm"
                    :class="isOverdue(order.ship_by_date) ? 'text-red-600' : 'text-text-primary'">
                    <span v-if="isOverdue(order.ship_by_date)" class="mr-0.5">⚠</span>
                    {{ t('printCenterOrders.shipByPrefix') }} {{ formatDate(order.ship_by_date) }}
                  </div>
                  <div v-if="order.ordered_at" class="text-text-muted text-xs mt-0.5">
                    {{ t('printCenterOrders.orderedOnPrefix') }} {{ formatDate(order.ordered_at?.slice(0,10)) }}
                  </div>
                </div>
                <span v-if="order.is_gift" :title="t('printCenterOrders.giftOrderTooltip')" class="w-6 h-6 shrink-0">🎁</span>
              </div>

              <!-- Ship to -->
              <div class="border-t border-card-border pt-1">
                <div class="text-[11px] font-semibold text-text-muted uppercase tracking-wide mb-1">{{ t('printCenterOrders.shipToHeader') }}</div>
                <div class="space-y-0.5 text-xs">
                  <div class="font-bold text-text-primary text-[13px]">{{ order.ship_to_name }}</div>
                  <div v-if="order.ship_to_company" class="text-text-secondary">{{ order.ship_to_company }}</div>
                  <div class="text-text-secondary leading-snug">{{ order.ship_to_address1 }}</div>
                  <div v-if="order.ship_to_address2" class="text-text-secondary leading-snug">{{ order.ship_to_address2 }}</div>
                  <div class="text-text-secondary leading-snug">{{ [order.ship_to_city, order.ship_to_state].filter(Boolean).join(', ') }}{{ order.ship_to_postal_code ? ' ' + order.ship_to_postal_code : '' }}</div>
                  <div v-if="order.ship_to_country && order.ship_to_country !== 'US'"
                    class="text-text-muted">{{ order.ship_to_country }}</div>
                  <div v-if="order.address_status === 'validated'"
                    class="text-[11px] font-semibold text-emerald-600 mt-1">{{ t('printCenterOrders.addressValidatedLabel') }}</div>
                  <div v-else-if="order.address_status === 'warning'"
                    class="text-[11px] font-semibold text-amber-600 mt-1"
                    :title="t('printCenterOrders.addressWarningTooltip')">
                    {{ t('printCenterOrders.addressWarningLabel') }}
                  </div>
                  <div v-else-if="order.address_status === 'failed'"
                    class="text-[11px] font-semibold text-red-600 mt-1"
                    :title="t('printCenterOrders.addressFailedTooltip')">
                    {{ t('printCenterOrders.addressFailedLabel') }}
                  </div>
                </div>
              </div>

              <!-- Shipping (requested + selected service) -->
              <div v-if="order.requested_service || order.selected_service_name" class="border-t border-card-border pt-1">
                <div class="flex items-center justify-between mb-0.5">
                  <span class="flex items-center gap-1 relative min-w-0">
                    <span class="text-xs text-text-muted truncate">
                      <template v-if="order.requested_service">
                        <span class="font-semibold uppercase tracking-wide">{{ t('printCenterOrders.reqShippingLabel') }}</span>
                        {{ formatRequestedService(order.requested_service) }}
                      </template>
                      <template v-else>
                        <span class="font-semibold uppercase tracking-wide">{{ t('printCenterOrders.shippingLabel') }}</span>
                      </template>
                    </span>
                    <button @click="toggleWeightInfo(order)" :title="t('printCenterOrders.checkWeightDimsTooltip')"
                      class="w-3.5 h-3.5 rounded-full border border-text-muted text-text-muted text-[9px] font-bold leading-none flex items-center justify-center hover:border-accent hover:text-accent transition">i</button>
                    <template v-if="weightInfoOrderId === order.id">
                      <div class="fixed inset-0 z-40" @click="weightInfoOrderId = null"></div>
                      <div @click.stop
                        class="absolute left-0 top-full mt-1 w-52 z-50 bg-white rounded-xl shadow-2xl border border-card-border p-3 space-y-1.5 normal-case">
                        <div class="text-[11px] font-semibold text-text-muted uppercase tracking-wide">{{ t('printCenterOrders.autoCatalogLabel') }}</div>
                        <div v-if="order.shipping_dims_auto" class="text-xs text-text-primary">
                          {{ t('printCenterOrders.weightDimsFormat', { weight: order.shipping_dims_auto.weight_oz, l: order.shipping_dims_auto.length, w: order.shipping_dims_auto.width, h: order.shipping_dims_auto.height }) }}
                        </div>
                        <div v-else class="text-xs text-text-muted">{{ t('printCenterOrders.notAvailableLabel') }}</div>
                        <template v-if="order.shipping_override">
                          <div class="border-t border-card-border pt-1.5 text-[11px] font-semibold text-text-muted uppercase tracking-wide">{{ t('printCenterOrders.manualOverrideLabel') }}</div>
                          <div class="text-xs text-text-primary">
                            {{ t('printCenterOrders.weightDimsFormat', { weight: order.shipping_override.weight_oz, l: order.shipping_override.length, w: order.shipping_override.width, h: order.shipping_override.height }) }}
                          </div>
                        </template>
                      </div>
                    </template>
                  </span>
                  <span v-if="order.label_provider"
                    :title="order.label_provider === 'shipstation' ? t('printCenterOrders.labelPurchasedShipStationTooltip') : t('printCenterOrders.labelPurchasedByeLabelTooltip')"
                    class="inline-flex items-center justify-center w-6 h-6 rounded-full text-white text-[13px] font-extrabold leading-none shrink-0"
                    :style="{ backgroundColor: order.label_provider === 'shipstation' ? '#00331b' : '#2aa1af' }">
                    {{ order.label_provider === 'shipstation' ? 'SH' : 'BL' }}
                  </span>
                </div>
                <div v-if="mainTab === 'new_orders' || (order.status === 'in_production' && !order.tracking_number)"
                  class="flex gap-1 mb-1.5">
                  <button v-for="c in SHIPPING_CATEGORIES" :key="c.value"
                    @click="changeShippingCategory(order, c.value)"
                    :disabled="categoryChangingId === order.id || order.shipping_category === c.value"
                    class="text-[11px] px-2 py-0.5 rounded-full border transition disabled:cursor-default"
                    :class="order.shipping_category === c.value
                      ? ['border-[#ffcf68] bg-[#ffcf68] text-black font-semibold', c.value !== 'standard' ? 'animate-pulse' : '']
                      : 'border-card-border text-text-muted hover:border-gray-300 hover:text-text-primary'"
                    :title="order.shipping_category === c.value ? '' : t('printCenterOrders.rushToShippingTooltip', { label: c.label })">
                    {{ c.label }}
                  </button>
                </div>
                <div v-if="order.selected_service_name" class="flex items-center justify-between gap-2 text-sm">
                  <span class="flex items-center gap-1.5 min-w-0">
                    <img v-if="carrierMeta(order.selected_carrier_code)" :src="carrierMeta(order.selected_carrier_code).logo"
                      @error="e => e.target.style.display='none'" class="w-7 h-7 object-contain shrink-0" />
                    <span class="text-text-primary font-semibold leading-snug truncate">{{ order.selected_service_name }}</span>
                  </span>
                  <span v-if="order.shipping_cost" class="text-emerald-600 font-bold shrink-0">${{ Number(order.shipping_cost).toFixed(2) }}</span>
                </div>
                <div v-else-if="categoryChangingId === order.id" class="text-text-muted text-xs italic">{{ t('printCenterOrders.pickingNewRateLabel') }}</div>
              </div>

              <!-- Tracking history (in_production / completed) — a voided label shows
                   struck through, with whatever replaced it (if anything yet) below it -->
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
                  <button v-if="a.tracking_number" @click="copyTrackingNumber(a.tracking_number, $event)" :title="t('printCenterOrders.copyTrackingTooltip')"
                    class="shrink-0 text-text-muted hover:text-accent transition">
                    <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <rect x="9" y="9" width="12" height="12" rx="1.5" /><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1" />
                    </svg>
                  </button>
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
                <button @click="copyTrackingNumber(order.tracking_number, $event)" :title="t('printCenterOrders.copyTrackingTooltip')"
                  class="shrink-0 text-text-muted hover:text-accent transition">
                  <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="9" y="9" width="12" height="12" rx="1.5" /><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1" />
                  </svg>
                </button>
              </div>

              <!-- Shipment tracking status + Claimed/Voided marker (Completed tab only) —
                   see the stuck-shipment detection feature in apps.shipping.shipment_tracking.
                   Mark Claimed/Voided/Undo live in the ⋮ actions menu, not inline here. -->
              <div v-if="mainTab === 'completed' && order.tracking_number"
                class="border-t border-card-border pt-1 flex items-center justify-between gap-2">
                <span v-if="order.shipment_status" class="inline-flex items-center gap-1 text-[11px] font-semibold"
                  :class="SHIPMENT_STATUS_BADGE_CLASS[order.shipment_status]">
                  <img v-if="SHIPMENT_STATUS_ICON[order.shipment_status]" :src="SHIPMENT_STATUS_ICON[order.shipment_status]"
                    class="w-3.5 h-3.5 shrink-0" />
                  {{ shipmentStatusLabel(order.shipment_status) }}
                </span>
                <span v-else class="text-[11px] text-text-muted italic">{{ t('printCenterOrders.shipmentStatusPending') }}</span>

                <span v-if="order.shipment_resolution" class="text-[11px] font-semibold"
                  :class="order.shipment_resolution === 'voided' ? 'text-red-500' : 'text-sky-600'">
                  {{ order.shipment_resolution === 'voided' ? t('printCenterOrders.resolutionVoided') : t('printCenterOrders.resolutionClaimed') }}
                </span>
              </div>

              <!-- After a void: compact prompt — both actions open their own modal -->
              <div v-if="order.status === 'in_production' && !order.tracking_number && order.label_attempts?.some(a => a.status === 'voided')"
                class="border-t border-card-border pt-1">
                <div class="text-[11px] font-semibold text-amber-600 uppercase tracking-wide mb-1">{{ t('printCenterOrders.needsNewLabelHeader') }}</div>
                <div class="flex gap-1.5">
                  <button @click="openCancelModal(order)"
                    class="flex-1 whitespace-nowrap text-xs font-semibold text-red-600 border border-red-200 rounded-lg px-2.5 py-1 hover:bg-red-50 transition">
                    {{ t('printCenterOrders.cancelOrderButton') }}
                  </button>
                  <button @click="openBuyLabelModal(order)" class="flex-1 whitespace-nowrap btn-primary text-xs py-1">
                    {{ t('printCenterOrders.buyNewLabelButton') }}
                  </button>
                </div>
              </div>

            </div><!-- /shipping column -->

          </div><!-- /body -->
        </div><!-- /order card -->
      </div><!-- /group -->
    </template>

    <!-- Pagination -->
    <div v-if="!loading && totalPages > 1" class="flex items-center justify-center gap-2 pt-2">
      <button @click="goPage(page - 1)" :disabled="page === 1"
        class="px-3 py-1.5 rounded border border-card-border text-sm disabled:opacity-40 hover:bg-sidebar-bg transition">
        {{ t('printCenterOrders.prevButton') }}
      </button>
      <span class="text-sm text-text-secondary">{{ page }} / {{ totalPages }}</span>
      <button @click="goPage(page + 1)" :disabled="page >= totalPages"
        class="px-3 py-1.5 rounded border border-card-border text-sm disabled:opacity-40 hover:bg-sidebar-bg transition">
        {{ t('printCenterOrders.nextButton') }}
      </button>
    </div>

    <!-- Copy-to-clipboard toast — fixed at the click point, outside every
         card's overflow-hidden boundary -->
    <Teleport to="body">
      <div v-if="copyToast.visible" :style="{ left: copyToast.x + 'px', top: (copyToast.y - 40) + 'px' }"
        class="fixed z-[100] -translate-x-1/2 text-[11px] font-semibold text-emerald-600 bg-white px-2 py-1 rounded shadow-lg border border-emerald-200 whitespace-nowrap pointer-events-none">
        {{ copyToast.text }}
      </div>
    </Teleport>

    <!-- Image lightbox -->
    <div v-if="zoomedImage" @click="zoomedImage = ''"
      class="fixed inset-0 z-50 bg-black/70 flex items-center justify-center cursor-zoom-out p-8">
      <img :src="zoomedImage" :class="zoomedImageKind === 'design' ? 'max-w-5xl max-h-[90vh]' : 'max-w-full max-h-full'"
        class="rounded-lg shadow-2xl" />
    </div>

    <!-- Name-the-batch modal -->
    <div v-if="batchNameModal" class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      @click.self="batchCreating || (batchNameModal = false)">
      <div class="bg-white rounded-xl shadow-2xl w-full max-w-sm p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="font-semibold text-base">{{ t('printCenterOrders.createBatchModalTitle') }}</h2>
          <button @click="batchSettingsOpen = !batchSettingsOpen" :title="t('printCenterOrders.batchDefaultsLabel')"
            class="text-text-muted hover:text-text-primary text-sm">⚙</button>
        </div>
        <p class="text-sm text-text-secondary">
          {{ selectedOrders.length === 1 ? t('printCenterOrders.ordersSelectedSingular', { count: selectedOrders.length }) : t('printCenterOrders.ordersSelectedPlural', { count: selectedOrders.length }) }}
        </p>

        <div v-if="batchSettingsOpen" class="rounded-lg bg-sidebar-bg p-3 space-y-2">
          <div class="text-xs font-medium text-text-secondary">{{ t('printCenterOrders.batchDefaultsLabel') }}</div>
          <div class="flex items-center gap-2">
            <label class="text-xs text-text-secondary">{{ t('printCenterOrders.sheetLengthModalLabel') }}</label>
            <select v-model="batchSheetLength" class="rounded-lg border border-card-border px-2 py-1 text-sm">
              <option v-for="l in SHEET_LENGTH_OPTIONS" :key="l" :value="l">{{ l }}"</option>
            </select>
            <button @click="saveBatchDefaults" :disabled="savingBatchDefaults"
              class="text-xs text-accent hover:underline font-medium">
              {{ savingBatchDefaults ? t('common.saving') : t('printCenterOrders.saveAsDefaultButton') }}
            </button>
          </div>
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('printCenterOrders.layoutLabel') }}</label>
            <select v-model="batchLayoutMode" class="w-full rounded-lg border border-card-border px-2 py-1 text-sm">
              <option v-for="m in LAYOUT_MODE_OPTIONS" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
          </div>
        </div>

        <div>
          <label class="text-xs text-text-secondary block mb-1">{{ t('printCenterOrders.batchNameLabel') }}</label>
          <input v-model="batchName" type="text" :placeholder="t('printCenterOrders.batchNamePlaceholder')"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" autofocus
            @keyup.enter="createBatchAndProcess" />
        </div>
        <div v-if="batchCreateError" class="text-sm text-red-600">{{ batchCreateError }}</div>
        <div class="flex gap-2">
          <button @click="batchNameModal = false" :disabled="batchCreating" class="btn-secondary flex-1 text-sm">
            {{ t('common.cancel') }}
          </button>
          <button @click="createBatchAndProcess" :disabled="batchCreating" class="btn-primary flex-1 text-sm">
            {{ batchCreating ? t('printCenterOrders.creatingEllipsisLabel') : t('printCenterOrders.createAndProcessButton') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Void label modal — stays open through the API call; only the explicit
         Close/Done button at the end dismisses it, so a rejected void can
         never be mistaken for a success. -->
    <div v-if="voidModalOrder" class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      @click.self="voidModalState !== 'loading' && closeVoidModal()">
      <div class="bg-white rounded-xl shadow-2xl w-full max-w-sm p-5 space-y-4">
        <h2 class="font-semibold text-base">{{ t('printCenterOrders.voidShippingLabelTitle') }}</h2>

        <template v-if="voidModalState === 'confirm'">
          <p class="text-sm text-text-secondary">
            {{ t('printCenterOrders.voidLabelConfirmMessagePrefix') }} <strong>{{ voidModalOrder.external_order_number }}</strong>
            {{ t('printCenterOrders.voidLabelConfirmMessageSuffix') }}
          </p>
          <div class="rounded-lg bg-sidebar-bg p-3 flex items-center justify-between text-sm">
            <span class="text-text-secondary">{{ t('printCenterOrders.willBeRefundedLabel') }}</span>
            <span class="font-bold text-emerald-600">${{ Number(voidModalOrder.shipping_cost || 0).toFixed(2) }}</span>
          </div>
          <div class="flex gap-2">
            <button @click="closeVoidModal" class="btn-secondary flex-1 text-sm">{{ t('common.cancel') }}</button>
            <button @click="confirmVoid" class="flex-1 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg px-3 py-2 transition">
              {{ t('printCenterOrders.voidLabelButton') }}
            </button>
          </div>
        </template>

        <template v-else-if="voidModalState === 'loading'">
          <p class="text-sm text-text-secondary">{{ t('printCenterOrders.contactingCarrierLabel') }}</p>
          <div class="flex justify-center py-2">
            <div class="w-6 h-6 border-2 border-accent border-t-transparent rounded-full animate-spin"></div>
          </div>
        </template>

        <template v-else-if="voidModalState === 'success'">
          <p class="text-sm text-emerald-700">✓ {{ voidModalMessage }}</p>
          <p class="text-sm text-text-secondary">{{ t('printCenterOrders.whatToDoNowLabel') }}</p>
          <div class="flex gap-2">
            <button @click="proceedToCancelFromVoid"
              class="flex-1 text-sm font-semibold text-red-600 border border-red-200 rounded-lg px-3 py-2 hover:bg-red-50 transition">
              {{ t('printCenterOrders.cancelOrderButton') }}
            </button>
            <button @click="proceedToBuyLabelFromVoid" class="flex-1 btn-primary text-sm">
              {{ t('printCenterOrders.buyNewLabelButton') }}
            </button>
          </div>
          <button @click="closeVoidModal" class="text-xs text-text-muted hover:underline w-full text-center">
            {{ t('printCenterOrders.decideLaterButton') }}
          </button>
        </template>

        <template v-else>
          <p class="text-sm text-red-600">{{ voidModalMessage }}</p>
          <button @click="closeVoidModal" class="btn-secondary w-full text-sm">{{ t('common.close') }}</button>
        </template>
      </div>
    </div>

    <!-- Cancel-order modal — itemized breakdown, shipping already refunded by the void step -->
    <div v-if="cancelModalOrder" class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      @click.self="cancelModalState !== 'loading' && closeCancelModal()">
      <div class="bg-white rounded-xl shadow-2xl w-full max-w-sm p-5 space-y-4">
        <h2 class="font-semibold text-base">{{ t('printCenterOrders.cancelOrderButton') }}</h2>

        <template v-if="cancelModalState === 'confirm'">
          <p class="text-sm text-text-secondary">
            {{ t('printCenterOrders.cancelOrderConfirmMessagePrefix') }} <strong>{{ cancelModalOrder.external_order_number }}</strong> {{ t('printCenterOrders.cancelOrderConfirmMessageSuffix') }}
          </p>
          <div class="rounded-lg bg-sidebar-bg p-3 space-y-1.5 text-sm">
            <div class="flex items-center justify-between">
              <span class="text-text-secondary">{{ t('printCenterOrders.itemCostLabel') }}</span>
              <span class="font-semibold text-text-primary">${{ Number(cancelModalOrder.item_cost || 0).toFixed(2) }}</span>
            </div>
            <div v-if="Number(cancelModalOrder.extra_print_area_fee) > 0" class="flex items-center justify-between">
              <span class="text-text-secondary">{{ t('printCenterOrders.extraPrintAreaLabel') }}</span>
              <span class="font-semibold text-text-primary">${{ Number(cancelModalOrder.extra_print_area_fee).toFixed(2) }}</span>
            </div>
            <div class="flex items-center justify-between text-text-muted text-xs">
              <span>{{ t('printCenterOrders.shippingLabel') }}</span>
              <span>{{ t('printCenterOrders.alreadyRefundedLabel') }}</span>
            </div>
            <div class="border-t border-card-border pt-1.5 flex items-center justify-between font-bold">
              <span class="text-text-primary">{{ t('printCenterOrders.totalRefundNowLabel') }}</span>
              <span class="text-emerald-600">
                ${{ (Number(cancelModalOrder.item_cost || 0) + Number(cancelModalOrder.extra_print_area_fee || 0)).toFixed(2) }}
              </span>
            </div>
          </div>
          <div class="flex gap-2">
            <button @click="closeCancelModal" class="btn-secondary flex-1 text-sm">{{ t('printCenterOrders.backButton') }}</button>
            <button @click="confirmCancel" class="flex-1 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg px-3 py-2 transition">
              {{ t('printCenterOrders.confirmCancelButton') }}
            </button>
          </div>
        </template>

        <template v-else-if="cancelModalState === 'loading'">
          <p class="text-sm text-text-secondary">{{ t('printCenterOrders.cancellingOrderLabel') }}</p>
          <div class="flex justify-center py-2">
            <div class="w-6 h-6 border-2 border-accent border-t-transparent rounded-full animate-spin"></div>
          </div>
        </template>

        <template v-else-if="cancelModalState === 'success'">
          <p class="text-sm text-emerald-700">✓ {{ cancelModalMessage }}</p>
          <button @click="closeCancelModal" class="btn-primary w-full text-sm">{{ t('printCenterOrders.doneButton') }}</button>
        </template>

        <template v-else>
          <p class="text-sm text-red-600">{{ cancelModalMessage }}</p>
          <button @click="closeCancelModal" class="btn-secondary w-full text-sm">{{ t('common.close') }}</button>
        </template>
      </div>
    </div>

    <!-- Buy New Label modal — address/weight/category live here, not on the card -->
    <div v-if="buyLabelModalOrder" class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div class="bg-white rounded-xl shadow-2xl w-full max-w-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto">
        <div class="flex items-center justify-between">
          <h2 class="font-semibold text-base">{{ t('printCenterOrders.buyNewLabelModalTitle', { orderNumber: buyLabelModalOrder.external_order_number }) }}</h2>
          <button @click="closeBuyLabelModal" class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
        </div>

        <div class="flex gap-3 items-stretch">
          <div class="flex-1 min-w-0 space-y-1.5">
            <div class="text-[11px] font-semibold text-text-muted uppercase tracking-wide">{{ t('printCenterOrders.shipToModalLabel') }}</div>
            <input v-model="addressForm.ship_to_name" :placeholder="t('printCenterOrders.fullNamePlaceholder')" class="w-full rounded-lg px-2.5 py-1.5 text-sm border"
              :class="addressForm.ship_to_name ? 'border-card-border' : 'border-red-400'" />
            <input v-model="addressForm.ship_to_company" :placeholder="t('printCenterOrders.companyOptionalPlaceholder')" class="w-full rounded-lg border border-card-border px-2.5 py-1.5 text-sm" />
            <input v-model="addressForm.ship_to_address1" :placeholder="t('printCenterOrders.addressLine1Placeholder')" class="w-full rounded-lg px-2.5 py-1.5 text-sm border"
              :class="addressForm.ship_to_address1 ? 'border-card-border' : 'border-red-400'" />
            <input v-model="addressForm.ship_to_address2" :placeholder="t('printCenterOrders.addressLine2Placeholder')" class="w-full rounded-lg border border-card-border px-2.5 py-1.5 text-sm" />
            <div class="flex gap-1.5">
              <input v-model="addressForm.ship_to_city" :placeholder="t('printCenterOrders.cityPlaceholder')" class="w-1/2 rounded-lg px-2.5 py-1.5 text-sm border"
                :class="addressForm.ship_to_city ? 'border-card-border' : 'border-red-400'" />
              <input v-model="addressForm.ship_to_state" :placeholder="t('printCenterOrders.statePlaceholder')" class="w-1/4 rounded-lg px-2.5 py-1.5 text-sm border"
                :class="addressForm.ship_to_state ? 'border-card-border' : 'border-red-400'" />
              <input v-model="addressForm.ship_to_postal_code" :placeholder="t('printCenterOrders.zipPlaceholder')" class="w-1/4 rounded-lg px-2.5 py-1.5 text-sm border"
                :class="addressForm.ship_to_postal_code ? 'border-card-border' : 'border-red-400'" />
            </div>
            <input v-model="addressForm.ship_to_phone" :placeholder="t('printCenterOrders.phonePlaceholder')" class="w-full rounded-lg border border-card-border px-2.5 py-1.5 text-sm" />
            <div v-if="addressError[buyLabelModalOrder.id]" class="text-xs text-red-600">{{ addressError[buyLabelModalOrder.id] }}</div>
          </div>

          <div class="w-[19.8rem] shrink-0 bg-sidebar-bg border border-card-border rounded-xl p-4 flex flex-col">
            <div class="text-[11px] font-semibold text-text-muted uppercase tracking-wide mb-1.5">{{ t('printCenterOrders.speedUpLabel') }}</div>
            <div class="text-xs text-text-muted mb-2">{{ t('printCenterOrders.copyPasteHint') }}</div>
            <textarea v-model="pasteAddressText" @paste="onAddressPaste" rows="6"
              :placeholder="t('printCenterOrders.pasteHerePlaceholder')"
              class="flex-1 w-full rounded-lg border border-dashed border-card-border px-2.5 py-1.5 text-xs text-text-muted bg-white focus:outline-none focus:border-accent resize-none"></textarea>
          </div>
        </div>

        <div class="border-t border-card-border pt-3">
          <div class="flex gap-3">
            <div class="flex-1 min-w-0 space-y-1.5">
              <div class="text-[11px] font-semibold text-text-muted uppercase tracking-wide">{{ t('printCenterOrders.weightDimensionsLabel') }}</div>
              <input v-model="weightForm.weight_oz" :placeholder="t('printCenterOrders.weightOzPlaceholder')" class="w-full rounded-lg border border-card-border px-2.5 py-1.5 text-sm" />
              <div class="flex gap-1.5">
                <input v-model="weightForm.length" :placeholder="t('printCenterOrders.lengthInPlaceholder')" class="w-1/3 rounded-lg border border-card-border px-2.5 py-1.5 text-sm" />
                <input v-model="weightForm.width"  :placeholder="t('printCenterOrders.widthInPlaceholder')" class="w-1/3 rounded-lg border border-card-border px-2.5 py-1.5 text-sm" />
                <input v-model="weightForm.height" :placeholder="t('printCenterOrders.heightInPlaceholder')" class="w-1/3 rounded-lg border border-card-border px-2.5 py-1.5 text-sm" />
              </div>
              <div v-if="weightError[buyLabelModalOrder.id]" class="text-xs text-red-600">{{ weightError[buyLabelModalOrder.id] }}</div>
            </div>
            <div class="w-[19.8rem] shrink-0"></div>
          </div>
        </div>

        <div class="border-t border-card-border pt-3">
          <div class="flex gap-3">
            <div class="flex-1 min-w-0 space-y-1.5">
              <div class="text-[11px] font-semibold text-text-muted uppercase tracking-wide">{{ t('printCenterOrders.shippingSpeedLabel') }}</div>
              <div class="flex gap-1">
                <button v-for="c in SHIPPING_CATEGORIES" :key="c.value"
                  @click="buyLabelCategoryForm = c.value"
                  :disabled="rateRefreshing[buyLabelModalOrder.id]"
                  class="text-xs px-2.5 py-1 rounded-full border transition disabled:cursor-default disabled:opacity-50"
                  :class="buyLabelCategoryForm === c.value
                    ? 'border-accent bg-accent/10 text-accent font-semibold'
                    : 'border-card-border text-text-muted hover:border-gray-300 hover:text-text-primary'">
                  {{ c.label }}
                </button>
              </div>
              <div v-if="buyLabelModalOrder.selected_service_name && !rateRefreshing[buyLabelModalOrder.id]
                && buyLabelCategoryForm === buyLabelModalOrder.shipping_category"
                class="flex items-center justify-between text-sm pt-1">
                <span class="flex items-center gap-1.5 min-w-0">
                  <img v-if="carrierMeta(buyLabelModalOrder.selected_carrier_code)" :src="carrierMeta(buyLabelModalOrder.selected_carrier_code).logo"
                    @error="e => e.target.style.display='none'" class="w-7 h-7 object-contain shrink-0" />
                  <span class="font-semibold text-text-primary truncate">{{ buyLabelModalOrder.selected_service_name }}</span>
                </span>
                <span v-if="buyLabelModalOrder.shipping_cost" class="text-emerald-600 font-bold shrink-0">${{ Number(buyLabelModalOrder.shipping_cost).toFixed(2) }}</span>
              </div>
              <div v-else-if="rateRefreshing[buyLabelModalOrder.id]"
                class="text-text-muted text-xs italic">{{ t('printCenterOrders.pickingNewRateLabel') }}</div>
              <div v-else class="text-text-muted text-xs italic">{{ t('printCenterOrders.noRateYetHint') }}</div>
            </div>
            <div class="w-[19.8rem] shrink-0"></div>
          </div>
        </div>

        <div v-if="buyLabelError[buyLabelModalOrder.id]" class="text-xs text-red-600">{{ buyLabelError[buyLabelModalOrder.id] }}</div>
        <div class="flex gap-2 pt-1">
          <button @click="closeBuyLabelModal" class="btn-secondary flex-1 text-sm">{{ t('common.close') }}</button>
          <button @click="fetchRate(buyLabelModalOrder)"
            :disabled="addressSaving || weightSaving || rateRefreshing[buyLabelModalOrder.id] || !canGetRate(buyLabelModalOrder)"
            class="flex-1 btn-secondary text-sm disabled:opacity-50">
            {{ (addressSaving || weightSaving || rateRefreshing[buyLabelModalOrder.id]) ? t('printCenterOrders.fetchingEllipsisLabel') : t('printCenterOrders.getRateButton') }}
          </button>
          <button @click="buyLabel(buyLabelModalOrder)"
            :disabled="!canBuyLabel(buyLabelModalOrder)"
            :class="canBuyLabel(buyLabelModalOrder)
              ? 'btn-primary'
              : 'btn bg-gray-200 text-gray-400 cursor-not-allowed hover:bg-gray-200'"
            class="flex-1 text-sm">
            {{ buyLabelLoadingId === buyLabelModalOrder.id ? t('printCenterOrders.buyingEllipsisLabel') : t('printCenterOrders.buyLabelButton') }}
          </button>
        </div>
      </div>
    </div>

  </div>

  <!-- ── Per-order actions menu (⋮) ───────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="actionsMenuOrder">
      <div class="fixed inset-0 z-40" @click="actionsMenuOrder = null"></div>
      <div class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border overflow-hidden py-1"
        :style="actionsMenuStyle">
        <button v-if="actionsMenuOrder.label_void_eligible"
          @click="openVoidModal(actionsMenuOrder); actionsMenuOrder = null"
          class="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-red-600 hover:bg-red-50 transition">
          {{ t('printCenterOrders.voidLabelButton') }}
        </button>
        <template v-if="!actionsMenuOrder.shipment_resolution && actionsMenuOrder.shipment_claim_or_void_eligible">
          <button @click="markShipmentResolution(actionsMenuOrder, 'claimed'); actionsMenuOrder = null"
            class="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-sky-600 hover:bg-sky-50 transition">
            {{ t('printCenterOrders.markClaimedButton') }}
          </button>
          <button @click="markShipmentResolution(actionsMenuOrder, 'voided'); actionsMenuOrder = null"
            class="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-red-600 hover:bg-red-50 transition">
            {{ t('printCenterOrders.markVoidedButton') }}
          </button>
        </template>
        <button v-if="actionsMenuOrder.shipment_resolution"
          @click="undoShipmentResolution(actionsMenuOrder); actionsMenuOrder = null"
          class="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-text-secondary hover:bg-sidebar-bg transition">
          {{ t('printCenterOrders.clearResolutionMenuLabel') }}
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
</template>
