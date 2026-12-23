<script setup>
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ordersApi, catalogApi, shippingApi } from '@/api/endpoints'
import { confirmDialog } from '@/composables/useConfirm'
import { useAuthStore } from '@/stores/auth'

const auth  = useAuthStore()
const { t }  = useI18n()
const error = ref('')

// ── Stores (alphabetical buttons) + which one is open ─────────────────────────
const stores = ref([])
const storesSorted = computed(() => [...stores.value].sort((a, b) => a.name.localeCompare(b.name)))
const storeSearch = ref('')
const storesFiltered = computed(() => {
  const q = storeSearch.value.trim().toLowerCase()
  if (!q) return storesSorted.value
  return storesSorted.value.filter((s) => s.name.toLowerCase().includes(q))
})
const selectedStoreId = ref(null)
const selectedStore = computed(() => storesSorted.value.find((s) => s.id === selectedStoreId.value) || null)

function selectStore(store) {
  selectedStoreId.value  = store.id
  mappingSearch.value    = ''
  mappingCategory.value  = ''
  mappingBrand.value     = ''
  mappingsPage.value     = 1
  showHistory.value      = false
  fetchMappings()
}
function backToStores() {
  selectedStoreId.value = null
}

const categories = ref([])
const brands      = ref([])

async function fetchAllStores() {
  let page = 1, results = []
  while (true) {
    const { data } = await shippingApi.stores({ page, page_size: 100 })
    const items = data.results ?? data
    results = results.concat(items)
    if (!data.next) break
    page++
  }
  return results
}

onMounted(async () => {
  try {
    stores.value = await fetchAllStores()
  } catch { stores.value = [] }
  try {
    const { data } = await catalogApi.categories()
    categories.value = data.results ?? data
  } catch { categories.value = [] }
  try {
    const { data } = await catalogApi.brands()
    brands.value = data.results ?? data
  } catch { brands.value = [] }
})

// ── Saved Mappings — filterable/searchable, scoped to the selected store ──────
const mappingSearch      = ref('')
const mappingCategory    = ref('')
const mappingBrand       = ref('')
const mappings           = ref([])
const mappingsCount      = ref(0)
const mappingsLoading    = ref(false)
const mappingsLoadingMore = ref(false)
const mappingsPage       = ref(1)
const mappingsHasNext    = ref(false)
const MAPPINGS_PAGE_SIZE = 100

async function fetchMappings(append = false) {
  if (!selectedStoreId.value) return
  if (append) mappingsLoadingMore.value = true
  else mappingsLoading.value = true
  error.value = ''
  try {
    const params = { page: mappingsPage.value, page_size: MAPPINGS_PAGE_SIZE, store_id: selectedStoreId.value }
    if (mappingSearch.value)   params.search      = mappingSearch.value
    if (mappingCategory.value) params.category_id = mappingCategory.value
    if (mappingBrand.value)    params.brand_id    = mappingBrand.value
    const { data } = await ordersApi.mappings(params)
    const results = data.results ?? data
    mappings.value = append ? [...mappings.value, ...results] : results
    mappingsCount.value = data.count ?? mappings.value.length
    mappingsHasNext.value = !!data.next
  } catch {
    if (!append) { mappings.value = []; mappingsCount.value = 0 }
    error.value = t('myTemplates.loadMappingsFailed')
  }
  finally { mappingsLoading.value = false; mappingsLoadingMore.value = false }
}
function searchMappings() {
  mappingsPage.value = 1
  fetchMappings(false)
}
function loadMoreMappings() {
  if (!mappingsHasNext.value) return
  mappingsPage.value += 1
  fetchMappings(true)
}

