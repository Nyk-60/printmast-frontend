<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { shippingApi, subUsersApi } from '@/api/endpoints'
import { useDateRangeFilter, DATE_PRESETS } from '@/composables/useDateRangeFilter'
import ProductStatsPanel from '@/components/ProductStatsPanel.vue'

const stores = ref([])
const subUsers = ref([])
const dateFilter = useDateRangeFilter('all')

const filters = reactive({
  store: '',
  sub_user: '',
})

const params = computed(() => ({
  date_from: dateFilter.range.value.from,
  date_to: dateFilter.range.value.to,
  store: filters.store,
  sub_user: filters.sub_user,
}))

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

onMounted(loadFilters)
</script>

<template>
  <div class="space-y-6">
    <h1 class="text-xl font-bold text-text-primary">Product Stats</h1>

    <div class="flex flex-wrap items-center gap-2">
      <select v-model="dateFilter.preset.value"
        class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary">
        <option v-for="p in DATE_PRESETS" :key="p.value" :value="p.value">{{ p.label }}</option>
      </select>
      <template v-if="dateFilter.preset.value === 'custom'">
        <input type="date" v-model="dateFilter.customFrom.value"
          class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary" />
        <span class="text-text-muted text-sm">to</span>
        <input type="date" v-model="dateFilter.customTo.value"
          class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary" />
      </template>
      <select v-model="filters.store"
        class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary">
        <option value="">All Stores</option>
        <option v-for="s in stores" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
      <select v-model="filters.sub_user"
        class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary">
        <option value="">All Sellers</option>
        <option v-for="su in subUsers" :key="su.id" :value="su.id">{{ su.full_name || su.email }}</option>
      </select>
    </div>

    <ProductStatsPanel :params="params" />
  </div>
</template>
