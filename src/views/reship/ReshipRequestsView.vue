<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { reshipApi } from '@/api/endpoints'
import { useAuthStore } from '@/stores/auth'
import ReshipRequestCard from './ReshipRequestCard.vue'
import ReshipRequestDetailModal from './ReshipRequestDetailModal.vue'
import { showToast } from '@/composables/useToast'

const { t } = useI18n()
const auth = useAuthStore()
const canManage = computed(() => auth.isPrintCenter)
const route = useRoute()
const router = useRouter()

const activeTab = ref('new') // 'new' | 'completed'
const statusFilter = ref('') // completed tab only: '' | 'approved' | 'rejected'
const typeFilter = ref('') // '' | 'reship' | 'refund'
const search = ref('')

const requests = ref([])
const loading = ref(false)
const error = ref('')
const pagination = reactive({ count: 0, page: 1, page_size: 24 })

const selected = ref(null)
const acting = ref(false)

const now = ref(Date.now())
let tickHandle = null

async function load() {
  loading.value = true
  try {
    const params = {
      search: search.value || undefined,
      request_type: typeFilter.value || undefined,
      page: pagination.page, page_size: pagination.page_size,
    }
    if (activeTab.value === 'new') {
      params.status = 'pending'
    } else {
      params.status = statusFilter.value || undefined
    }
    const { data } = await reshipApi.list(params)
    let results = data.results ?? data
    if (activeTab.value === 'completed') {
      results = results.filter((r) => r.status !== 'pending')
    }
    requests.value = results
    pagination.count = data.count ?? results.length
  } catch {
    error.value = t('reship.list.loadFailed')
  } finally {
    loading.value = false
  }
}

function openRequest(req) {
  selected.value = req
}

async function approve() {
  acting.value = true
  try {
    const { data } = await reshipApi.approve(selected.value.id)
    showToast(data.shipstation_synced
      ? t('reship.list.approvedSynced', { orderNumber: data.order_number, newOrderNumber: data.new_order_number })
      : t('reship.list.approvedSyncFailed', { orderNumber: data.order_number, newOrderNumber: data.new_order_number, error: data.shipstation_sync_error }))
    selected.value = data
    await load()
  } catch {
    error.value = t('reship.list.approveFailed')
  } finally {
    acting.value = false
  }
}

async function reject(note) {
  acting.value = true
  try {
    const { data } = await reshipApi.reject(selected.value.id, note)
    showToast(t('reship.list.rejected', { orderNumber: data.order_number }))
    selected.value = data
    await load()
  } catch {
    error.value = t('reship.list.rejectFailed')
  } finally {
    acting.value = false
  }
}

async function retryPush() {
  acting.value = true
  try {
    const { data } = await reshipApi.retryPush(selected.value.id)
    showToast(data.shipstation_synced
      ? t('reship.list.retrySynced', { orderNumber: data.order_number })
      : t('reship.list.retryStillFailed', { error: data.shipstation_sync_error }))
    selected.value = data
    await load()
  } catch (e) {
    error.value = e?.response?.data?.detail || t('reship.list.retryPushFailed')
  } finally {
    acting.value = false
  }
}

function goPage(p) {
  const totalPages = Math.ceil(pagination.count / pagination.page_size)
  if (p < 1 || p > totalPages) return
  pagination.page = p
  load()
}

watch([activeTab, statusFilter, typeFilter], () => {
  pagination.page = 1
  load()
})

let searchDebounce = null
watch(search, () => {
  clearTimeout(searchDebounce)
  searchDebounce = setTimeout(() => { pagination.page = 1; load() }, 400)
})

onMounted(() => {
  load()
  tickHandle = setInterval(() => { now.value = Date.now() }, 60000)
  // Deep-linked from a Notification bell click (/reship-requests/:id) — open
  // that one request directly regardless of which tab/filters it falls under.
  if (route.params.id) {
    reshipApi.get(route.params.id).then(({ data }) => {
      selected.value = data
      router.replace({ name: 'reship-requests' })
    }).catch(() => {})
  }
})
onUnmounted(() => {
  if (tickHandle) clearInterval(tickHandle)
})
</script>