// Column order for display only (doesn't affect the stored/matching key):
// size-ish option first, color-ish second, everything else after.
function orderPairs(pairs) {
  const rank = (name) => {
    const n = (name || '').toLowerCase()
    if (n.includes('size')) return 0
    if (n.includes('color')) return 1
    return 2
  }
  return pairs.slice().sort((a, b) => rank(a.name) - rank(b.name))
}
function variantPairs(key) {
  const pairs = (key || '').split('|').filter(Boolean).map((part) => {
    const idx = part.indexOf(':')
    return { name: part.slice(0, idx), value: part.slice(idx + 1) }
  })
  return orderPairs(pairs)
}
// A combo Print Layout mapping (e.g. "Front + Sleeve") targets two separate
// single-area catalog variants — pc_variant_2_* holds the second area's
// value only for those; ordinary mappings never have it.
function comboLabel(primary, secondary) {
  return secondary ? `${primary} + ${secondary}` : primary
}
// For the second axis (e.g. Transfer Size) of a combo mapping, label each
// value with the area it belongs to ("Front: 3 inch, Back: 3 inch") instead
// of just concatenating the two values, since they're otherwise indistinguishable.
function comboLabelByArea(size1, size2, area1, area2) {
  if (!size2) return size1
  return `${area1}: ${size1}, ${area2}: ${size2}`
}
function formatVariant(key) {
  return (key || '').split('|').filter(Boolean).map((part) => {
    const [name, value] = part.split(':')
    return `${name}: ${value}`
  }).join(', ')
}

const mappingRows = computed(() =>
  mappings.value.map((m) => ({ ...m, _pairs: variantPairs(m.marketplace_variant) })))
const maxVariationCols = computed(() =>
  Math.max(1, ...mappingRows.value.map((m) => m._pairs.length)))

async function deleteMappingRow(m) {
  if (!(await confirmDialog({
    title: t('myTemplates.deleteMapping.title'),
    message: t('myTemplates.deleteMapping.message', {
      variant: formatVariant(m.marketplace_variant),
      store: selectedStore.value?.name,
    }),
    danger: true,
  }))) return
  try {
    await ordersApi.deleteMapping(m.id)
    mappings.value = mappings.value.filter((x) => x.id !== m.id)
    mappingsCount.value -= 1
  } catch {
    error.value = t('myTemplates.deleteFailed')
  }
}

// ── Inline edit — change a saved mapping's target catalog variant ────────────
const editModal         = ref(false)
const editingMapping     = ref(null)
const editSearch         = ref('')
const editProducts       = ref([])
const editProductLoad    = ref(false)
const editSelectedProd   = ref(null)
const editVariants       = ref([])
const editVariantLoad    = ref(false)
const editSelectedVar    = ref(null)
const editSaving         = ref(false)

function openEditMapping(m) {
  editingMapping.value   = m
  editSearch.value       = ''
  editSelectedProd.value = null
  editVariants.value     = []
  editSelectedVar.value  = null
  editModal.value        = true
  loadEditProducts()
}

async function loadEditProducts() {
  editProductLoad.value = true
  try {
    const params = {}
    if (editSearch.value) params.search = editSearch.value
    const { data } = await catalogApi.subCatalog(params)
    editProducts.value = data.results ?? data
  } catch { editProducts.value = [] }
  finally { editProductLoad.value = false }
}

async function selectEditProduct(p) {
  editSelectedProd.value = p
  editSelectedVar.value  = null
  editVariants.value     = []
  editVariantLoad.value  = true
  try {
    const { data } = await catalogApi.subCatalogProduct(p.id)
    editVariants.value = data.variants ?? []
  } catch { editVariants.value = [] }
  finally { editVariantLoad.value = false }
}

async function saveEditMapping() {
  if (!editSelectedVar.value || !editingMapping.value) return
  editSaving.value = true
  try {
    const { data } = await ordersApi.updateMapping(editingMapping.value.id, { pc_variant: editSelectedVar.value.id })
    Object.assign(editingMapping.value, data)
    editModal.value = false
    fetchMappings()
  } catch {
    error.value = t('myTemplates.updateFailed')
  } finally {
    editSaving.value = false
  }
}

// ── Download current records (also the only template shape accepted back) ────
const downloading = ref(false)

function filenameFromResponse(res, fallback) {
  const cd = res.headers?.['content-disposition'] || ''
  const m = /filename="?([^";]+)"?/i.exec(cd)
  return m ? m[1] : fallback
}

async function downloadCurrent() {
  if (!selectedStore.value) return
  downloading.value = true
  error.value = ''
  try {
    const res = await ordersApi.exportSavedMappings(selectedStore.value.id)
    const url  = URL.createObjectURL(new Blob([res.data]))
    const link = document.createElement('a')
    link.href     = url
    link.download = filenameFromResponse(res, expectedFilename())
    link.click()
    URL.revokeObjectURL(url)
  } catch {
    error.value = t('myTemplates.downloadFailed')
  } finally {
    downloading.value = false
  }
}

