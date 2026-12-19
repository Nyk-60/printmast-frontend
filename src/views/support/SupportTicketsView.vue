<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { supportApi } from '@/api/endpoints'
import { useAuthStore } from '@/stores/auth'
import SupportTicketCard from './SupportTicketCard.vue'
import SupportCreateModal from './SupportCreateModal.vue'
import SupportTicketDetailModal from './SupportTicketDetailModal.vue'

const { t } = useI18n()
const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const activeTab = ref('open') // 'open' | 'resolved'
const search = ref('')

const tickets = ref([])
const loading = ref(false)
const error = ref('')
const pagination = reactive({ count: 0, page: 1, page_size: 24 })

const selected = ref(null)
const createOpen = ref(false)

const now = ref(Date.now())
let tickHandle = null

async function load() {
  loading.value = true
  try {
    const { data } = await supportApi.list({
      status: activeTab.value,
      search: search.value || undefined,
      page: pagination.page, page_size: pagination.page_size,
    })
    tickets.value = data.results ?? data
    pagination.count = data.count ?? tickets.value.length
  } catch {
    error.value = t('support.loadFailed')
  } finally {
    loading.value = false
  }
}

async function openTicket(ticket) {
  const { data } = await supportApi.get(ticket.id)
  selected.value = data
}

function onTicketUpdated(data) {
  selected.value = data
  load()
}

function onTicketDeleted() {
  selected.value = null
  load()
}

function onCreated() {
  activeTab.value = 'open'
  load()
}

function goPage(p) {
  const totalPages = Math.ceil(pagination.count / pagination.page_size)
  if (p < 1 || p > totalPages) return
  pagination.page = p
  load()
}

watch(activeTab, () => { pagination.page = 1; load() })

let searchDebounce = null
watch(search, () => {
  clearTimeout(searchDebounce)
  searchDebounce = setTimeout(() => { pagination.page = 1; load() }, 400)
})

onMounted(() => {
  load()
  tickHandle = setInterval(() => { now.value = Date.now() }, 60000)
  if (route.params.id) {
    supportApi.get(route.params.id).then(({ data }) => {
      selected.value = data
      router.replace({ name: 'support' })
    }).catch(() => {})
  }
})
onUnmounted(() => {
  if (tickHandle) clearInterval(tickHandle)
})
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-end">
      <button v-if="!auth.isPrintCenter" @click="createOpen = true" class="btn-primary text-sm">
        {{ t('support.newTicketButton') }}
      </button>
    </div>

    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex justify-between">
      {{ error }}
      <button @click="error = ''" class="text-red-500">✕</button>
    </div>

    <div class="flex border-b border-card-border">
      <button @click="activeTab = 'open'"
        class="relative px-5 py-2.5 text-sm font-semibold border-b-2 transition"
        :class="activeTab === 'open' ? 'border-accent text-accent' : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('support.tabOpen') }}
      </button>
      <button @click="activeTab = 'resolved'"
        class="relative px-5 py-2.5 text-sm font-semibold border-b-2 transition"
        :class="activeTab === 'resolved' ? 'border-accent text-accent' : 'border-transparent text-text-secondary hover:text-text-primary'">
        {{ t('support.tabResolved') }}
      </button>
    </div>

    <div class="card p-4">
      <label class="text-xs text-text-secondary block mb-1">{{ t('support.searchPlaceholder') }}</label>
      <input v-model="search" type="text" :placeholder="t('support.searchPlaceholder')"
        class="w-full max-w-sm rounded-lg border border-card-border px-3 py-2 text-sm" />
    </div>

    <div v-if="loading" class="px-5 py-10 text-center text-text-secondary text-sm">{{ t('common.loading') }}</div>
    <div v-else-if="!tickets.length" class="px-5 py-10 text-center text-text-secondary text-sm">
      {{ activeTab === 'open' ? t('support.noOpenTickets') : t('support.noResolvedTickets') }}
    </div>
    <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
      <SupportTicketCard v-for="ticket in tickets" :key="ticket.id" :ticket="ticket" :now="now" @click="openTicket(ticket)" />
    </div>

    <div v-if="Math.ceil(pagination.count / pagination.page_size) > 1"
      class="flex items-center justify-between text-sm">
      <span class="text-text-secondary">
        {{ t('support.pageOf', { page: pagination.page, total: Math.ceil(pagination.count / pagination.page_size) }) }}
      </span>
      <div class="flex gap-1">
        <button @click="goPage(pagination.page - 1)" :disabled="pagination.page === 1"
          class="px-3 py-1 rounded border border-card-border disabled:opacity-40 hover:bg-sidebar-bg transition text-xs">
          {{ t('support.prev') }}
        </button>
        <button @click="goPage(pagination.page + 1)"
          :disabled="pagination.page >= Math.ceil(pagination.count / pagination.page_size)"
          class="px-3 py-1 rounded border border-card-border disabled:opacity-40 hover:bg-sidebar-bg transition text-xs">
          {{ t('support.next') }}
        </button>
      </div>
    </div>

    <SupportCreateModal :open="createOpen" @close="createOpen = false" @created="onCreated" />
    <SupportTicketDetailModal :ticket="selected" @close="selected = null" @updated="onTicketUpdated" @deleted="onTicketDeleted" />
  </div>
</template>
