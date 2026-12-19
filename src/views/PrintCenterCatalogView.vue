<script setup>
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { catalogApi } from '@/api/endpoints'
import ProductFormModal from '@/components/catalog/ProductFormModal.vue'
import { confirmDialog } from '@/composables/useConfirm'
import { showToast } from '@/composables/useToast'
import iconDownload from '@/assets/icons/download-catalog.png'

const { t } = useI18n()

// ── Feedback ──────────────────────────────────────────────────────────────────
const error   = ref('')

// ── Badge ─────────────────────────────────────────────────────────────────────
const badgeCls   = b => ({ popular: 'bg-blue-100 text-blue-700', new: 'bg-emerald-100 text-emerald-700', bestseller: 'bg-amber-100 text-amber-700' }[b] ?? '')
const badgeLabel = computed(() => ({
  popular: t('printCenterCatalog.badges.popular'),
  new: t('printCenterCatalog.badges.new'),
  bestseller: t('printCenterCatalog.badges.bestseller'),
}))

// ── Categories (for the parent/subcategory tree + filters) ────────────────────
const allCategories = ref([])
async function loadCategories() {
  try {
    const { data } = await catalogApi.categories()
    allCategories.value = data.results ?? data
  } catch { allCategories.value = [] }
}

// Builds a 2-level { ...category, count, children: [...] } tree from a flat
// product list (product.category is the category SLUG, as the list serializer
// sends it) — shared by both tabs below.
function buildCategoryTree(products) {
  const countBySlug = {}
  for (const p of products) {
    if (p.category) countBySlug[p.category] = (countBySlug[p.category] || 0) + 1
  }
  const tops = allCategories.value.filter(c => !c.parent)
  return tops.map(top => {
    const children = allCategories.value
      .filter(c => c.parent === top.id)
      .map(ch => ({ ...ch, count: countBySlug[ch.slug] || 0 }))
      .filter(ch => ch.count > 0)
    const ownCount = countBySlug[top.slug] || 0
    return { ...top, ownCount, count: ownCount + children.reduce((s, c) => s + c.count, 0), children }
  }).filter(t => t.count > 0)
}

// ─────────────────────────────────────────────────────────────────────────────
// MY CATALOG
// ─────────────────────────────────────────────────────────────────────────────

const myProducts = ref([])
const myLoading  = ref(true)

async function loadMyCatalog() {
  myLoading.value = true; error.value = ''
  try {
    const { data } = await catalogApi.myCatalog()
    myProducts.value = data.results ?? data
  } catch { error.value = t('printCenterCatalog.failedToLoadCatalog') }
  finally   { myLoading.value = false }
}

async function toggleActive(product) {
  try {
    await catalogApi.updateProduct(product.id, { is_active: !product.is_active })
    product.is_active = !product.is_active
  } catch { error.value = t('printCenterCatalog.failedToUpdateProduct') }
}

async function deleteProduct(product) {
  if (!(await confirmDialog({ title: t('printCenterCatalog.deleteProductConfirm', { name: product.name }), danger: true }))) return
  try {
    await catalogApi.deleteProduct(product.id)
    showToast(t('printCenterCatalog.productDeleted'))
    myProducts.value = myProducts.value.filter(p => p.id !== product.id)
  } catch { error.value = t('printCenterCatalog.deleteFailed') }
}

// ── Drag-and-drop reorder (My Catalog only — manual display order) ────────────
const dragProductId = ref(null)

function onDropReorder(target) {
  const draggedId = dragProductId.value
  dragProductId.value = null
  if (!draggedId || draggedId === target.id) return
  const dragged = myProducts.value.find(p => p.id === draggedId)
  if (!dragged || dragged.category !== target.category) return // only reorder within the same category

  const siblings = myProducts.value
    .filter(p => p.category === target.category && p.id !== draggedId)
    .sort((a, b) => a.sort_order - b.sort_order)
  const idx  = siblings.findIndex(p => p.id === target.id)
  const prev = siblings[idx - 1]
  const newOrder = prev ? (prev.sort_order + target.sort_order) / 2 : target.sort_order - 1000

  dragged.sort_order = newOrder
  myProducts.value = [...myProducts.value].sort((a, b) => a.sort_order - b.sort_order)

  catalogApi.updateProduct(draggedId, { sort_order: newOrder }).catch(() => {
    error.value = t('printCenterCatalog.failedToSaveOrder')
    loadMyCatalog()
  })
}

