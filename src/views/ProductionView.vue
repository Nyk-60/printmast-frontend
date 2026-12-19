<script setup>
import { ref, reactive, onMounted, onUnmounted, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { productionApi, ordersApi } from '@/api/endpoints'
import { confirmDialog } from '@/composables/useConfirm'
import { showToast } from '@/composables/useToast'
import { useDateRangeFilter, DATE_PRESETS } from '@/composables/useDateRangeFilter'
import iconDesign from '@/assets/icons/file-design.png'
import iconLabels from '@/assets/icons/file-labels.png'

const { t } = useI18n()

// ── State ─────────────────────────────────────────────────────────────────────

const batches      = ref([])
const loading      = ref(true)
const error        = ref('')

// Open (still needs attention/action) vs closed (the PC marked it Completed).
const batchMainTab = ref('open')
const openBatches = computed(() => batches.value.filter(b => b.status !== 'completed'))
const closedBatches = computed(() => batches.value.filter(b => b.status === 'completed'))

// Completed-tab-only search + date filter — client-side, since the full
// batch list is already loaded. completed_at (set the moment the batch is
// marked Completed) is what "newest" means here, not created_at (when the
// batch was first made, which can be long before it actually finished) — a
// batch from before this field existed falls back to created_at.
const completedSearch = ref('')
const completedDateFilter = useDateRangeFilter('all')
function _batchSortTime(b) { return b.completed_at || b.created_at }
const filteredClosedBatches = computed(() => {
  const q = completedSearch.value.trim().toLowerCase()
  const { from, to } = completedDateFilter.range.value
  return closedBatches.value
    .filter(b => {
      if (q) {
        const haystack = [b.name || '', `#${b.id}`, ...(b.batch_orders || []).map(bo => bo.order_number || '')]
          .join(' ').toLowerCase()
        if (!haystack.includes(q)) return false
      }
      const day = (_batchSortTime(b) || '').slice(0, 10)
      if (from && day && day < from) return false
      if (to && day && day > to) return false
      return true
    })
    .slice()
    .sort((a, b) => new Date(_batchSortTime(b)) - new Date(_batchSortTime(a)))
})
const visibleBatches = computed(() => batchMainTab.value === 'open' ? openBatches.value : filteredClosedBatches.value)

// Secondary timezone shown next to each batch's created-at date (e.g. a US
// print center with staff working from Turkey) — a live display preference,
// re-applies to every batch (old and new) the moment it's changed.
// locale drives the month-name/format language — matched to the region
// picked, not the viewing browser's own language (so "Turkey" always reads
// in Turkish, "US ..." always in English, regardless of who's looking).
const SECONDARY_TIMEZONE_CHOICES = computed(() => [
  { value: '', label: t('production.tzNone'), locale: 'en-US' },
  { value: 'America/New_York', label: t('production.tzUsEastern'), locale: 'en-US' },
  { value: 'America/Chicago', label: t('production.tzUsCentral'), locale: 'en-US' },
  { value: 'America/Denver', label: t('production.tzUsMountain'), locale: 'en-US' },
  { value: 'America/Los_Angeles', label: t('production.tzUsPacific'), locale: 'en-US' },
  { value: 'Europe/London', label: t('production.tzUk'), locale: 'en-GB' },
  { value: 'Europe/Istanbul', label: t('production.tzTurkey'), locale: 'tr-TR' },
  { value: 'Europe/Berlin', label: t('production.tzCentralEurope'), locale: 'en-US' },
  { value: 'Asia/Dubai', label: t('production.tzUae'), locale: 'en-US' },
  { value: 'Asia/Karachi', label: t('production.tzPakistan'), locale: 'en-US' },
  { value: 'Asia/Kolkata', label: t('production.tzIndia'), locale: 'en-US' },
  { value: 'Asia/Dhaka', label: t('production.tzBangladesh'), locale: 'en-US' },
  { value: 'Asia/Manila', label: t('production.tzPhilippines'), locale: 'en-US' },
  { value: 'Asia/Shanghai', label: t('production.tzChina'), locale: 'en-US' },
])
const secondaryTimezone = ref('')
const savingTimezone = ref(false)
const timezoneSettingsOpen = ref(false)

async function loadSecondaryTimezone() {
  try {
    const { data } = await productionApi.getBatchDefaults()
    secondaryTimezone.value = data.secondary_timezone || ''
  } catch { /* keep blank */ }
}

async function saveSecondaryTimezone() {
  savingTimezone.value = true
  try {
    await productionApi.saveBatchDefaults({ secondary_timezone: secondaryTimezone.value })
    showToast(t('production.timezoneSaved'))
    timezoneSettingsOpen.value = false
  } catch {
    error.value = t('production.failedToSaveTimezone')
  } finally {
    savingTimezone.value = false
  }
}

// The print center's own base timezone — NOT the viewing browser's local
// time (a PC team member viewing from Turkey must still see the PC's own
// Chicago time here, matching apps.shipping.tasks.SHIPSTATION_ACCOUNT_TZ).
const PC_LOCAL_TIMEZONE = 'America/Chicago'

function formatLocal(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-US', {
    timeZone: PC_LOCAL_TIMEZONE,
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

function formatSecondary(iso) {
  if (!iso || !secondaryTimezone.value) return ''
  const locale = SECONDARY_TIMEZONE_CHOICES.value.find(tz => tz.value === secondaryTimezone.value)?.locale || 'en-US'
  try {
    return new Date(iso).toLocaleString(locale, {
      timeZone: secondaryTimezone.value,
      year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    })
  } catch { return '' }
}

// Attention tags (PC-side, picked when bouncing an order back to Ready for
// Print unresolved — separate from the sub-user's own OrderTag).
const attentionTags = ref([])
const newTagName    = ref('')
const newTagColor   = ref('#ef4444')
const tagPickerForBo = ref(null)   // which order's picker is open, or null
const pendingAttentionTagId = ref(null)

// Batch card's own Orders table — collapsed by default, one toggle per batch.
const expandedOrdersBatchIds = ref(new Set())
function toggleOrdersExpanded(batchId) {
  const s = new Set(expandedOrdersBatchIds.value)
  if (s.has(batchId)) s.delete(batchId)
  else s.add(batchId)
  expandedOrdersBatchIds.value = s
}

async function loadAttentionTags() {
  try {
    const { data } = await productionApi.listAttentionTags()
    attentionTags.value = data
  } catch { /* non-critical */ }
}

async function createAttentionTag() {
  if (!newTagName.value.trim()) return
  try {
    const { data } = await productionApi.createAttentionTag({ name: newTagName.value.trim(), color: newTagColor.value })
    attentionTags.value.push(data)
    pendingAttentionTagId.value = data.id
    newTagName.value = ''
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('production.failedToCreateTag')
  }
}

// ── Load data ─────────────────────────────────────────────────────────────────

async function loadAll() {
  loading.value = true
  error.value   = ''
  try {
    const { data } = await productionApi.batches()
    batches.value = data
  } catch {
    error.value = t('production.failedToLoadData')
  } finally {
    loading.value = false
  }
  loadAttentionTags()
}

// Quietly refresh while something is running in the background (labels being bought,
// sheets being built) so progress and problems show up without reloading the page.
const RUNNING = ['pending', 'labeling', 'processing']
let pollTimer = null

async function refreshRunning() {
  if (!batches.value.some(b => RUNNING.includes(b.status))) return
  try {
    const { data } = await productionApi.batches()
    batches.value = data
  } catch { /* transient — try again on the next tick */ }
}

onMounted(() => {
  loadAll()
  loadSecondaryTimezone()
  pollTimer = setInterval(refreshRunning, 4000)
})
onUnmounted(() => clearInterval(pollTimer))

// ── Complete batch ────────────────────────────────────────────────────────────

const completingId = ref(null)

async function completeBatch(batch) {
  if (!(await confirmDialog(t('production.confirmCompleteBatchMessage')))) return
  completingId.value = batch.id
  error.value        = ''
  try {
    await productionApi.completeBatch(batch.id)
    showToast(t('production.batchCompleted'))
    loadAll()
  } catch {
    error.value = t('production.failedToCompleteBatch')
  } finally {
    completingId.value = null
  }
}

// ── Recovery actions ──────────────────────────────────────────────────────────

const actionBusy = ref('')

async function refreshList() {
  const { data } = await productionApi.batches()
  batches.value = data
}

async function runBatchAction(batch, action, confirmText, payload = {}) {
  if (confirmText && !(await confirmDialog(confirmText))) return
  actionBusy.value = action
  error.value      = ''
  try {
    await productionApi.batchAction(batch.id, action, payload)
    await refreshList()
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('common.actionFailed')
  } finally {
    actionBusy.value = ''
  }
}

async function rebuildWithLongerSheet(batch) {
  const input = window.prompt(t('production.retryWithSheetLengthPrompt'), String(Number(batch.sheet_length_inches || 200) + 50))
  if (!input) return
  const max_sheet_length = parseInt(input, 10)
  if (!max_sheet_length || max_sheet_length <= 0) return
  await runBatchAction(batch, 'rebuild', '', { max_sheet_length })
}

const downloadingZip = ref(false)

async function downloadBatchZip(batch) {
  downloadingZip.value = true
  try {
    const { data } = await productionApi.downloadAll(batch.id)
    const url  = URL.createObjectURL(new Blob([data], { type: 'application/zip' }))
    const link = document.createElement('a')
    link.href     = url
    link.download = `batch_${batch.id}.zip`
    link.click()
    URL.revokeObjectURL(url)
  } catch {
    error.value = t('production.downloadFailed')
  } finally {
    downloadingZip.value = false
  }
}

async function runOrderAction(batch, bo, action, confirmText, payload = {}) {
  if (confirmText && !(await confirmDialog(confirmText))) return
  actionBusy.value = `${action}-${bo.order}`
  error.value      = ''
  try {
    await productionApi.orderAction(batch.id, bo.order, action, payload)
    tagPickerForBo.value = null
    pendingAttentionTagId.value = null
    await refreshList()
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('common.actionFailed')
  } finally {
    actionBusy.value = ''
  }
}

async function removeOrderWithTag(batch, bo) {
  const msg = bo.label_status === 'layout_failed'
    ? t('production.confirmRemoveOrderLabelVoided')
    : t('production.confirmRemoveOrderSimple')
  if (!(await confirmDialog(msg))) return
  await runOrderAction(batch, bo, 'remove', '', { attention_tag_id: pendingAttentionTagId.value })
}

const LABEL_BADGE = {
  pending:       'bg-gray-100 text-gray-600',
  labeled:       'bg-emerald-100 text-emerald-800',
  failed:        'bg-red-100 text-red-700',
  needs_review:  'bg-amber-100 text-amber-800',
  layout_failed: 'bg-orange-100 text-orange-700',
  removed:       'bg-gray-100 text-gray-400 line-through',
}
const LABEL_TEXT = computed(() => ({
  pending: t('production.labelWaiting'), labeled: t('production.labelLabeled'), failed: t('production.labelFailed'), needs_review: t('production.labelNeedsReview'),
  layout_failed: t('production.labelLayoutIssue'), removed: t('production.labelRemoved'),
}))
const KIND_HINT = computed(() => ({
  data:      t('production.kindHintData'),
  account:   t('production.kindHintAccount'),
  transient: t('production.kindHintTransient'),
  ambiguous: t('production.kindHintAmbiguous'),
  other:     t('production.kindHintOther'),
}))

function unresolvedOrders(batch) {
  return (batch.batch_orders ?? []).filter(bo => ['failed', 'needs_review', 'layout_failed'].includes(bo.label_status))
}

// ── Replace design (layout-failed order) ──────────────────────────────────────

const replacingDesignId = ref('')
const designFileInputs = {}

async function replaceDesign(batch, bo, designId, fileInputEl) {
  const file = fileInputEl.files?.[0]
  if (!file) return
  const formData = new FormData()
  formData.append('design_id', designId)
  formData.append('file', file)
  replacingDesignId.value = `${bo.id}-${designId}`
  error.value = ''
  try {
    await productionApi.replaceDesign(batch.id, bo.order, formData)
    fileInputEl.value = ''
    await refreshList()
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('production.failedToReplaceDesign')
  } finally {
    replacingDesignId.value = ''
  }
}

function slipFor(batch, sheetNumber) {
  return (batch.slip_pdfs ?? []).find(s => s.sheet_number === sheetNumber)
}

function standaloneSlips(batch) {
  return (batch.slip_pdfs ?? []).filter(s => !s.sheet_number)
}

// ── Address fix modal ─────────────────────────────────────────────────────────

const addrModal  = ref(false)
const addrTarget = ref(null)
const addrBatch  = ref(null)
const addrForm   = reactive({
  ship_to_name: '', ship_to_company: '', ship_to_address1: '', ship_to_address2: '',
  ship_to_city: '', ship_to_state: '', ship_to_postal_code: '', ship_to_country: 'US',
})
const addrSaving = ref(false)
const addrError  = ref('')

function openAddress(batch, bo) {
  addrTarget.value = bo
  addrBatch.value  = batch
  Object.assign(addrForm, bo.ship_to)
  addrError.value = ''
  addrModal.value = true
}

async function saveAddress(retryAfter) {
  addrSaving.value = true
  addrError.value  = ''
  try {
    await ordersApi.pcUpdateAddress(addrTarget.value.order, { ...addrForm })
    addrModal.value = false
    if (retryAfter && addrTarget.value.label_status === 'failed' && addrBatch.value) {
      await runOrderAction(addrBatch.value, addrTarget.value, 'retry')
    } else {
      await refreshList()
    }
  } catch (e) {
    const d = e?.response?.data
    addrError.value = d?.detail ?? Object.values(d ?? {})[0]?.[0] ?? t('production.failedToSaveAddress')
  } finally {
    addrSaving.value = false
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const STATUS_BADGE = {
  pending:         'bg-amber-100 text-amber-800',
  labeling:        'bg-blue-100 text-blue-800',
  needs_attention: 'bg-red-100 text-red-700',
  processing:      'bg-blue-100 text-blue-800',
  ready:           'bg-emerald-100 text-emerald-800',
  completed:       'bg-gray-100 text-gray-600',
  failed:          'bg-red-100 text-red-700',
  error:           'bg-red-100 text-red-700',
}
const STATUS_LABEL = computed(() => ({
  pending: t('production.statusQueued'), labeling: t('production.statusBuyingLabels'), needs_attention: t('production.statusNeedsAttention'),
  processing: t('production.statusBuildingSheets'), ready: t('production.statusReady'), completed: t('production.statusCompleted'), failed: t('production.statusFailed'),
}))
const STATUS_ACCENT = {
  pending:         'border-l-amber-400',
  labeling:        'border-l-blue-400',
  needs_attention: 'border-l-red-400',
  processing:      'border-l-blue-400',
  ready:           'border-l-emerald-400',
  completed:       'border-l-gray-300',
  failed:          'border-l-red-400',
}

function mediaUrl(path) {
  if (!path) return null
  if (path.startsWith('http')) return path
  return `${import.meta.env.VITE_MEDIA_URL || 'http://localhost:8000'}${path}`
}

// A plain <a href target="_blank"> just navigates — the browser renders a
// PNG/PDF inline instead of downloading it. Fetching the bytes ourselves and
// triggering the save from a blob: URL (same trick as downloadBatchZip)
// forces a real download regardless of file type.
function filenameFromPath(path) {
  if (!path) return ''
  const name = path.split('?')[0].split('/').pop()
  // The media URL's path is percent-encoded (a batch name with a non-ASCII
  // character like "İlk" becomes "%C4%B0lk..." in the href) — decode it back
  // for the save-as filename, or the browser saves it with the escape codes
  // literally in the name instead of the real character.
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

async function downloadFile(url, filename) {
  try {
    const res = await fetch(url)
    const blob = await res.blob()
    const objUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objUrl
    link.download = filename || ''
    link.click()
    URL.revokeObjectURL(objUrl)
  } catch {
    error.value = t('production.downloadFailed')
  }
}
</script>

<template>
  <div class="space-y-6">
    <!-- Feedback -->
    <div v-if="error"   class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <!-- Batches list -->
    <div>
      <div class="flex items-center justify-end mb-3 flex-wrap gap-2">
        <div class="relative">
          <button @click="timezoneSettingsOpen = !timezoneSettingsOpen" :title="t('production.secondaryTimezoneLabel')"
            class="w-7 h-7 flex items-center justify-center rounded-lg border border-card-border text-text-muted hover:text-text-primary hover:bg-sidebar-bg transition">
            ⚙
          </button>
          <div v-if="timezoneSettingsOpen" class="absolute right-0 top-full mt-1 z-20 card shadow-xl p-3 text-xs whitespace-nowrap">
            <div class="text-text-secondary mb-1.5">{{ t('production.secondaryTimezoneLabel') }}</div>
            <div class="flex items-center gap-2">
              <select v-model="secondaryTimezone" class="rounded-lg border border-card-border px-2 py-1.5">
                <option v-for="tz in SECONDARY_TIMEZONE_CHOICES" :key="tz.value" :value="tz.value">{{ tz.label }}</option>
              </select>
              <button @click="saveSecondaryTimezone" :disabled="savingTimezone"
                class="btn-secondary text-xs py-1.5 px-3 disabled:opacity-50">
                {{ savingTimezone ? t('common.saving') : t('common.save') }}
              </button>
            </div>
          </div>
        </div>
      </div>
      <div class="flex border-b border-card-border mb-3">
        <button @click="batchMainTab = 'open'"
          class="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold border-b-2 transition"
          :class="batchMainTab === 'open'
            ? 'border-accent text-accent'
            : 'border-transparent text-text-secondary hover:text-text-primary'">
          {{ t('production.openTab') }}
          <span v-if="openBatches.length" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
            :class="batchMainTab === 'open' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
            {{ openBatches.length }}
          </span>
        </button>
        <button @click="batchMainTab = 'completed'"
          class="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold border-b-2 transition"
          :class="batchMainTab === 'completed'
            ? 'border-accent text-accent'
            : 'border-transparent text-text-secondary hover:text-text-primary'">
          {{ t('production.completedTab') }}
          <span v-if="closedBatches.length" class="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none"
            :class="batchMainTab === 'completed' ? 'bg-accent text-white' : 'bg-gray-200 text-text-secondary'">
            {{ closedBatches.length }}
          </span>
        </button>
      </div>
      <div v-if="batchMainTab === 'completed'" class="flex flex-wrap items-center gap-2 mb-3">
        <input type="text" v-model="completedSearch" :placeholder="t('production.searchCompletedPlaceholder')"
          class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary w-64" />
        <select v-model="completedDateFilter.preset.value"
          class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary">
          <option v-for="p in DATE_PRESETS" :key="p.value" :value="p.value">{{ p.label }}</option>
        </select>
        <template v-if="completedDateFilter.preset.value === 'custom'">
          <input type="date" v-model="completedDateFilter.customFrom.value"
            class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary" />
          <span class="text-text-muted text-sm">{{ t('production.to') }}</span>
          <input type="date" v-model="completedDateFilter.customTo.value"
            class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary" />
        </template>
      </div>
      <div v-if="loading" class="space-y-3">
        <div v-for="i in 2" :key="i" class="card p-4 h-16 animate-pulse bg-gray-100" />
      </div>
      <div v-else-if="!visibleBatches.length" class="card p-8 text-center text-text-muted text-sm">
        {{ batchMainTab === 'open'
          ? t('production.noOpenBatches')
          : closedBatches.length ? t('production.noCompletedMatchFilters') : t('production.noCompletedBatchesYet') }}
      </div>
      <div v-else class="space-y-3">
        <div v-for="batch in visibleBatches" :key="batch.id"
          class="rounded-xl overflow-hidden border-2 border-gray-900 bg-white shadow-sm border-l-[5px]"
          :class="STATUS_ACCENT[batch.status] ?? 'border-l-gray-300'">
          <!-- Batch header -->
          <div class="flex items-center justify-between px-4 py-3 flex-wrap gap-2">
            <div class="flex items-center gap-3 min-w-0 flex-wrap">
              <span class="font-bold text-sm text-text-primary truncate">{{ batch.name || t('production.batchNumberFallback', { id: batch.id }) }}</span>
              <span v-if="batch.name" class="text-xs text-text-muted shrink-0">#{{ batch.id }}</span>
              <span class="badge text-xs shrink-0" :class="STATUS_BADGE[batch.status] ?? 'bg-gray-100'">
                {{ STATUS_LABEL[batch.status] ?? batch.status }}
              </span>
              <span class="text-xs font-bold text-text-secondary shrink-0">
                {{ t('production.labeledCount', { labeled: batch.counts?.labeled ?? 0, total: batch.counts?.total ?? 0 }) }}
                <template v-if="batch.counts?.failed"> · <b class="text-red-600">{{ t('production.failedCount', { count: batch.counts.failed }) }}</b></template>
                <template v-if="batch.counts?.needs_review"> · <b class="text-amber-600">{{ t('production.toReviewCount', { count: batch.counts.needs_review }) }}</b></template>
              </span>
            </div>
            <div class="flex items-center gap-3 shrink-0">
              <span class="text-xs font-bold text-text-secondary whitespace-nowrap">
                &bull; {{ formatLocal(batch.created_at) }}
                <template v-if="secondaryTimezone">&emsp;&emsp;&bull; {{ formatSecondary(batch.created_at) }}</template>
              </span>
              <button v-if="batch.gang_sheets?.length || batch.slip_pdfs?.length"
                @click="downloadBatchZip(batch)" :disabled="downloadingZip"
                class="btn-secondary text-xs py-1 px-3">
                {{ downloadingZip ? t('production.zippingEllipsis') : t('production.downloadButton') }}
              </button>
              <button v-if="batch.status === 'ready'" @click="completeBatch(batch)"
                :disabled="completingId === batch.id"
                class="btn-primary text-xs py-1 px-3">
                {{ completingId === batch.id ? '…' : t('production.completeButton') }}
              </button>
            </div>
          </div>

          <!-- Batch detail -->
          <div class="border-t border-card-border">
            <div class="p-4 space-y-5">

              <!-- Error message -->
              <div v-if="batch.error_message"
                class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
                {{ t('production.errorPrefix') }} {{ batch.error_message }}
                <button v-if="batch.status === 'failed' && batch.counts?.labeled"
                  @click="runBatchAction(batch, 'rebuild')" :disabled="!!actionBusy"
                  class="ml-3 underline font-medium">{{ t('production.rebuildSheetsFreeButton') }}</button>
              </div>

              <!-- Progress while labels are being bought -->
              <div v-if="['pending', 'labeling', 'processing'].includes(batch.status)"
                class="rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-sm text-blue-800">
                <template v-if="batch.status === 'processing'">{{ t('production.buildingGangSheetsText') }}</template>
                <template v-else>
                  {{ t('production.buyingLabelsProgress', { labeled: batch.counts.labeled, total: batch.counts.total }) }}
                </template>
                <div class="h-1.5 bg-blue-100 rounded mt-2 overflow-hidden">
                  <div class="h-full bg-blue-500 transition-all"
                    :style="{ width: (batch.counts.total ? (batch.counts.labeled / batch.counts.total) * 100 : 0) + '%' }" />
                </div>
              </div>

              <!-- Paused / needs attention -->
              <div v-if="batch.status === 'needs_attention'"
                class="rounded-lg bg-amber-50 border border-amber-200 px-3 py-3 text-sm text-amber-900 space-y-2">
                <div class="font-semibold">
                  {{ t('production.labeledFailedSummary', { labeled: batch.counts.labeled, failed: batch.counts.failed }) }}
                  <template v-if="batch.counts.needs_review"> · {{ t('production.toReviewCount', { count: batch.counts.needs_review }) }}</template>
                  <template v-if="batch.counts.layout_failed"> · {{ batch.counts.layout_failed === 1 ? t('production.layoutIssueSingular', { count: batch.counts.layout_failed }) : t('production.layoutIssuePlural', { count: batch.counts.layout_failed }) }}</template>
                  <template v-if="batch.counts.pending"> · {{ t('production.waitingCount', { count: batch.counts.pending }) }}</template>
                </div>
                <div v-if="batch.paused_reason">
                  {{ batch.paused_reason }}
                  <button v-if="batch.paused_reason.includes('sheet length')"
                    @click="rebuildWithLongerSheet(batch)" :disabled="!!actionBusy"
                    class="ml-2 text-accent hover:underline font-medium">{{ t('production.retryWithLongerSheetButton') }}</button>
                </div>
                <div class="text-xs">
                  {{ t('production.gangSheetsHint') }}
                </div>
                <div class="flex flex-wrap gap-2 pt-1">
                  <button @click="runBatchAction(batch, 'retry-failed')"
                    :disabled="!!actionBusy || (!batch.counts.failed && !batch.counts.pending)"
                    class="btn-primary text-xs py-1.5 px-3 disabled:opacity-50">{{ t('production.retryFailedButton') }}</button>
                  <button v-if="batch.counts.layout_failed"
                    @click="runBatchAction(batch, 'rebuild')" :disabled="!!actionBusy"
                    class="btn-primary text-xs py-1.5 px-3 disabled:opacity-50">{{ t('production.rebuildAfterFixButton') }}</button>
                  <button v-if="batch.counts.labeled"
                    @click="runBatchAction(batch, 'continue', t('production.confirmContinueWithoutRestMessage'))"
                    :disabled="!!actionBusy"
                    class="btn-secondary text-xs py-1.5 px-3 disabled:opacity-50">{{ t('production.continueWithoutRestButton') }}</button>
                </div>
              </div>

              <!-- Settings row -->
              <div class="flex flex-wrap gap-6 text-xs text-text-secondary">
                <div>{{ t('production.sheetLengthLabel') }} <b class="text-text-primary">{{ batch.sheet_length_inches }}"</b></div>
                <div>{{ t('production.dpiLabel') }} <b class="text-text-primary">{{ batch.gang_sheet_dpi }}</b></div>
                <div>{{ t('production.marginLabel') }} <b class="text-text-primary">{{ batch.margin_inches }}"</b></div>
              </div>

              <!-- Production files — each sheet's PNG (design) paired with its
                   matching PDF (labels), stacked, one download button each. -->
              <div v-if="batch.gang_sheets?.length || batch.slip_pdfs?.length">
                <div class="text-sm font-bold mb-2 flex items-center gap-2">
                  <span>{{ t('production.filesHeader') }}</span>
                  <button v-if="batch.status === 'ready'"
                    @click="runBatchAction(batch, 'rebuild')" :disabled="!!actionBusy"
                    class="text-xs text-accent hover:underline font-medium">{{ t('production.rebuildFreeButton') }}</button>
                </div>
                <div class="flex flex-wrap gap-3">
                  <div v-for="sheet in batch.gang_sheets" :key="sheet.id"
                    class="flex flex-col items-center gap-2 p-3 rounded-lg border-2 border-card-border text-xs">
                    <div class="flex flex-col items-center gap-1">
                      <img :src="iconDesign" alt="Design file" class="w-8 h-8 object-contain" />
                      <div class="font-bold">{{ t('production.partDesignsLabel', { number: sheet.sheet_number }) }}</div>
                      <div class="text-text-secondary">{{ sheet.width_inches }}" × {{ sheet.length_inches }}"</div>
                      <button @click="downloadFile(mediaUrl(sheet.file), filenameFromPath(sheet.file))"
                        class="badge bg-accent-light text-accent-dark hover:opacity-80 transition">{{ t('production.downloadButton') }}</button>
                    </div>
                    <div class="w-full border-t border-card-border" />
                    <div v-if="slipFor(batch, sheet.sheet_number)" class="flex flex-col items-center gap-1">
                      <img :src="iconLabels" alt="Labels file" class="w-8 h-8 object-contain" />
                      <div class="font-bold">{{ t('production.partLabelsLabel', { number: sheet.sheet_number }) }}</div>
                      <button @click="downloadFile(mediaUrl(slipFor(batch, sheet.sheet_number).file), filenameFromPath(slipFor(batch, sheet.sheet_number).file))"
                        class="badge bg-accent-light text-accent-dark hover:opacity-80 transition">{{ t('production.downloadButton') }}</button>
                    </div>
                  </div>
                </div>

                <!-- Design-free orders have no gang sheet to pair with — just their own slip. -->
                <div v-if="standaloneSlips(batch).length" class="flex flex-wrap gap-2 mt-3">
                  <div v-for="slip in standaloneSlips(batch)" :key="slip.id"
                    class="flex flex-col items-center gap-1 p-3 rounded-lg border-2 border-card-border text-xs">
                    <img :src="iconLabels" alt="Labels file" class="w-8 h-8 object-contain" />
                    <div class="font-bold">{{ t('production.designFreeOrderLabels') }}</div>
                    <button @click="downloadFile(mediaUrl(slip.file), filenameFromPath(slip.file))"
                      class="badge bg-accent-light text-accent-dark hover:opacity-80 transition">{{ t('production.downloadButton') }}</button>
                  </div>
                </div>
              </div>

              <!-- Orders in batch — its own fixed-height scroll area, so a
                   large batch doesn't stretch the whole card/page. -->
              <div>
                <button @click="toggleOrdersExpanded(batch.id)"
                  class="flex items-center gap-1.5 text-sm font-bold mb-2 w-full text-left">
                  <span class="text-text-muted text-xs transition-transform"
                    :class="expandedOrdersBatchIds.has(batch.id) ? 'rotate-90' : ''">▶</span>
                  {{ t('production.ordersCountHeader', { count: batch.counts?.total }) }}
                  <span class="font-normal text-text-secondary">· {{ batch.counts?.total_items === 1 ? t('production.itemCountSingular', { count: batch.counts?.total_items ?? 0 }) : t('production.itemCountPlural', { count: batch.counts?.total_items ?? 0 }) }}</span>
                  <span v-if="unresolvedOrders(batch).length" class="text-red-600 font-normal">{{ t('production.needAttentionSuffix', { count: unresolvedOrders(batch).length }) }}</span>
                </button>
                <div v-if="expandedOrdersBatchIds.has(batch.id)" class="overflow-auto max-h-96 border border-card-border rounded-lg">
                <table class="w-full text-xs">
                  <thead class="sticky top-0">
                    <tr class="text-text-secondary bg-sidebar-bg">
                      <th class="text-left px-3 py-2">#</th>
                      <th class="text-left px-3 py-2">{{ t('production.orderHeader') }}</th>
                      <th class="text-left px-3 py-2">{{ t('production.customerHeader') }}</th>
                      <th class="text-left px-3 py-2">{{ t('production.storeHeader') }}</th>
                      <th class="text-left px-3 py-2">{{ t('production.labelHeader') }}</th>
                      <th class="text-left px-3 py-2">{{ t('production.detailsActionsHeader') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <template v-for="bo in batch.batch_orders" :key="bo.id">
                    <tr class="border-t border-card-border align-top">
                      <td class="px-3 py-2 text-text-muted">{{ bo.sequence_number || '—' }}</td>
                      <td class="px-3 py-2 font-mono font-medium">{{ bo.order_number }}</td>
                      <td class="px-3 py-2 text-text-secondary">{{ bo.customer }}</td>
                      <td class="px-3 py-2 text-text-secondary">{{ bo.store_name }}</td>
                      <td class="px-3 py-2">
                        <span class="badge text-xs" :class="LABEL_BADGE[bo.label_status] ?? 'bg-gray-100'">
                          {{ LABEL_TEXT[bo.label_status] ?? bo.label_status }}
                        </span>
                      </td>
                      <td class="px-3 py-2 space-y-1.5">
                        <div v-if="bo.label_status === 'labeled'" class="text-text-secondary">
                          <span class="font-mono">{{ bo.tracking_number }}</span>
                          <span v-if="bo.label_cost" class="ml-2">${{ bo.label_cost }}</span>
                        </div>
                        <template v-else-if="bo.label_status === 'failed' || bo.label_status === 'needs_review'">
                          <div class="text-red-700 break-words">{{ bo.error_message }}</div>
                          <div class="text-text-muted">{{ KIND_HINT[bo.error_kind] ?? KIND_HINT.other }}</div>
                          <div v-if="bo.address_status !== 'validated'" class="text-amber-600">
                            {{ t('production.addressStatusPrefix') }} {{ bo.address_status }}
                          </div>
                        </template>
                        <template v-else-if="bo.label_status === 'layout_failed'">
                          <div class="text-orange-700 break-words">{{ bo.error_message }}</div>
                          <div class="text-text-muted">{{ t('production.layoutFailedHint') }}</div>
                          <div v-for="d in bo.designs" :key="d.id" class="flex items-center gap-1.5 pt-1">
                            <span class="text-text-secondary truncate max-w-[9rem]" :title="`${d.item_name} — ${d.print_area_name}`">
                              {{ d.item_name }} — {{ d.print_area_name }}
                            </span>
                            <input type="file" accept="image/png"
                              :ref="el => { if (el) designFileInputs[`${bo.id}-${d.id}`] = el }"
                              @change="replaceDesign(batch, bo, d.id, designFileInputs[`${bo.id}-${d.id}`])"
                              :disabled="replacingDesignId === `${bo.id}-${d.id}`"
                              class="text-xs max-w-[9rem]" />
                          </div>
                        </template>
                        <div v-if="['failed', 'needs_review', 'pending', 'layout_failed'].includes(bo.label_status) && ['needs_attention', 'failed'].includes(batch.status)"
                          class="flex flex-wrap gap-1.5 items-start">
                          <button v-if="!['needs_review', 'layout_failed'].includes(bo.label_status)" @click="openAddress(batch, bo)"
                            class="px-2 py-1 rounded border border-card-border hover:bg-sidebar-bg">{{ t('production.fixAddressButton') }}</button>
                          <button v-if="bo.label_status === 'failed'"
                            @click="runOrderAction(batch, bo, 'retry')" :disabled="!!actionBusy"
                            class="px-2 py-1 rounded bg-accent text-white disabled:opacity-50">{{ t('production.retryButton') }}</button>
                          <button v-if="bo.label_status === 'needs_review'"
                            @click="runOrderAction(batch, bo, 'reconcile')" :disabled="!!actionBusy"
                            class="px-2 py-1 rounded bg-amber-500 text-white disabled:opacity-50">{{ t('production.checkWithProviderButton') }}</button>

                          <div class="relative">
                            <button
                              @click="tagPickerForBo = tagPickerForBo === bo.id ? null : bo.id; pendingAttentionTagId = null"
                              :disabled="!!actionBusy"
                              class="px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50">{{ t('common.remove') }}</button>
                            <div v-if="tagPickerForBo === bo.id"
                              class="absolute z-20 top-full mt-1 left-0 w-64 card shadow-xl p-3 space-y-2 text-xs">
                              <div class="font-medium text-text-primary">{{ t('production.flagAttentionTagHint') }}</div>
                              <select v-model="pendingAttentionTagId" class="w-full rounded border border-card-border px-2 py-1.5">
                                <option :value="null">{{ t('production.noTagOption') }}</option>
                                <option v-for="tag in attentionTags" :key="tag.id" :value="tag.id">{{ tag.name }}</option>
                              </select>
                              <div class="flex items-center gap-1.5">
                                <input type="color" v-model="newTagColor" class="w-7 h-7 rounded border border-card-border" />
                                <input v-model="newTagName" @keyup.enter="createAttentionTag" :placeholder="t('production.newTagNamePlaceholder')"
                                  class="flex-1 rounded border border-card-border px-2 py-1" />
                                <button @click="createAttentionTag" class="px-2 py-1 rounded border border-card-border hover:bg-sidebar-bg">{{ t('common.add') }}</button>
                              </div>
                              <div class="flex justify-end gap-1.5 pt-1">
                                <button @click="tagPickerForBo = null" class="px-2 py-1 rounded border border-card-border">{{ t('common.cancel') }}</button>
                                <button @click="removeOrderWithTag(batch, bo)" :disabled="!!actionBusy"
                                  class="px-2 py-1 rounded bg-red-600 text-white disabled:opacity-50">{{ t('production.removeOrderButton') }}</button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                    </template>
                  </tbody>
                </table>
                </div>
              </div>

            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- ── Fix delivery address ───────────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="addrModal" class="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4"
      @click.self="addrModal = false">
      <div class="bg-white rounded-2xl shadow-xl w-full max-w-lg">
        <div class="flex items-center justify-between px-5 py-4 border-b border-card-border">
          <div>
            <div class="font-bold text-text-primary">{{ t('production.fixDeliveryAddressTitle') }}</div>
            <div class="text-xs text-text-muted mt-0.5">{{ addrTarget?.order_number }} — {{ addrTarget?.customer }}</div>
          </div>
          <button @click="addrModal = false" class="text-text-muted hover:text-text-primary text-lg">✕</button>
        </div>
        <div class="px-5 py-4 space-y-3 text-sm">
          <div v-if="addrTarget?.error_message" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            {{ addrTarget.error_message }}
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="col-span-2">
              <label class="text-xs text-text-secondary block mb-1">{{ t('production.nameLabel') }}</label>
              <input v-model="addrForm.ship_to_name" type="text" class="w-full rounded-lg border border-card-border px-3 py-2" />
            </div>
            <div class="col-span-2">
              <label class="text-xs text-text-secondary block mb-1">{{ t('production.streetLabel') }}</label>
              <input v-model="addrForm.ship_to_address1" type="text" class="w-full rounded-lg border border-card-border px-3 py-2" />
            </div>
            <div class="col-span-2">
              <label class="text-xs text-text-secondary block mb-1">{{ t('production.aptSuiteLabel') }}</label>
              <input v-model="addrForm.ship_to_address2" type="text" class="w-full rounded-lg border border-card-border px-3 py-2" />
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('production.cityLabel') }}</label>
              <input v-model="addrForm.ship_to_city" type="text" class="w-full rounded-lg border border-card-border px-3 py-2" />
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('production.stateLabel') }}</label>
              <input v-model="addrForm.ship_to_state" type="text" class="w-full rounded-lg border border-card-border px-3 py-2" />
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('production.zipLabel') }}</label>
              <input v-model="addrForm.ship_to_postal_code" type="text" class="w-full rounded-lg border border-card-border px-3 py-2" />
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('production.countryLabel') }}</label>
              <input v-model="addrForm.ship_to_country" type="text" maxlength="2" class="w-full rounded-lg border border-card-border px-3 py-2" />
            </div>
          </div>
          <div class="text-[11px] text-text-muted">{{ t('production.addressChangeHint') }}</div>
          <div v-if="addrError" class="text-xs text-red-600">{{ addrError }}</div>
        </div>
        <div class="px-5 py-4 border-t border-card-border flex gap-3">
          <div class="flex-1" />
          <button @click="addrModal = false" class="btn-secondary text-sm">{{ t('common.cancel') }}</button>
          <button @click="saveAddress(false)" :disabled="addrSaving" class="btn-secondary text-sm">{{ t('common.save') }}</button>
          <button v-if="addrTarget?.label_status === 'failed'" @click="saveAddress(true)" :disabled="addrSaving"
            class="btn-primary text-sm">{{ addrSaving ? t('common.saving') : t('production.saveAndRetryLabelButton') }}</button>
        </div>
      </div>
    </div>
  </Teleport>

</template>
