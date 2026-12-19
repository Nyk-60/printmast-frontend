<script setup>
import { ref, reactive, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { financeApi, subUsersApi } from '@/api/endpoints'
import { usePeriodFilter } from '../finance/usePeriodFilter'
import InvoiceCard from '../finance/InvoiceCard.vue'
import InvoiceDetailModal from '../finance/InvoiceDetailModal.vue'
import { showToast } from '@/composables/useToast'

const { t } = useI18n()
const router = useRouter()

// Invoices are strictly monthly records — only Year+Month from the shared
// filter are used, no range mode.
const filter = usePeriodFilter()
const anyPeriod = ref(true) // when true, ignore the year/month filter (show all periods)

const subUsers  = ref([])
const subUserId = ref('') // '' = all sub-users
const statusFilter = ref('') // '' = any status

const invoices = ref([])
const loading = ref(false)
const error = ref('')
const pagination = reactive({ count: 0, page: 1, page_size: 24 })

const selected = ref(null)
const acting = ref(false)

async function loadSubUsers() {
  try {
    const { data } = await subUsersApi.list()
    subUsers.value = data.results ?? data
  } catch {
    subUsers.value = []
  }
}

async function loadInvoices() {
  loading.value = true
  try {
    const params = {
      sub_user: subUserId.value || undefined,
      status: statusFilter.value || undefined,
      page: pagination.page, page_size: pagination.page_size,
    }
    if (!anyPeriod.value) {
      params.year = filter.year.value
      params.month = filter.month.value
    }
    const { data } = await financeApi.pcSubUserInvoices(params)
    invoices.value = data.results ?? data
    pagination.count = data.count ?? invoices.value.length
  } catch {
    error.value = t('pcInvoices.errors.loadInvoices')
  } finally {
    loading.value = false
  }
}

function openInvoice(inv) {
  selected.value = inv
}

async function markPaid(note) {
  const inv = selected.value
  acting.value = true
  try {
    const { data } = await financeApi.updateSubUserInvoice(inv.sub_user, inv.id, { status: 'paid', note })
    showToast(t('pcInvoices.markedPaidToast', {
      name: inv.sub_user_name || inv.sub_user_email,
      month: inv.period_month,
      year: inv.period_year,
    }))
    selected.value = data
    await loadInvoices()
  } catch {
    error.value = t('pcInvoices.errors.markPaid')
  } finally {
    acting.value = false
  }
}

async function revert() {
  const inv = selected.value
  acting.value = true
  try {
    const { data } = await financeApi.updateSubUserInvoice(inv.sub_user, inv.id, { status: 'pending' })
    showToast(t('pcInvoices.revertedToast', {
      name: inv.sub_user_name || inv.sub_user_email,
      month: inv.period_month,
      year: inv.period_year,
    }))
    selected.value = data
    await loadInvoices()
  } catch {
    error.value = t('pcInvoices.errors.revert')
  } finally {
    acting.value = false
  }
}

function viewInBalanceHistory() {
  const inv = selected.value
  router.push({
    name: 'pc-finance-balance-history',
    query: { year: inv.period_year, month: inv.period_month, sub_user: inv.sub_user },
  })
}

function goPage(p) {
  const totalPages = Math.ceil(pagination.count / pagination.page_size)
  if (p < 1 || p > totalPages) return
  pagination.page = p
  loadInvoices()
}

watch([() => filter.year.value, () => filter.month.value, anyPeriod, subUserId, statusFilter], () => {
  pagination.page = 1
  loadInvoices()
})

onMounted(() => {
  loadSubUsers()
  loadInvoices()
})
</script>

<template>
  <div class="space-y-6">
    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex justify-between">
      {{ error }}
      <button @click="error = ''" class="text-red-500">✕</button>
    </div>

    <!-- Filters -->
    <div class="card p-4 flex flex-wrap items-end gap-4">
      <div>
        <label class="text-xs text-text-secondary block mb-1">{{ t('pcInvoices.periodLabel') }}</label>
        <div class="flex gap-1 bg-sidebar-bg rounded-lg p-1">
          <button type="button" @click="anyPeriod = false"
            :class="!anyPeriod ? 'bg-white shadow text-accent-dark' : 'text-text-secondary'"
            class="px-3 py-1.5 rounded-md text-xs font-semibold transition">{{ t('pcInvoices.month') }}</button>
          <button type="button" @click="anyPeriod = true"
            :class="anyPeriod ? 'bg-white shadow text-accent-dark' : 'text-text-secondary'"
            class="px-3 py-1.5 rounded-md text-xs font-semibold transition">{{ t('pcInvoices.all') }}</button>
        </div>
      </div>
      <template v-if="!anyPeriod">
        <div>
          <label class="text-xs text-text-secondary block mb-1">{{ t('pcInvoices.year') }}</label>
          <select v-model="filter.year.value" class="rounded-lg border border-card-border px-3 py-2 text-sm">
            <option v-for="y in filter.years.value" :key="y" :value="y">{{ y }}</option>
          </select>
        </div>
        <div>
          <label class="text-xs text-text-secondary block mb-1">{{ t('pcInvoices.month') }}</label>
          <select v-model="filter.month.value" class="rounded-lg border border-card-border px-3 py-2 text-sm">
            <option v-for="m in filter.months" :key="m.value" :value="m.value">{{ m.label }}</option>
          </select>
        </div>
      </template>
      <div>
        <label class="text-xs text-text-secondary block mb-1">{{ t('pcInvoices.customer') }}</label>
        <select v-model="subUserId" class="rounded-lg border border-card-border px-3 py-2 text-sm">
          <option value="">{{ t('pcInvoices.allCustomers') }}</option>
          <option v-for="su in subUsers" :key="su.id" :value="su.id">{{ su.full_name || su.email }}</option>
        </select>
      </div>
      <div>
        <label class="text-xs text-text-secondary block mb-1">{{ t('pcInvoices.status') }}</label>
        <select v-model="statusFilter" class="rounded-lg border border-card-border px-3 py-2 text-sm">
          <option value="">{{ t('pcInvoices.statusAny') }}</option>
          <option value="pending">{{ t('pcInvoices.statusPending') }}</option>
          <option value="overdue">{{ t('pcInvoices.statusOverdue') }}</option>
          <option value="paid">{{ t('pcInvoices.statusPaid') }}</option>
        </select>
      </div>
    </div>

    <!-- Invoice cards -->
    <div>
      <div class="flex items-center justify-between mb-3">
        <h3 class="font-semibold">{{ t('pcInvoices.customerInvoices') }}</h3>
        <span class="text-xs text-text-secondary">{{ t('pcInvoices.totalCount', { count: pagination.count }) }}</span>
      </div>

      <div v-if="loading" class="px-5 py-10 text-center text-text-secondary text-sm">{{ t('common.loading') }}</div>
      <div v-else-if="!invoices.length" class="px-5 py-10 text-center text-text-secondary text-sm">
        {{ t('pcInvoices.noInvoices') }}
      </div>

      <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        <InvoiceCard v-for="inv in invoices" :key="inv.id" :invoice="inv" show-sub-user @click="openInvoice(inv)" />
      </div>

      <div v-if="Math.ceil(pagination.count / pagination.page_size) > 1"
        class="flex items-center justify-between mt-4 text-sm">
        <span class="text-text-secondary">
          {{ t('pcInvoices.pageOf', { page: pagination.page, total: Math.ceil(pagination.count / pagination.page_size) }) }}
        </span>
        <div class="flex gap-1">
          <button @click="goPage(pagination.page - 1)" :disabled="pagination.page === 1"
            class="px-3 py-1 rounded border border-card-border disabled:opacity-40 hover:bg-sidebar-bg transition text-xs">
            {{ t('pcInvoices.prev') }}
          </button>
          <button @click="goPage(pagination.page + 1)"
            :disabled="pagination.page >= Math.ceil(pagination.count / pagination.page_size)"
            class="px-3 py-1 rounded border border-card-border disabled:opacity-40 hover:bg-sidebar-bg transition text-xs">
            {{ t('pcInvoices.next') }}
          </button>
        </div>
      </div>
    </div>

    <InvoiceDetailModal :invoice="selected" can-manage :acting="acting"
      @close="selected = null" @mark-paid="markPaid" @revert="revert"
      @view-balance-history="viewInBalanceHistory" />
  </div>
</template>
