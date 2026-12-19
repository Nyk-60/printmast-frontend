<script setup>
import { computed, ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { financeApi } from '@/api/endpoints'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const { t } = useI18n()

const ALL_TABS = computed(() => [
  { name: 'pc-finance-balance-history', label: t('pcFinanceSettings.tabs.balanceHistory') },
  { name: 'pc-finance-invoices',        label: t('pcFinanceSettings.tabs.invoices') },
  { name: 'pc-finance-item-reports',    label: t('pcFinanceSettings.tabs.itemReports') },
])

// A PC Team Member only ever sees Balance History — Invoices and Item
// Reports are blocked server-side too (IsPrintCenterOwnerOnly / the
// report=items check), this just keeps the tab from being offered at all.
const TABS = computed(() => auth.isPcTeamMember
  ? ALL_TABS.value.filter((tab) => tab.name === 'pc-finance-balance-history')
  : ALL_TABS.value)

const unpaidCount = ref(0)

onMounted(async () => {
  if (auth.isPcTeamMember) return
  try {
    const { data } = await financeApi.pcSummary()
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
        <span v-if="tab.name === 'pc-finance-invoices' && unpaidCount"
          class="ml-1 badge bg-red-500 text-white text-[10px] w-4 h-4 p-0 inline-flex items-center justify-center rounded-full align-top">
          {{ unpaidCount }}
        </span>
      </RouterLink>
    </div>

    <RouterView />
  </div>
</template>