// ── My catalog filters ────────────────────────────────────────────────────────
const mySelectedCat     = ref(null) // a top-level OR child category slug, from the sidebar tree
const mySelectedBrand   = ref('')
const mySelectedAge     = ref('')
const mySelectedSubcat  = ref('') // free text — independent of the Category tree, same as Age
const mySearch          = ref('')

const myCategoryTree = computed(() => buildCategoryTree(myProducts.value))

// Clicking a top-level category matches it AND every one of its subcategories;
// clicking a child (from the sidebar tree) matches just itself.
const mySelectedSlugSet = computed(() => {
  if (!mySelectedCat.value) return null
  const top = myCategoryTree.value.find(t => t.slug === mySelectedCat.value)
  return top ? new Set([top.slug, ...top.children.map(c => c.slug)]) : new Set([mySelectedCat.value])
})

const myBrands = computed(() => {
  const s = new Set(myProducts.value.map(p => p.brand).filter(Boolean))
  return [...s].sort()
})

const myAges = computed(() => {
  const s = new Set(myProducts.value.map(p => p.age).filter(Boolean))
  return [...s].sort()
})

const mySubcatOptions = computed(() => {
  const s = new Set(myProducts.value.map(p => p.subcategory).filter(Boolean))
  return [...s].sort()
})

function myClearAllFilters() {
  mySelectedCat.value = null; mySelectedBrand.value = ''; mySelectedAge.value = ''
  mySelectedSubcat.value = ''; mySearch.value = ''
}

const myFiltered = computed(() => {
  let list = myProducts.value
  if (mySelectedSlugSet.value)  list = list.filter(p => mySelectedSlugSet.value.has(p.category))
  if (mySelectedBrand.value)    list = list.filter(p => p.brand === mySelectedBrand.value)
  if (mySelectedAge.value)      list = list.filter(p => p.age === mySelectedAge.value)
  if (mySelectedSubcat.value)   list = list.filter(p => p.subcategory === mySelectedSubcat.value)
  if (mySearch.value.trim()) {
    const q = mySearch.value.toLowerCase()
    list = list.filter(p => p.name.toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q))
  }
  return list
})

const myGrouped = computed(() => {
  if (mySelectedCat.value) {
    const cat = allCategories.value.find(c => c.slug === mySelectedCat.value)
    return [{ key: mySelectedCat.value, name: cat?.name || mySelectedCat.value, items: myFiltered.value }]
  }
  const map = {}; const order = []
  for (const p of myFiltered.value) {
    const key  = p.category || '__other__'
    const name = p.category_name || p.category || t('printCenterCatalog.uncategorized')
    if (!map[key]) { map[key] = { key, name, items: [] }; order.push(key) }
    map[key].items.push(p)
  }
  return order.map(k => map[k])
})

// ── Product modal ─────────────────────────────────────────────────────────────
const showModal   = ref(false)
const modalMode   = ref('create')
const modalTarget = ref(null)

function openCreate() {
  modalMode.value   = 'create'
  modalTarget.value = null
  showModal.value   = true
}

async function openEdit(product) {
  modalMode.value = 'edit'
  try {
    const { data } = await catalogApi.myCatalogProduct(product.id)
    modalTarget.value = data
  } catch { modalTarget.value = product }
  showModal.value = true
}

function onSaved() {
  showModal.value = false
  showToast(modalMode.value === 'create' ? t('printCenterCatalog.productCreated') : t('printCenterCatalog.productUpdated'))
  loadMyCatalog()
}

onMounted(() => { loadMyCatalog(); loadCategories() })

// ── Customer-facing catalog download (price list + logo) ──────────────────────
const quoteDownloading = ref(false)

async function downloadQuoteCatalog() {
  quoteDownloading.value = true
  try {
    const { data } = await catalogApi.exportQuoteCatalog()
    const url  = URL.createObjectURL(new Blob([data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }))
    const link = document.createElement('a')
    link.href     = url
    link.download = 'catalog.xlsx'
    link.click()
    URL.revokeObjectURL(url)
  } catch {
    error.value = t('printCenterCatalog.failedToGenerateCatalog')
  } finally {
    quoteDownloading.value = false
  }
}
</script>

