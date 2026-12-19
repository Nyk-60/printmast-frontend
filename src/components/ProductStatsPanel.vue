<script setup>
import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ordersApi } from '@/api/endpoints'
import OdometerNumber from '@/components/ui/OdometerNumber.vue'

const { t } = useI18n()

const props = defineProps({
  // Reactive filter params forwarded as-is to the product-stats endpoint
  // (date_from, date_to, store, sub_user — whichever the host page offers).
  params: { type: Object, required: true },
})

const loading  = ref(false)
const products = ref([])
const detailProduct = ref(null)

// Stagger cap — beyond this many cards the reveal animation no longer adds
// extra delay (a 300-product page would otherwise take too long to finish revealing).
const STAGGER_STEP = 55
const STAGGER_CAP = 40

async function load() {
  loading.value = true
  try {
    const { data } = await ordersApi.productStats(props.params)
    products.value = data
  } catch {
    products.value = []
  } finally {
    loading.value = false
  }
}

watch(() => ({ ...props.params }), load, { immediate: true, deep: true })

const categories = computed(() => {
  const byCategory = {}
  for (const p of products.value) {
    const name = p.category_name || t('productStatsPanel.uncategorized')
    const bucket = byCategory[name] || (byCategory[name] = { name, quantity: 0 })
    bucket.quantity += p.total_quantity
  }
  return Object.values(byCategory).sort((a, b) => b.quantity - a.quantity)
})

// One continuous front-to-back wave: category cards reveal first, then the
// product grid picks up the count where the category row left off — so the
// whole page cascades start-to-end instead of two groups animating at once.
function categoryRevealDelay(i) {
  return Math.min(i, STAGGER_CAP) * STAGGER_STEP + 'ms'
}
function productRevealDelay(i) {
  return Math.min(categories.value.length + i, STAGGER_CAP) * STAGGER_STEP + 'ms'
}

function openDetail(p) { detailProduct.value = p }
</script>

<template>
  <div class="space-y-6">

    <!-- Category totals — horizontally scrollable, most-sold first -->
    <div v-if="categories.length" class="flex gap-3 overflow-x-auto pb-1 -mx-1 px-1">
      <div v-for="(cat, i) in categories" :key="cat.name"
        class="stat-reveal rounded-xl border border-sky-200 bg-sky-50 w-44 shrink-0 select-none"
        :style="{ animationDelay: categoryRevealDelay(i) }">
        <div class="px-4 py-3 text-center">
          <div class="text-sm font-semibold text-sky-700 leading-tight line-clamp-2">{{ cat.name }}</div>
          <div class="text-3xl font-bold text-sky-900 mt-1"><OdometerNumber :value="cat.quantity" :boxed="false" /></div>
        </div>
      </div>
    </div>

    <!-- Product grid — wraps downward, never sideways, most-sold first -->
    <div v-if="loading" class="text-sm text-text-secondary text-center py-10">{{ t('common.loading') }}</div>
    <div v-else-if="!products.length" class="text-sm text-text-secondary text-center py-10">
      {{ t('productStatsPanel.noSalesInPeriod') }}
    </div>
    <div v-else class="grid gap-4" style="grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));">
      <div v-for="(p, i) in products" :key="p.pc_product_id"
        @click="openDetail(p)"
        class="stat-reveal rounded-xl border border-card-border overflow-hidden cursor-pointer select-none bg-white hover:border-accent hover:shadow-md transition"
        :style="{ animationDelay: productRevealDelay(i) }">
        <div class="aspect-square bg-gray-50 flex items-center justify-center overflow-hidden">
          <img v-if="p.image_url" :src="p.image_url" :alt="p.product_name" class="w-full h-full object-cover" />
          <span v-else class="text-text-muted text-xs">{{ t('productStatsPanel.noImage') }}</span>
        </div>
        <div class="p-3 text-center">
          <div class="text-sm font-semibold text-text-primary leading-tight line-clamp-2">{{ p.product_name }}</div>
          <div class="text-3xl font-bold text-text-primary mt-1"><OdometerNumber :value="p.total_quantity" :boxed="false" /></div>
        </div>
      </div>
    </div>

    <!-- Detail — opens as its own enlarged card instead of pushing the grid down -->
    <Teleport to="body">
      <div v-if="detailProduct" @click.self="detailProduct = null"
        class="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
        <div class="modal-pop bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] overflow-y-auto">
          <div class="relative aspect-square bg-gray-50 flex items-center justify-center overflow-hidden">
            <img v-if="detailProduct.image_url" :src="detailProduct.image_url" :alt="detailProduct.product_name"
              class="w-full h-full object-cover" />
            <span v-else class="text-text-muted text-sm">{{ t('productStatsPanel.noImage') }}</span>
            <button @click="detailProduct = null"
              class="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/50 text-white text-lg leading-none hover:bg-black/70 transition">✕</button>
          </div>
          <div class="p-5">
            <h3 class="font-bold text-lg leading-tight">{{ detailProduct.product_name }}</h3>
            <div class="text-sm text-text-secondary mt-0.5">{{ detailProduct.category_name }}</div>
            <div class="flex items-baseline gap-2 mt-3">
              <span class="text-4xl font-bold text-text-primary"><OdometerNumber :value="detailProduct.total_quantity" :boxed="false" /></span>
              <span class="text-xs text-text-muted">{{ t('productStatsPanel.unitsSold') }}</span>
            </div>

            <div v-if="detailProduct.variants?.length" class="mt-4 border-t border-card-border pt-3 space-y-1.5">
              <div v-for="v in detailProduct.variants" :key="v.size + '|' + v.color"
                class="flex items-center gap-2 text-sm">
                <span class="flex-1 min-w-0 truncate">{{ v.color || '—' }}</span>
                <span class="w-16 shrink-0 text-text-secondary text-right">{{ v.size || '—' }}</span>
                <span class="font-semibold text-text-primary shrink-0 w-10 text-right">{{ v.quantity }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

  </div>
</template>

<style scoped>
@keyframes statReveal {
  from { opacity: 0; transform: scale(0.82); }
  to   { opacity: 1; transform: scale(1); }
}
.stat-reveal {
  opacity: 0;
  animation: statReveal 0.32s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

@keyframes modalPop {
  from { opacity: 0; transform: scale(0.92); }
  to   { opacity: 1; transform: scale(1); }
}
.modal-pop {
  animation: modalPop 0.16s ease-out;
}
</style>