function expectedFilename() {
  return selectedStore.value ? `${selectedStore.value.name} product matching template.xlsx` : ''
}

// ── Upload Template — warning → choose file → preview → review → save ───────
// Upload only ever creates/updates; a row missing from the file is left
// alone (deleting a rule is a deliberate action from the table above).
const fillStep       = ref('closed') // closed | warning | upload | reviewing
const fillFile       = ref(null)
const fillFileError  = ref('')
const fillDragOver   = ref(false)
const fillPreview    = ref(null)
const fillPreviewing = ref(false)
const fillSaving     = ref(false)
const fillSummaryModal = ref(false)

function openFill() {
  fillStep.value = 'warning'
}
function continueFill() {
  fillFile.value      = null
  fillFileError.value = ''
  fillPreview.value   = null
  fillStep.value      = 'upload'
}
function cancelFill() {
  fillStep.value      = 'closed'
  fillFile.value      = null
  fillFileError.value = ''
  fillPreview.value   = null
}

function validateAndSetFile(file) {
  fillFileError.value = ''
  fillFile.value = null
  if (!file) return
  if (!/\.xlsx?$/i.test(file.name)) {
    fillFileError.value = t('myTemplates.uploadFlow.fileNotExcel')
    return
  }
  if (file.name.trim().toLowerCase() !== expectedFilename().toLowerCase()) {
    fillFileError.value = t('myTemplates.uploadFlow.fileWrongName', { name: expectedFilename() })
    return
  }
  fillFile.value = file
}
function onFillFileInput(e) {
  validateAndSetFile(e.target.files[0])
}
function onFillDrop(e) {
  fillDragOver.value = false
  validateAndSetFile(e.dataTransfer.files[0])
}

async function runPreview() {
  if (!fillFile.value) return
  fillPreviewing.value = true
  error.value = ''
  try {
    const fd = new FormData()
    fd.append('file', fillFile.value)
    fd.append('store_id', selectedStore.value.id)
    fd.append('preview', 'true')
    const { data } = await ordersApi.uploadMappings(fd)
    fillPreview.value = data
    fillSummaryModal.value = true
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('myTemplates.uploadFlow.couldNotReadFile')
  } finally {
    fillPreviewing.value = false
  }
}
function closeSummaryModal() {
  fillSummaryModal.value = false
  fillStep.value = 'reviewing'
}

async function saveFill() {
  if (!fillFile.value) return
  fillSaving.value = true
  error.value = ''
  try {
    const fd = new FormData()
    fd.append('file', fillFile.value)
    fd.append('store_id', selectedStore.value.id)
    await ordersApi.uploadMappings(fd)
    cancelFill()
    fetchMappings()
    if (showHistory.value) fetchHistory()
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('myTemplates.uploadFlow.uploadFailed')
  } finally {
    fillSaving.value = false
  }
}

const reviewRows = computed(() => {
  if (!fillPreview.value) return []
  return fillPreview.value.rows.map((r) => ({ ...r, _pairs: orderPairs(r.pairs) }))
})
const reviewMaxCols = computed(() => Math.max(1, ...reviewRows.value.map((r) => r._pairs.length)))

const STATUS_STYLE = {
  created:   'bg-emerald-50',
  updated:   'bg-amber-50',
  unchanged: '',
}

// ── Change history — updates & deletions only, never creates ─────────────────
const showHistory       = ref(false)
const historyLoading    = ref(false)
const historyLoadingMore = ref(false)
const historyEntries    = ref([])
const historyCount      = ref(0)
const historyPage       = ref(1)
const historyHasNext    = ref(false)
const HISTORY_PAGE_SIZE = 100

