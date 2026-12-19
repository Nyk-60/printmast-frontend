<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { shippingApi } from '@/api/endpoints'
import { useDateRangeFilter, DATE_PRESETS } from '@/composables/useDateRangeFilter'
import ShippingStatsPanel from '@/components/ShippingStatsPanel.vue'

const { t } = useI18n()
const stores = ref([])
const dateFilter = useDateRangeFilter('all')

const filters = reactive({
  store: '',
})

const params = computed(() => ({
  date_from: dateFilter.range.value.from,
  date_to: dateFilter.range.value.to,
  store: filters.store,
}))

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

onMounted(loadStores)
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-center gap-2">
      <select v-model="dateFilter.preset.value"
        class="rounded-lg border border-card-border px-3 py-2 text-base bg-white text-text-primary">
        <option v-for="p in DATE_PRESETS" :key="p.value" :value="p.value">{{ p.label }}</option>
      </select>
      <template v-if="dateFilter.preset.value === 'custom'">
        <input type="date" v-model="dateFilter.customFrom.value"
          class="rounded-lg border border-card-border px-3 py-2 text-base bg-white text-text-primary" />
        <span class="text-text-muted text-base">{{ t('shippingStats.to') }}</span>
        <input type="date" v-model="dateFilter.customTo.value"
          class="rounded-lg border border-card-border px-3 py-2 text-base bg-white text-text-primary" />
      </template>
      <select v-model="filters.store"
        class="rounded-lg border border-card-border px-3 py-2 text-base bg-white text-text-primary">
        <option value="">{{ t('shippingStats.allStores') }}</option>
        <option v-for="s in stores" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
    </div>

    <ShippingStatsPanel :params="params" />
  </div>
</template>