<template>
  <div class="space-y-5">

    <!-- Header -->
    <div class="flex items-center justify-end flex-wrap gap-3">
      <div class="flex gap-2">
        <button @click="downloadQuoteCatalog" :disabled="quoteDownloading"
          class="btn-secondary text-sm disabled:opacity-50 flex items-center gap-1.5">
          <img :src="iconDownload" class="w-4 h-4 shrink-0" alt="" />
          {{ quoteDownloading ? t('printCenterCatalog.generating') : t('printCenterCatalog.downloadCatalog') }}
        </button>
        <button @click="openCreate" class="btn-primary  text-sm">{{ t('printCenterCatalog.addCustomProduct') }}</button>
      </div>
    </div>

    <!-- Feedback -->
    <div v-if="error"   class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <!-- ══ MY CATALOG ════════════════════════════════════════════════════════ -->
    <div class="flex gap-5 items-start">

      <!-- Sidebar -->
      <aside class="w-48 shrink-0 sticky top-4">
        <div class="card p-4">
          <p class="text-[10px] font-bold text-text-secondary uppercase tracking-widest mb-3">{{ t('printCenterCatalog.categoriesHeading') }}</p>
          <nav class="space-y-0.5">
            <button @click="mySelectedCat = null"
              class="flex items-center justify-between w-full px-3 py-2 rounded-lg text-sm transition"
              :class="!mySelectedCat ? 'bg-accent text-white font-semibold' : 'text-text-primary hover:bg-sidebar-bg'">
              <span>{{ t('printCenterCatalog.allProducts') }}</span>
              <span class="text-xs opacity-75">{{ myProducts.length }}</span>
            </button>
            <template v-for="cat in myCategoryTree" :key="cat.slug">
              <button @click="mySelectedCat = cat.slug"
                class="flex items-center justify-between w-full px-3 py-2 rounded-lg text-sm transition"
                :class="mySelectedCat === cat.slug ? 'bg-accent text-white font-semibold' : 'text-text-primary hover:bg-sidebar-bg'">
                <span class="truncate text-left">{{ cat.name }}</span>
                <span class="text-xs opacity-70 ml-1 shrink-0">{{ cat.count }}</span>
              </button>
              <button v-for="child in cat.children" :key="child.slug"
                @click="mySelectedCat = child.slug"
                class="flex items-center justify-between w-full pl-6 pr-3 py-1.5 rounded-lg text-xs transition"
                :class="mySelectedCat === child.slug ? 'bg-accent text-white font-semibold' : 'text-text-secondary hover:bg-sidebar-bg'">
                <span class="truncate text-left">{{ child.name }}</span>
                <span class="opacity-70 ml-1 shrink-0">{{ child.count }}</span>
              </button>
            </template>
          </nav>
        </div>
      </aside>

      <!-- Main -->
      <div class="flex-1 min-w-0 space-y-5">

        <!-- Search + filter -->
        <div class="flex flex-wrap items-end gap-3">
          <input v-model="mySearch" :placeholder="t('printCenterCatalog.searchMyCatalogPlaceholder')"
            class="flex-1 min-w-[160px] rounded-lg border border-card-border px-3 py-2 text-sm" />
          <label class="flex flex-col gap-0.5">
            <span class="text-[11px] text-text-secondary px-0.5">{{ t('printCenterCatalog.brand') }}</span>
            <select v-model="mySelectedBrand"
              class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white min-w-[110px]">
              <option value="">{{ t('printCenterCatalog.all') }}</option>
              <option v-for="b in myBrands" :key="b" :value="b">{{ b }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-0.5">
            <span class="text-[11px] text-text-secondary px-0.5">{{ t('printCenterCatalog.age') }}</span>
            <select v-model="mySelectedAge"
              class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white min-w-[110px]">
              <option value="">{{ t('printCenterCatalog.all') }}</option>
              <option v-for="a in myAges" :key="a" :value="a">{{ a }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-0.5">
            <span class="text-[11px] text-text-secondary px-0.5">{{ t('printCenterCatalog.subcategory') }}</span>
            <select v-model="mySelectedSubcat"
              class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white min-w-[140px]">
              <option value="">{{ t('printCenterCatalog.all') }}</option>
              <option v-for="s in mySubcatOptions" :key="s" :value="s">{{ s }}</option>
            </select>
          </label>
          <button v-if="mySelectedCat || mySelectedBrand || mySelectedAge || mySelectedSubcat || mySearch"
            @click="myClearAllFilters" class="text-sm text-accent hover:underline px-2">
            {{ t('printCenterCatalog.clearAll') }}
          </button>
        </div>

        <!-- Loading -->
        <div v-if="myLoading" class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
          <div v-for="i in 8" :key="i" class="card overflow-hidden animate-pulse">
            <div class="aspect-square bg-gray-100" />
            <div class="p-3 space-y-2">
              <div class="h-4 bg-gray-100 rounded w-3/4" />
              <div class="h-3 bg-gray-100 rounded w-1/2" />
            </div>
          </div>
        </div>

        <!-- Empty -->
        <div v-else-if="!myProducts.length" class="card p-12 text-center text-text-secondary">
          <div class="text-4xl mb-3">📦</div>
          <div class="font-semibold">{{ t('printCenterCatalog.myCatalogEmpty.title') }}</div>
          <div class="text-sm mt-1">{{ t('printCenterCatalog.myCatalogEmpty.subtitle') }}</div>
          <div class="flex gap-3 justify-center mt-4">
            <button @click="openCreate" class="btn-primary  text-sm">{{ t('printCenterCatalog.myCatalogEmpty.addCustom') }}</button>
          </div>
        </div>

        <div v-else-if="myFiltered.length === 0" class="card p-8 text-center text-text-secondary text-sm">
          {{ t('printCenterCatalog.noProductsMatchFilter') }}
        </div>

        <!-- Grouped sections -->
        <div v-else class="space-y-10">
          <section v-for="group in myGrouped" :key="group.key">
            <div class="flex items-baseline gap-2 mb-4">
              <h2 class="text-xl font-bold">{{ group.name }}</h2>
              <span class="text-sm text-text-muted">{{ group.items.length }}</span>
            </div>
            <div class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
              <article v-for="p in group.items" :key="p.id"
                @dragover.prevent
                @drop="onDropReorder(p)"
                class="group card overflow-hidden flex flex-col transition-shadow hover:shadow-lg"
                :class="[!p.is_active ? 'opacity-60' : '', dragProductId === p.id ? 'opacity-40' : '']">

                <!-- Square image -->
                <div class="relative bg-sidebar-bg overflow-hidden aspect-square shrink-0">
                  <img v-if="p.primary_image" :src="p.primary_image" :alt="p.name" draggable="false"
                    class="absolute inset-0 w-full h-full object-cover object-center transition-transform duration-[900ms] ease-out group-hover:scale-110" />
                  <div v-else
                    class="absolute inset-0 flex items-center justify-center text-text-muted text-xs">
                    {{ t('printCenterCatalog.noImage') }}
                  </div>
                  <span v-if="p.badge"
                    class="absolute top-2 left-2 text-[9px] font-bold px-2 py-0.5 rounded uppercase tracking-wide"
                    :class="badgeCls(p.badge)">
                    {{ badgeLabel[p.badge] ?? p.badge }}
                  </span>
                  <span v-if="!p.is_active"
                    class="absolute top-2 right-2 text-[9px] font-semibold px-1.5 py-0.5 rounded bg-gray-200 text-gray-600 uppercase">
                    {{ t('printCenterCatalog.off') }}
                  </span>
                  <span draggable="true" @dragstart="dragProductId = p.id"
                    class="absolute bottom-2 right-2 text-text-muted bg-white/80 rounded px-1 py-0.5 text-xs leading-none select-none cursor-grab active:cursor-grabbing"
                    :title="t('printCenterCatalog.dragToReorder')">⠿⠿</span>
                </div>

                <!-- Card body -->
                <div class="p-3 flex flex-col gap-2 flex-1">
                  <div class="text-sm font-semibold leading-tight line-clamp-2">{{ p.name }}</div>

                  <div class="text-xs text-text-secondary">
                    <template v-if="p.size_count">{{ p.size_count }} sizes · </template>
                    {{ p.color_count }} colors
                  </div>

                  <!-- Price -->
                  <div v-if="p.min_price != null" class="leading-none">
                    <div class="text-[10px] text-text-secondary">{{ t('printCenterCatalog.from') }}</div>
                    <div class="text-base font-bold">${{ Number(p.min_price).toFixed(2) }}</div>
                  </div>

                  <!-- Actions -->
                  <div class="mt-auto pt-1 flex gap-1.5">
                    <button @click="openEdit(p)" class="btn-secondary text-xs py-1.5 flex-1">{{ t('printCenterCatalog.edit') }}</button>
                    <button @click="toggleActive(p)"
                      class="btn-secondary text-xs py-1.5 px-2 shrink-0"
                      :class="p.is_active ? 'text-amber-600 hover:bg-amber-50' : 'text-emerald-600 hover:bg-emerald-50'">
                      {{ p.is_active ? t('printCenterCatalog.off') : t('printCenterCatalog.on') }}
                    </button>
                    <button @click="deleteProduct(p)"
                      class="btn-secondary text-xs py-1.5 px-2 shrink-0 text-red-500 hover:bg-red-50">
                      ✕
                    </button>
                  </div>
                </div>
              </article>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>

  <!-- Product Form Modal -->
  <ProductFormModal
    v-if="showModal"
    :mode="modalMode"
    role="print_center"
    :product="modalTarget"
    @saved="onSaved"
    @close="showModal = false"
  />

</template>