<template>
  <div class="space-y-6">
    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex justify-between">
      {{ error }}
      <button @click="error = ''" class="text-red-500">✕</button>
    </div>

    <div class="flex border-b border-card-border">
      <button @click="activeTab = 'new'"
        class="relative px-5 py-2.5 text-sm font-semibold border-b-2 transition"
        :class="activeTab === 'new' ? 'border-accent text-accent' : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('reship.list.tabNew') }}
      </button>
      <button @click="activeTab = 'completed'"
        class="relative px-5 py-2.5 text-sm font-semibold border-b-2 transition"
        :class="activeTab === 'completed' ? 'border-accent text-accent' : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('reship.list.tabCompleted') }}
      </button>
    </div>

    <div class="card p-4 flex flex-wrap items-end gap-4">
      <div class="flex-1 min-w-[200px]">
        <label class="text-xs text-text-secondary block mb-1">{{ t('reship.list.searchLabel') }}</label>
        <input v-model="search" type="text" :placeholder="t('reship.list.searchPlaceholder')"
          class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
      </div>
      <div v-if="activeTab === 'completed'">
        <label class="text-xs text-text-secondary block mb-1">{{ t('reship.list.statusLabel') }}</label>
        <select v-model="statusFilter" class="rounded-lg border border-card-border px-3 py-2 text-sm">
          <option value="">{{ t('reship.list.all') }}</option>
          <option value="approved">{{ t('reship.status.approved') }}</option>
          <option value="rejected">{{ t('reship.status.rejected') }}</option>
        </select>
      </div>
      <div>
        <label class="text-xs text-text-secondary block mb-1">{{ t('reship.list.typeLabel') }}</label>
        <select v-model="typeFilter" class="rounded-lg border border-card-border px-3 py-2 text-sm">
          <option value="">{{ t('reship.list.all') }}</option>
          <option value="reship">{{ t('reship.requestType.reship') }}</option>
          <option value="refund">{{ t('reship.requestType.refund') }}</option>
        </select>
      </div>
    </div>

    <div v-if="loading" class="px-5 py-10 text-center text-text-secondary text-sm">{{ t('common.loading') }}</div>
    <div v-else-if="!requests.length" class="px-5 py-10 text-center text-text-secondary text-sm">
      {{ activeTab === 'new' ? t('reship.list.noNewRequests') : t('reship.list.noRequests') }}
    </div>
    <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
      <ReshipRequestCard v-for="r in requests" :key="r.id" :request="r" :now="now" @click="openRequest(r)" />
    </div>

    <div v-if="Math.ceil(pagination.count / pagination.page_size) > 1"
      class="flex items-center justify-between text-sm">
      <span class="text-text-secondary">
        {{ t('reship.list.pageOf', { page: pagination.page, total: Math.ceil(pagination.count / pagination.page_size) }) }}
      </span>
      <div class="flex gap-1">
        <button @click="goPage(pagination.page - 1)" :disabled="pagination.page === 1"
          class="px-3 py-1 rounded border border-card-border disabled:opacity-40 hover:bg-sidebar-bg transition text-xs">
          {{ t('reship.list.prev') }}
        </button>
        <button @click="goPage(pagination.page + 1)"
          :disabled="pagination.page >= Math.ceil(pagination.count / pagination.page_size)"
          class="px-3 py-1 rounded border border-card-border disabled:opacity-40 hover:bg-sidebar-bg transition text-xs">
          {{ t('reship.list.next') }}
        </button>
      </div>
    </div>

    <ReshipRequestDetailModal :request="selected" :can-manage="canManage" :acting="acting"
      @close="selected = null" @approve="approve" @reject="reject" @retry-push="retryPush" />
  </div>
</template>
