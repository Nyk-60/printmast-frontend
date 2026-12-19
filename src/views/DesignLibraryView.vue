<script setup>
import { ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { authApi, designsApi, shippingApi } from '@/api/endpoints'
import { confirmDialog } from '@/composables/useConfirm'

const { t } = useI18n()

// ── Auto Design Matching toggle ────────────────────────────────────────────
const autoDesignMatchEnabled = ref(true)
const autoDesignMatchSaving  = ref(false)

async function toggleAutoDesignMatch() {
  autoDesignMatchSaving.value = true
  try {
    await authApi.updateProfile({ auto_design_matching: autoDesignMatchEnabled.value })
  } catch {
    autoDesignMatchEnabled.value = !autoDesignMatchEnabled.value // revert on error
  } finally {
    autoDesignMatchSaving.value = false
  }
}

// ── Auto-Trim Uploads toggle ────────────────────────────────────────────────
const autoTrimDesignsEnabled = ref(true)
const autoTrimDesignsSaving  = ref(false)

async function toggleAutoTrimDesigns() {
  autoTrimDesignsSaving.value = true
  try {
    await authApi.updateProfile({ auto_trim_designs: autoTrimDesignsEnabled.value })
  } catch {
    autoTrimDesignsEnabled.value = !autoTrimDesignsEnabled.value // revert on error
  } finally {
    autoTrimDesignsSaving.value = false
  }
}

const error  = ref('')
const stores = ref([])

onMounted(async () => {
  try {
    const { data } = await authApi.me()
    if (data.profile?.auto_design_matching !== undefined)
      autoDesignMatchEnabled.value = data.profile.auto_design_matching
    if (data.profile?.auto_trim_designs !== undefined)
      autoTrimDesignsEnabled.value = data.profile.auto_trim_designs
  } catch { /* leave default */ }
  try {
    let page = 1, results = []
    while (true) {
      const { data } = await shippingApi.stores({ page, page_size: 100 })
      results = results.concat(data.results ?? data)
      if (!data.next) break
      page++
    }
    stores.value = results
  } catch { stores.value = [] }
  fetchGroups()
})

// ── Saved designs — grouped by Store + SKU + Print Area ───────────────────────
// A SKU can accumulate many one-off personalization variants over time (each
// is its own SkuDesign row — see designs/services _find_sku_design), so a flat
// list would be dominated by whichever SKU has the most of them. Group instead;
// drill into one group to see its individual variants.
const storeFilter   = ref('')
const designSearch  = ref('')
const groups         = ref([])
const groupsCount    = ref(0)
const groupsLoading  = ref(false)
const groupsLoadingMore = ref(false)
const groupsPage     = ref(1)
const groupsHasNext  = ref(false)
const PAGE_SIZE = 100

async function fetchGroups(append = false) {
  if (append) groupsLoadingMore.value = true
  else groupsLoading.value = true
  error.value = ''
  try {
    const params = { page: groupsPage.value, page_size: PAGE_SIZE }
    if (storeFilter.value)  params.store  = storeFilter.value
    if (designSearch.value) params.search = designSearch.value
    const { data } = await designsApi.skuGroups(params)
    const results = data.results ?? data
    groups.value = append ? [...groups.value, ...results] : results
    groupsCount.value = data.count ?? groups.value.length
    groupsHasNext.value = !!data.next
  } catch { if (!append) groups.value = [] }
  finally { groupsLoading.value = false; groupsLoadingMore.value = false }
}

function searchGroups() {
  groupsPage.value = 1
  fetchGroups(false)
}
function loadMoreGroups() {
  if (!groupsHasNext.value) return
  groupsPage.value += 1
  fetchGroups(true)
}

function colorLabel(d) {
  if (d.color_scope === 'specific') return d.specific_color || t('designLibrary.colorScope.specific')
  if (d.color_scope === 'dark')  return t('designLibrary.colorScope.dark')
  if (d.color_scope === 'light') return t('designLibrary.colorScope.light')
  return t('designLibrary.colorScope.all')
}

// A design not actually used on a real order (auto- or manually-matched) in
// 30+ days gets flagged — a nudge to notice and clean up one-off
// personalization designs that will likely never match again. This is a
// display-only flag: matching itself never looks at it.
const STALE_DAYS = 30
function daysSince(iso) {
  return (Date.now() - new Date(iso).getTime()) / 86400000
}
function isStale(d) {
  return daysSince(d.last_used_at || d.created_at) > STALE_DAYS
}

const revealedIds = ref(new Set())
function revealVariant(id) {
  revealedIds.value = new Set(revealedIds.value).add(id)
}

// ── Group detail modal — every variant saved for one Store+SKU+Print Area ───
const detailModal       = ref(false)
const detailGroup        = ref(null)
const detailVariants     = ref([])
const detailCount        = ref(0)
const detailLoading      = ref(false)
const detailLoadingMore  = ref(false)
const detailPage         = ref(1)
const detailHasNext      = ref(false)

function openGroup(g) {
  detailGroup.value = g
  detailVariants.value = []
  detailPage.value = 1
  detailModal.value = true
  revealedIds.value = new Set()
  fetchDetail()
}

async function fetchDetail(append = false) {
  if (!detailGroup.value) return
  if (append) detailLoadingMore.value = true
  else detailLoading.value = true
  try {
    const g = detailGroup.value
    const params = {
      page: detailPage.value, page_size: PAGE_SIZE,
      sku: g.sku, print_area_name: g.print_area_name,
    }
    if (g.store) params.store = g.store
    const { data } = await designsApi.skuList(params)
    const results = data.results ?? data
    detailVariants.value = append ? [...detailVariants.value, ...results] : results
    detailCount.value = data.count ?? detailVariants.value.length
    detailHasNext.value = !!data.next
  } catch { if (!append) detailVariants.value = [] }
  finally { detailLoading.value = false; detailLoadingMore.value = false }
}
function loadMoreDetail() {
  if (!detailHasNext.value) return
  detailPage.value += 1
  fetchDetail(true)
}

async function deleteGroup(g) {
  if (!(await confirmDialog({
    title: t('designLibrary.deleteGroupTitle'),
    message: t('designLibrary.deleteGroupMessage', { count: g.count, sku: g.sku, printArea: g.print_area_name }),
    danger: true,
  }))) return
  try {
    const params = { sku: g.sku, print_area_name: g.print_area_name }
    if (g.store) params.store = g.store
    await designsApi.skuDeleteGroup(params)
    groups.value = groups.value.filter((x) => x !== g)
    groupsCount.value = groups.value.length
    if (detailModal.value && detailGroup.value === g) detailModal.value = false
  } catch {
    error.value = t('designLibrary.deleteFailed')
  }
}

async function deleteVariant(d) {
  if (!(await confirmDialog({
    title: t('designLibrary.deleteVariantTitle'),
    message: t('designLibrary.deleteVariantMessage', { fileName: d.file_name, sku: d.sku, printArea: d.print_area_name }),
    danger: true,
  }))) return
  try {
    await designsApi.skuDelete(d.id)
    detailVariants.value = detailVariants.value.filter((x) => x.id !== d.id)
    detailCount.value -= 1
    const g = groups.value.find((x) => x.sku === d.sku && x.print_area_name === d.print_area_name && x.store === d.store)
    if (g) g.count -= 1
    groupsCount.value = groups.value.length
  } catch {
    error.value = t('designLibrary.deleteFailed')
  }
}
</script>

<template>
  <div class="space-y-4">
    <div v-if="error"
      class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex justify-between">
      {{ error }}
      <button @click="error = ''" class="text-red-400 hover:text-red-600">✕</button>
    </div>

    <!-- ── Auto Design Matching / Auto-Trim Uploads ───────────────────────────── -->
    <div class="grid grid-cols-2 gap-4">
      <div class="card p-5">
        <div class="flex items-center justify-between gap-4">
          <div>
            <div class="font-semibold text-sm">{{ t('designLibrary.autoDesignMatching.label') }}</div>
            <div class="text-xs text-text-secondary mt-0.5">
              {{ t('designLibrary.autoDesignMatching.description') }}
            </div>
          </div>
          <button @click="autoDesignMatchEnabled = !autoDesignMatchEnabled; toggleAutoDesignMatch()"
            :disabled="autoDesignMatchSaving"
            class="relative shrink-0 w-11 h-6 rounded-full transition-colors duration-200 focus:outline-none disabled:opacity-50"
            :class="autoDesignMatchEnabled ? 'bg-accent' : 'bg-gray-300'">
            <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200"
              :class="autoDesignMatchEnabled ? 'translate-x-5' : 'translate-x-0'" />
          </button>
        </div>
      </div>

      <div class="card p-5">
        <div class="flex items-center justify-between gap-4">
          <div>
            <div class="font-semibold text-sm">{{ t('designLibrary.autoTrimUploads.label') }}</div>
            <div class="text-xs text-text-secondary mt-0.5">
              {{ t('designLibrary.autoTrimUploads.description') }}
            </div>
          </div>
          <button @click="autoTrimDesignsEnabled = !autoTrimDesignsEnabled; toggleAutoTrimDesigns()"
            :disabled="autoTrimDesignsSaving"
            class="relative shrink-0 w-11 h-6 rounded-full transition-colors duration-200 focus:outline-none disabled:opacity-50"
            :class="autoTrimDesignsEnabled ? 'bg-accent' : 'bg-gray-300'">
            <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200"
              :class="autoTrimDesignsEnabled ? 'translate-x-5' : 'translate-x-0'" />
          </button>
        </div>
      </div>
    </div>

    <!-- ── Saved Designs — grouped by SKU + Print Area ───────────────────────── -->
    <div class="card p-5 space-y-4">
      <h2 class="text-sm font-bold text-text-primary uppercase tracking-wide">
        {{ t('designLibrary.savedDesigns') }}
        <span class="font-normal text-text-secondary">{{ t('designLibrary.savedDesignsCount', { count: groupsCount }) }}</span>
      </h2>

      <div class="flex flex-wrap gap-2">
        <select v-model="storeFilter" @change="searchGroups"
          class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white">
          <option value="">{{ t('designLibrary.allStores') }}</option>
          <option v-for="s in stores" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
        <input v-model="designSearch" @keyup.enter="searchGroups"
          :placeholder="t('designLibrary.searchBySkuPlaceholder')"
          class="flex-1 min-w-[200px] rounded-lg border border-card-border px-3 py-2 text-sm" />
        <button @click="searchGroups" class="btn-secondary text-sm px-4">{{ t('designLibrary.search') }}</button>
      </div>

      <div v-if="groupsLoading" class="text-sm text-text-secondary py-4 text-center">{{ t('common.loading') }}</div>
      <div v-else-if="!groups.length" class="text-sm text-text-muted py-4 text-center">{{ t('designLibrary.noSavedDesigns') }}</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-xs font-semibold text-text-muted uppercase border-b border-card-border">
              <th class="py-2 pr-2"></th>
              <th class="py-2 pr-2">{{ t('designLibrary.store') }}</th>
              <th class="py-2 pr-2">{{ t('designLibrary.sku') }}</th>
              <th class="py-2 pr-2">{{ t('designLibrary.printArea') }}</th>
              <th class="py-2 pr-2">{{ t('designLibrary.variants') }}</th>
              <th class="py-2 pr-2"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="g in groups" :key="`${g.store}-${g.sku}-${g.print_area_name}`"
              class="border-b border-card-border cursor-pointer hover:bg-sidebar-bg" @click="openGroup(g)">
              <td class="py-2 pr-2">
                <img v-if="g.file" :src="g.file" :alt="g.file_name"
                  class="w-10 h-10 object-contain rounded border border-card-border" style="background-color:#049900" />
              </td>
              <td class="py-2 pr-2 whitespace-nowrap text-text-secondary">{{ g.store_name || t('designLibrary.global') }}</td>
              <td class="py-2 pr-2 font-mono text-xs">{{ g.sku }}</td>
              <td class="py-2 pr-2 whitespace-nowrap">{{ g.print_area_name }}</td>
              <td class="py-2 pr-2">
                <span class="badge bg-accent-light text-accent-dark">{{ g.count }}</span>
              </td>
              <td class="py-2 pr-2 text-right whitespace-nowrap">
                <button @click.stop="openGroup(g)" class="text-xs font-semibold text-accent hover:underline mr-3">{{ t('designLibrary.view') }}</button>
                <button @click.stop="deleteGroup(g)" class="text-xs font-semibold text-red-600 hover:underline">{{ t('designLibrary.deleteAll') }}</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="groups.length" class="flex items-center justify-between text-xs text-text-secondary pt-1">
        <span>{{ t('designLibrary.showingOf', { shown: groups.length, total: groupsCount }) }}</span>
        <button v-if="groupsHasNext" @click="loadMoreGroups" :disabled="groupsLoadingMore"
          class="px-3 py-1.5 rounded-lg border border-card-border hover:bg-sidebar-bg transition disabled:opacity-50">
          {{ groupsLoadingMore ? t('common.loading') : t('designLibrary.show100More') }}
        </button>
      </div>
    </div>

    <!-- ── Group detail modal — every variant for one Store+SKU+Print Area ──── -->
    <Teleport to="body">
      <div v-if="detailModal" class="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
        <div class="relative bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
          <div class="flex items-start justify-between px-5 py-4 border-b border-card-border shrink-0">
            <div>
              <h3 class="font-bold">{{ detailGroup?.sku }} — {{ detailGroup?.print_area_name }}</h3>
              <div class="text-xs text-text-secondary mt-0.5">
                {{ detailGroup?.store_name || t('designLibrary.global') }} · {{ t('designLibrary.savedVariantsCount', { count: detailCount }) }}
              </div>
            </div>
            <button @click="detailModal = false" class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
          </div>

          <div class="flex-1 overflow-y-auto p-4">
            <div v-if="detailLoading" class="text-sm text-text-secondary py-6 text-center">{{ t('common.loading') }}</div>
            <div v-else-if="!detailVariants.length" class="text-sm text-text-muted py-6 text-center">{{ t('designLibrary.noVariants') }}</div>
            <div v-else class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              <div v-for="d in detailVariants" :key="d.id" class="relative border border-card-border rounded-xl overflow-hidden">
                <button v-if="isStale(d) && !revealedIds.has(d.id)" @click="revealVariant(d.id)" :title="t('designLibrary.showDesign')"
                  class="absolute top-1.5 left-1.5 z-10 w-6 h-6 rounded-full bg-white/90 shadow flex items-center justify-center text-sm hover:bg-white">↻</button>

                <div v-if="isStale(d) && !revealedIds.has(d.id)"
                  class="aspect-square bg-red-600 flex flex-col items-center justify-center text-center p-3">
                  <div class="text-white font-bold text-sm leading-snug">
                    {{ t('designLibrary.staleWarning', { days: STALE_DAYS }) }}
                  </div>
                </div>
                <div v-else class="aspect-square flex items-center justify-center" style="background-color:#049900">
                  <img v-if="d.file" :src="d.file" :alt="d.file_name" class="max-w-full max-h-full object-contain" />
                </div>

                <div class="p-2.5 text-xs space-y-0.5">
                  <div><span class="text-text-muted">{{ t('designLibrary.color') }}</span> {{ colorLabel(d) }}</div>
                  <div class="truncate" :title="d.personalization_match">
                    <span class="text-text-muted">{{ t('designLibrary.personalization') }}</span> {{ d.personalization_match || '—' }}
                  </div>
                  <div class="text-text-muted">{{ new Date(d.created_at).toLocaleDateString('en-US') }}</div>
                  <button @click="deleteVariant(d)"
                    class="mt-1 w-full text-xs font-semibold text-red-600 hover:underline text-left">{{ t('common.delete') }}</button>
                </div>
              </div>
            </div>

            <div v-if="detailHasNext" class="pt-3 text-center">
              <button @click="loadMoreDetail" :disabled="detailLoadingMore"
                class="px-3 py-1.5 rounded-lg border border-card-border hover:bg-sidebar-bg transition disabled:opacity-50 text-xs">
                {{ detailLoadingMore ? t('common.loading') : t('designLibrary.show100More') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
