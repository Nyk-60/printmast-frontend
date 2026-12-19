<script setup>
import { ref, reactive, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { financeApi, subUsersApi } from '@/api/endpoints'
import { usePeriodFilter } from '../finance/usePeriodFilter'
import PeriodFilterControl from '../finance/PeriodFilterControl.vue'

const { t } = useI18n()
const filter = usePeriodFilter()

const subUsers  = ref([])
const subUserId = ref('') // '' = all sub-users combined

const transactions = ref([])
const loading = ref(false)
const error = ref('')
const pagination = reactive({ count: 0, page: 1, page_size: 50 })

async function loadSubUsers() {
  try {
    const { data } = await subUsersApi.list()
    subUsers.value = data.results ?? data
  } catch {
    subUsers.value = []
  }
}

async function load() {
  loading.value = true
  try {
    const { data } = await financeApi.pcTransactions({
      report: 'items',
      from: filter.from.value, to: filter.to.value,
      sub_user: subUserId.value || undefined,
      page: pagination.page, page_size: pagination.page_size,
    })
    transactions.value = data.results
    pagination.count = data.count
    pagination.page = data.page
    pagination.page_size = data.page_size
  } catch {
    error.value = t('pcItemReports.errors.load')
  } finally {
    loading.value = false
  }
}

function signedAmount(tx) {
  return tx.type === 'debit' ? -Number(tx.amount) : Number(tx.amount)
}

async function download(fmt) {
  try {
    const { data } = await financeApi.pcDownload({
      format: fmt, report: 'items', from: filter.from.value, to: filter.to.value,
      sub_user: subUserId.value || undefined,
    })
    const ext  = fmt === 'xlsx' ? 'xlsx' : 'csv'
    const mime = fmt === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv'
    const url  = URL.createObjectURL(new Blob([data], { type: mime }))
    const a    = document.createElement('a')
    a.href     = url
    a.download = `item_report.${ext}`
    a.click()
    URL.revokeObjectURL(url)
  } catch {
    error.value = t('pcItemReports.errors.downloadFailed')
  }
}

function goPage(p) {
  const totalPages = Math.ceil(pagination.count / pagination.page_size)
  if (p < 1 || p > totalPages) return
  pagination.page = p
  load()
}

watch([() => filter.from.value, () => filter.to.value, subUserId], () => {
  pagination.page = 1
  load()
})

onMounted(() => {
  loadSubUsers()
  load()
})
</script>

<template>
  <div class="space-y-6">
    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
      {{ error }}
    </div>

    <PeriodFilterControl :filter="filter">
      <div>
        <label class="text-xs text-text-secondary block mb-1">{{ t('pcItemReports.customer') }}</label>
        <select v-model="subUserId" class="rounded-lg border border-card-border px-3 py-2 text-sm">
          <option value="">{{ t('pcItemReports.allCustomers') }}</option>
          <option v-for="su in subUsers" :key="su.id" :value="su.id">
            {{ su.full_name || su.email }}
          </option>
        </select>
      </div>
      <button @click="download('csv')"  class="btn-secondary text-sm">{{ t('pcItemReports.downloadCsv') }}</button>
      <button @click="download('xlsx')" class="btn-secondary text-sm">{{ t('pcItemReports.downloadExcel') }}</button>
    </PeriodFilterControl>

    <div class="card overflow-hidden">
      <div class="flex items-center justify-between px-5 py-3 border-b border-card-border">
        <h3 class="font-semibold">{{ t('pcItemReports.itemReport') }}</h3>
        <span class="text-xs text-text-secondary">{{ t('pcItemReports.totalCount', { count: pagination.count }) }}</span>
      </div>

      <div v-if="loading" class="px-5 py-10 text-center text-text-secondary text-sm">{{ t('common.loading') }}</div>
      <div v-else-if="!transactions.length" class="px-5 py-10 text-center text-text-secondary text-sm">
        {{ t('pcItemReports.noRecords') }}
      </div>

      <div v-else class="overflow-x-auto">
      <table class="w-full text-xs">
        <thead class="bg-sidebar-bg text-text-secondary">
          <tr>
            <th class="text-left px-3 py-2 whitespace-nowrap">{{ t('pcItemReports.columns.transactionId') }}</th>
            <th class="text-left px-3 py-2 whitespace-nowrap">{{ t('pcItemReports.columns.user') }}</th>
            <th class="text-left px-3 py-2 whitespace-nowrap">{{ t('pcItemReports.columns.orderNo') }}</th>
            <th class="text-left px-3 py-2 whitespace-nowrap">{{ t('pcItemReports.columns.shop') }}</th>
            <th class="text-left px-3 py-2 whitespace-nowrap">{{ t('pcItemReports.columns.pcLocalTime') }}</th>
            <th class="text-left px-3 py-2 whitespace-nowrap">{{ t('pcItemReports.columns.userLocalTime') }}</th>
            <th class="text-left px-3 py-2 whitespace-nowrap">{{ t('pcItemReports.columns.type') }}</th>
            <th class="text-left px-3 py-2">{{ t('pcItemReports.columns.productService') }}</th>
            <th class="text-right px-3 py-2 whitespace-nowrap">{{ t('pcItemReports.columns.qty') }}</th>
            <th class="text-left px-3 py-2">{{ t('pcItemReports.columns.size') }}</th>
            <th class="text-left px-3 py-2">{{ t('pcItemReports.columns.color') }}</th>
            <th class="text-right px-3 py-2 whitespace-nowrap">{{ t('pcItemReports.columns.amount') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="tx in transactions" :key="tx.id" class="border-t border-card-border hover:bg-sidebar-bg/50">
            <td class="px-3 py-2 font-mono text-text-secondary whitespace-nowrap">{{ tx.display_id }}</td>
            <td class="px-3 py-2 text-text-secondary whitespace-nowrap">{{ tx.user_label }}</td>
            <td class="px-3 py-2 text-text-secondary font-mono whitespace-nowrap">{{ tx.order_number }}</td>
            <td class="px-3 py-2 text-text-secondary whitespace-nowrap">{{ tx.shop }}</td>
            <td class="px-3 py-2 text-text-secondary whitespace-nowrap">{{ tx.pc_local_time }}</td>
            <td class="px-3 py-2 text-text-secondary whitespace-nowrap">{{ tx.user_local_time }}</td>
            <td class="px-3 py-2 text-text-secondary whitespace-nowrap">{{ tx.category_display || tx.type }}</td>
            <td class="px-3 py-2 text-text-secondary">{{ tx.product_name }}</td>
            <td class="px-3 py-2 text-right text-text-secondary">{{ tx.quantity }}</td>
            <td class="px-3 py-2 text-text-secondary">{{ tx.size }}</td>
            <td class="px-3 py-2 text-text-secondary">{{ tx.color }}</td>
            <td class="px-3 py-2 text-right font-semibold whitespace-nowrap" :class="signedAmount(tx) < 0 ? 'text-red-600' : 'text-emerald-600'">
              {{ signedAmount(tx) >= 0 ? '+' : '' }}${{ signedAmount(tx).toFixed(2) }}
            </td>
          </tr>
        </tbody>
      </table>
      </div>

      <div v-if="Math.ceil(pagination.count / pagination.page_size) > 1"
        class="flex items-center justify-between px-5 py-3 border-t border-card-border text-sm">
        <span class="text-text-secondary">
          {{ t('pcItemReports.pageOf', { page: pagination.page, total: Math.ceil(pagination.count / pagination.page_size) }) }}
        </span>
        <div class="flex gap-1">
          <button @click="goPage(pagination.page - 1)" :disabled="pagination.page === 1"
            class="px-3 py-1 rounded border border-card-border disabled:opacity-40 hover:bg-sidebar-bg transition text-xs">
            {{ t('pcItemReports.prev') }}
          </button>
          <button @click="goPage(pagination.page + 1)"
            :disabled="pagination.page >= Math.ceil(pagination.count / pagination.page_size)"
            class="px-3 py-1 rounded border border-card-border disabled:opacity-40 hover:bg-sidebar-bg transition text-xs">
            {{ t('pcItemReports.next') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
