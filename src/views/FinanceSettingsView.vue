<script setup>
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { financeApi } from '@/api/endpoints'

const { t } = useI18n()

const TABS = computed(() => [
  { name: 'finance-balance-history', label: t('financeSettings.tabs.balanceHistory') },
  { name: 'finance-invoices',        label: t('financeSettings.tabs.invoices') },
  { name: 'finance-item-reports',    label: t('financeSettings.tabs.itemReports') },
])

const unpaidCount = ref(0)

onMounted(async () => {
  try {
    const { data } = await financeApi.mySummary()
    unpaidCount.value = data.unpaid_invoice_count || 0
  } catch {
    unpaidCount.value = 0
  }
})
</script>

<template>
  <div class="space-y-6">
    <div class="flex border-b border-card-border">
      <RouterLink v-for="tab in TABS" :key="tab.name" :to="{ name: tab.name }"
        class="relative px-5 py-2.5 text-sm font-semibold border-b-2 transition border-transparent text-text-secondary hover:text-text-primary"
        active-class="!border-accent !text-accent">
        {{ tab.label }}
        <span v-if="tab.name === 'finance-invoices' && unpaidCount"
          class="ml-1 badge bg-red-500 text-white text-[10px] w-4 h-4 p-0 inline-flex items-center justify-center rounded-full align-top">
          {{ unpaidCount }}
        </span>
      </RouterLink>
    </div>

    <RouterView />
  </div>
</template>