function toggleHistory() {
  showHistory.value = !showHistory.value
  if (showHistory.value) fetchHistory()
}
async function fetchHistory(append = false) {
  if (!selectedStoreId.value) return
  if (append) historyLoadingMore.value = true
  else historyLoading.value = true
  try {
    const { data } = await ordersApi.mappingChangeLog({
      page: historyPage.value, page_size: HISTORY_PAGE_SIZE, store_id: selectedStoreId.value,
    })
    const results = data.results ?? data
    historyEntries.value = append ? [...historyEntries.value, ...results] : results
    historyCount.value   = data.count ?? historyEntries.value.length
    historyHasNext.value = !!data.next
  } catch { if (!append) historyEntries.value = [] }
  finally { historyLoading.value = false; historyLoadingMore.value = false }
}
function loadMoreHistory() {
  if (!historyHasNext.value) return
  historyPage.value += 1
  fetchHistory(true)
}
function formatLogTime(iso) {
  // Always English regardless of the viewer's OS/browser locale.
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
</script>

<template>
  <div class="space-y-6">

    <!-- Error -->
    <div v-if="error"
      class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex justify-between">
      {{ error }}
      <button @click="error = ''" class="text-red-400 hover:text-red-600">✕</button>
    </div>

    <!-- ── Store picker ──────────────────────────────────────────────────────── -->
    <div v-if="!selectedStoreId">
      <h2 class="text-sm font-bold text-text-primary uppercase tracking-wide mb-2">{{ t('myTemplates.stores.heading') }}</h2>
      <div v-if="!storesSorted.length" class="text-sm text-text-muted">{{ t('myTemplates.stores.empty') }}</div>
      <template v-else>
        <input v-model="storeSearch" type="text" :placeholder="t('myTemplates.stores.searchPlaceholder')"
          class="w-full max-w-xs mb-3 px-3 py-2 rounded-lg border border-card-border bg-white text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
        <div v-if="!storesFiltered.length" class="text-sm text-text-muted">{{ t('myTemplates.stores.noMatches') }}</div>
        <div v-else class="flex flex-wrap gap-2">
          <button v-for="s in storesFiltered" :key="s.id" @click="selectStore(s)"
            class="min-w-[140px] px-4 py-3 rounded-xl border border-card-border bg-white text-left text-sm font-semibold hover:border-accent hover:bg-accent-light transition">
            {{ s.name }}
          </button>
        </div>
      </template>
    </div>

    <!-- ── Selected store panel ─────────────────────────────────────────────── -->
    <div v-else class="space-y-4">
      <div class="flex items-center gap-3">
        <button @click="backToStores"
          class="text-sm font-medium text-text-secondary hover:text-text-primary flex items-center gap-1">
          ← {{ t('myTemplates.backToStores') }}
        </button>
        <h2 class="text-lg font-bold">{{ selectedStore?.name }}</h2>
      </div>

      <div class="card p-5 space-y-4">
        <div class="flex items-start justify-between gap-3 flex-wrap">
          <h3 class="text-sm font-bold text-text-primary uppercase tracking-wide pt-1.5">
            {{ t('myTemplates.savedMappings.heading') }}
            <span class="font-normal text-text-secondary">({{ mappingsCount }})</span>
          </h3>
          <div class="flex gap-2">
            <button @click="downloadCurrent" :disabled="downloading"
              class="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-card-border hover:bg-sidebar-bg transition disabled:opacity-50">
              {{ downloading ? t('myTemplates.savedMappings.downloading') : t('myTemplates.savedMappings.downloadCurrent') }}
            </button>
            <button v-if="!auth.isTeamMember" @click="openFill"
              class="btn-primary text-xs px-3 py-1.5">
              {{ t('myTemplates.savedMappings.uploadTemplate') }}
            </button>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          <select v-model="mappingCategory" @change="searchMappings"
            class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white">
            <option value="">{{ t('myTemplates.savedMappings.allCategories') }}</option>
            <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <select v-model="mappingBrand" @change="searchMappings"
            class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white">
            <option value="">{{ t('myTemplates.savedMappings.allBrands') }}</option>
            <option v-for="b in brands" :key="b.id" :value="b.id">{{ b.name }}</option>
          </select>
          <input v-model="mappingSearch" @keyup.enter="searchMappings"
            :placeholder="t('myTemplates.savedMappings.searchPlaceholder')"
            class="flex-1 min-w-[200px] rounded-lg border border-card-border px-3 py-2 text-sm" />
          <button @click="searchMappings" class="btn-secondary text-sm px-4">{{ t('myTemplates.savedMappings.search') }}</button>
        </div>

        <div v-if="mappingsLoading" class="text-sm text-text-secondary py-4 text-center">{{ t('myTemplates.savedMappings.loading') }}</div>
        <div v-else-if="!mappings.length" class="text-sm text-text-muted py-4 text-center">{{ t('myTemplates.savedMappings.empty') }}</div>
        <div v-else class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="text-left text-xs font-semibold text-text-muted uppercase border-b border-card-border">
                <th v-for="i in maxVariationCols" :key="`vh-${i}`" class="py-2 pr-2 whitespace-nowrap">{{ t('myTemplates.savedMappings.variationColumn', { n: i }) }}</th>
                <th class="py-2 pr-2">{{ t('myTemplates.savedMappings.catalogProduct') }}</th>
                <th class="py-2 pr-2"></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in mappingRows" :key="m.id" class="border-b border-card-border">
                <td v-for="i in maxVariationCols" :key="`vc-${m.id}-${i}`" class="py-2 pr-2 whitespace-nowrap">
                  <template v-if="m._pairs[i - 1]">
                    <span class="text-text-muted">{{ m._pairs[i - 1].name }}:</span>
                    {{ m._pairs[i - 1].value }}
                  </template>
                </td>
                <td class="py-2 pr-2 whitespace-nowrap">
                  <span class="font-medium">{{ m.pc_product_name }}</span>
                  <span class="text-text-secondary">
                    <template v-if="m.pc_variant_size">· {{ comboLabel(m.pc_variant_size, m.pc_variant_2_size) }}</template>
                    <template v-if="m.pc_variant_color">· {{ comboLabelByArea(m.pc_variant_color, m.pc_variant_2_color, m.pc_variant_size, m.pc_variant_2_size) }}</template>
                  </span>
                </td>
                <td class="py-2 pr-2 text-right whitespace-nowrap">
                  <button @click="openEditMapping(m)" class="text-xs font-semibold text-accent hover:underline mr-3">{{ t('myTemplates.savedMappings.change') }}</button>
                  <button @click="deleteMappingRow(m)" class="text-xs font-semibold text-red-600 hover:underline">{{ t('myTemplates.savedMappings.delete') }}</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="mappings.length" class="flex items-center justify-between text-xs text-text-secondary pt-1">
          <span>{{ t('myTemplates.savedMappings.showingOf', { shown: mappings.length, total: mappingsCount }) }}</span>
          <button v-if="mappingsHasNext" @click="loadMoreMappings" :disabled="mappingsLoadingMore"
            class="px-3 py-1.5 rounded-lg border border-card-border hover:bg-sidebar-bg transition disabled:opacity-50">
            {{ mappingsLoadingMore ? t('myTemplates.savedMappings.loading') : t('myTemplates.savedMappings.showMore') }}
          </button>
        </div>

        <!-- ── Change history ──────────────────────────────────────────────── -->
        <div class="pt-2 border-t border-card-border">
          <button @click="toggleHistory" class="text-xs font-semibold text-accent hover:underline">
            {{ showHistory ? t('myTemplates.history.hide') : t('myTemplates.history.view') }}
          </button>
          <div v-if="showHistory" class="mt-3">
            <div v-if="historyLoading" class="text-sm text-text-secondary py-3 text-center">{{ t('myTemplates.history.loading') }}</div>
            <div v-else-if="!historyEntries.length" class="text-sm text-text-muted py-3 text-center">
              {{ t('myTemplates.history.empty') }}
            </div>
            <div v-else class="overflow-x-auto">
              <table class="w-full text-sm">
                <thead>
                  <tr class="text-left text-xs font-semibold text-text-muted uppercase border-b border-card-border">
                    <th class="py-2 pr-2">{{ t('myTemplates.history.when') }}</th>
                    <th class="py-2 pr-2">{{ t('myTemplates.history.action') }}</th>
                    <th class="py-2 pr-2">{{ t('myTemplates.history.source') }}</th>
                    <th class="py-2 pr-2">{{ t('myTemplates.history.change') }}</th>
                    <th class="py-2 pr-2">{{ t('myTemplates.history.by') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="h in historyEntries" :key="h.id" class="border-b border-card-border text-xs">
                    <td class="py-2 pr-2 whitespace-nowrap text-text-secondary">{{ formatLogTime(h.created_at) }}</td>
                    <td class="py-2 pr-2 whitespace-nowrap capitalize">{{ h.action }}</td>
                    <td class="py-2 pr-2 whitespace-nowrap">{{ h.source === 'excel' ? t('myTemplates.history.excelUpload') : t('myTemplates.history.manual') }}</td>
                    <td class="py-2 pr-2">
                      {{ h.old_product }} → <span v-if="h.new_product">{{ h.new_product }}</span><span v-else class="text-red-600">{{ t('myTemplates.history.deletedTag') }}</span>
                    </td>
                    <td class="py-2 pr-2 whitespace-nowrap text-text-secondary">{{ h.actor_name }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="historyEntries.length" class="flex items-center justify-between text-xs text-text-secondary pt-2">
              <span>{{ t('myTemplates.history.showingOf', { shown: historyEntries.length, total: historyCount }) }}</span>
              <button v-if="historyHasNext" @click="loadMoreHistory" :disabled="historyLoadingMore"
                class="px-3 py-1.5 rounded-lg border border-card-border hover:bg-sidebar-bg transition disabled:opacity-50">
                {{ historyLoadingMore ? t('myTemplates.history.loading') : t('myTemplates.history.showMore') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ── Upload Template flow ─────────────────────────────────────────────── -->
    <Teleport to="body">
      <div v-if="fillStep !== 'closed'" class="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
        <div class="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">

          <!-- Warning -->
          <div v-if="fillStep === 'warning'" class="p-6 space-y-4 text-center">
            <svg class="w-8 h-8 mx-auto text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M12 9v4m0 4h.01M10.29 3.86l-8.18 14.18A1 1 0 003 19.6h18a1 1 0 00.89-1.56L13.71 3.86a1 1 0 00-1.73 0z" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <p class="text-sm text-text-primary font-semibold">
              {{ t('myTemplates.uploadFlow.warningMessage') }}
            </p>
            <p class="text-sm text-text-secondary">{{ t('myTemplates.uploadFlow.warningNote') }}</p>
            <div class="flex justify-center gap-2 pt-2">
              <button @click="fillStep = 'closed'" class="btn-secondary text-sm">{{ t('myTemplates.uploadFlow.cancel') }}</button>
              <button @click="continueFill" class="btn-primary text-sm">{{ t('myTemplates.uploadFlow.continue') }}</button>
            </div>
          </div>

          <!-- Choose file -->
          <div v-else-if="fillStep === 'upload'" class="flex flex-col">
            <div class="flex items-start justify-between px-5 py-4 border-b border-card-border">
              <div>
                <h3 class="font-bold">{{ t('myTemplates.uploadFlow.uploadTitle', { store: selectedStore?.name }) }}</h3>
                <ul class="text-xs text-text-secondary mt-1 list-disc list-inside space-y-0.5">
                  <li>{{ t('myTemplates.uploadFlow.excelFormat') }}</li>
                  <li>{{ t('myTemplates.uploadFlow.fileMustBeNamed', { name: expectedFilename() }) }}</li>
                </ul>
              </div>
              <button @click="cancelFill" class="text-text-muted hover:text-text-primary text-xl leading-none shrink-0">✕</button>
            </div>

            <div class="p-5 space-y-3">
              <label
                @dragover.prevent="fillDragOver = true" @dragleave.prevent="fillDragOver = false" @drop.prevent="onFillDrop"
                class="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-8 cursor-pointer transition"
                :class="fillDragOver ? 'border-accent bg-accent-light' : 'border-card-border hover:bg-sidebar-bg'">
                <input type="file" accept=".xlsx,.xls" class="hidden" @change="onFillFileInput" />
                <span class="text-sm text-text-secondary">{{ t('myTemplates.uploadFlow.dropHint') }}</span>
                <span v-if="fillFile" class="text-sm font-semibold text-emerald-700">{{ fillFile.name }}</span>
              </label>
              <div v-if="fillFileError" class="text-xs text-red-600">{{ fillFileError }}</div>
            </div>

            <div class="px-5 py-4 border-t border-card-border flex justify-end gap-2">
              <button @click="cancelFill" class="btn-secondary text-sm">{{ t('myTemplates.uploadFlow.cancel') }}</button>
              <button @click="runPreview" :disabled="!fillFile || fillPreviewing" class="btn-primary text-sm disabled:opacity-50">
                {{ fillPreviewing ? t('myTemplates.uploadFlow.reading') : t('myTemplates.uploadFlow.preview') }}
              </button>
            </div>
          </div>

          <!-- Review (colored preview, not yet saved) -->
          <div v-else-if="fillStep === 'reviewing'" class="flex flex-col flex-1 overflow-hidden">
            <div class="flex items-start justify-between px-5 py-4 border-b border-card-border shrink-0">
              <div>
                <h3 class="font-bold">{{ t('myTemplates.uploadFlow.reviewTitle') }}</h3>
                <div class="text-xs text-text-secondary mt-0.5">
                  <span class="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-200 mr-1"></span> {{ t('myTemplates.uploadFlow.legendNew') }}
                  <span class="inline-block w-2.5 h-2.5 rounded-sm bg-amber-200 ml-3 mr-1"></span> {{ t('myTemplates.uploadFlow.legendUpdated') }}
                  <span class="ml-3">{{ t('myTemplates.uploadFlow.legendUnchanged') }}</span>
                </div>
              </div>
              <button @click="cancelFill" class="text-text-muted hover:text-text-primary text-xl leading-none shrink-0">✕</button>
            </div>

            <div class="flex-1 overflow-auto p-4">
              <table class="w-full text-sm">
                <thead>
                  <tr class="text-left text-xs font-semibold text-text-muted uppercase border-b border-card-border">
                    <th v-for="i in reviewMaxCols" :key="`rvh-${i}`" class="py-2 pr-2 whitespace-nowrap">{{ t('myTemplates.savedMappings.variationColumn', { n: i }) }}</th>
                    <th class="py-2 pr-2">{{ t('myTemplates.savedMappings.catalogProduct') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(r, idx) in reviewRows" :key="idx" class="border-b border-card-border" :class="STATUS_STYLE[r.status]">
                    <td v-for="i in reviewMaxCols" :key="`rvc-${idx}-${i}`" class="py-2 pr-2 whitespace-nowrap text-text-primary">
                      <template v-if="r._pairs[i - 1]">
                        <span class="text-text-muted">{{ r._pairs[i - 1].name }}:</span>
                        {{ r._pairs[i - 1].value }}
                      </template>
                    </td>
                    <td class="py-2 pr-2 whitespace-nowrap text-text-primary font-medium">
                      {{ r.pc_product_name }}
                      <span class="font-normal text-text-secondary">
                        <template v-if="r.pc_variant_size">· {{ r.pc_variant_size }}</template>
                        <template v-if="r.pc_variant_color">· {{ r.pc_variant_color }}</template>
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="px-5 py-4 border-t border-card-border shrink-0 flex justify-end gap-2">
              <button @click="cancelFill" class="btn-secondary text-sm">{{ t('myTemplates.uploadFlow.cancel') }}</button>
              <button @click="saveFill" :disabled="fillSaving" class="btn-primary text-sm disabled:opacity-50">
                {{ fillSaving ? t('myTemplates.uploadFlow.saving') : t('myTemplates.uploadFlow.save') }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Counts popup, shown right after Preview -->
      <div v-if="fillSummaryModal" class="fixed inset-0 bg-black/40 flex items-center justify-center z-[60] p-4">
        <div class="bg-white rounded-xl shadow-2xl max-w-sm w-full p-5 text-center space-y-3">
          <p class="text-sm text-text-primary">
            <i18n-t keypath="myTemplates.summaryModal.message" tag="span">
              <template #toCreate><strong>{{ fillPreview?.to_create }}</strong></template>
              <template #toUpdate><strong>{{ fillPreview?.to_update }}</strong></template>
              <template #unchanged><strong>{{ fillPreview?.unchanged }}</strong></template>
            </i18n-t>
          </p>
          <ul v-if="fillPreview?.errors?.length" class="text-xs text-amber-700 text-left space-y-0.5 list-disc list-inside">
            <li v-for="(e, i) in fillPreview.errors" :key="i">{{ e }}</li>
          </ul>
          <button @click="closeSummaryModal" class="btn-primary text-sm w-full">{{ t('myTemplates.summaryModal.reviewChanges') }}</button>
        </div>
      </div>
    </Teleport>

    <!-- ── Inline edit modal ──────────────────────────────────────────────────── -->
    <Teleport to="body">
      <div v-if="editModal" class="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
        <div class="relative bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
          <div class="flex items-start justify-between px-5 py-4 border-b border-card-border shrink-0">
            <div>
              <h3 class="font-bold">{{ t('myTemplates.editModal.title') }}</h3>
              <div class="text-xs text-text-secondary mt-0.5">{{ formatVariant(editingMapping?.marketplace_variant) }}</div>
            </div>
            <button @click="editModal = false" class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
          </div>

          <div class="px-4 py-3 border-b border-card-border shrink-0 flex gap-2">
            <input v-model="editSearch" @keyup.enter="loadEditProducts"
              :placeholder="t('myTemplates.editModal.searchPlaceholder')"
              class="flex-1 rounded-lg border border-card-border px-3 py-2 text-sm" />
            <button @click="loadEditProducts" class="btn-secondary text-sm px-4">{{ t('myTemplates.editModal.search') }}</button>
          </div>

          <div class="flex flex-1 overflow-hidden">
            <div class="w-1/2 border-r border-card-border overflow-y-auto">
              <div v-if="editProductLoad" class="p-4 text-center text-sm text-text-secondary">{{ t('myTemplates.editModal.loading') }}</div>
              <div v-else-if="!editProducts.length" class="p-4 text-center text-sm text-text-muted">{{ t('myTemplates.editModal.noProductsFound') }}</div>
              <button v-else v-for="p in editProducts" :key="p.id" @click="selectEditProduct(p)"
                class="w-full flex items-stretch gap-3 text-left pr-4 border-b border-card-border text-sm transition hover:bg-sidebar-bg"
                :class="editSelectedProd?.id === p.id ? 'bg-accent-light' : ''">
                <div class="w-16 self-stretch shrink-0">
                  <img v-if="p.primary_image" :src="p.primary_image" :alt="p.name" class="w-full h-full object-cover" />
                  <div v-else class="w-full h-full bg-gray-100" />
                </div>
                <div class="min-w-0 py-3">
                  <div class="font-semibold leading-tight">{{ p.name }}</div>
                  <div class="text-xs text-text-muted mt-0.5">{{ p.size_count }} sizes · {{ p.color_count }} colors</div>
                </div>
              </button>
            </div>
            <div class="flex-1 overflow-y-auto">
              <div v-if="!editSelectedProd" class="p-6 text-center text-sm text-text-muted">← {{ t('myTemplates.editModal.selectProduct') }}</div>
              <div v-else-if="editVariantLoad" class="p-6 text-center text-sm text-text-secondary">{{ t('myTemplates.editModal.loadingVariants') }}</div>
              <div v-else-if="!editVariants.length" class="p-6 text-center text-sm text-text-muted">{{ t('myTemplates.editModal.noVariants') }}</div>
              <button v-else v-for="v in editVariants" :key="v.id" @click="editSelectedVar = v"
                class="w-full text-left flex items-center gap-3 px-4 py-3 border-b border-card-border transition hover:bg-sidebar-bg"
                :class="editSelectedVar?.id === v.id ? 'bg-accent-light' : ''">
                <span class="flex-1 text-sm">{{ v.size }} · {{ v.color || '—' }}</span>
                <span v-if="editSelectedVar?.id === v.id" class="text-accent shrink-0">✓</span>
              </button>
            </div>
          </div>

          <div class="px-5 py-4 border-t border-card-border shrink-0 flex justify-end gap-2">
            <button @click="editModal = false" class="btn-secondary text-sm">{{ t('myTemplates.editModal.cancel') }}</button>
            <button @click="saveEditMapping" :disabled="!editSelectedVar || editSaving"
              class="btn-primary text-sm disabled:opacity-50">
              {{ editSaving ? t('myTemplates.editModal.saving') : t('myTemplates.editModal.save') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

  </div>
</template>
