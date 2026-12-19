<script setup>
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { announcementsApi, subUsersApi } from '@/api/endpoints'
import { showToast } from '@/composables/useToast'
import { confirmDialog } from '@/composables/useConfirm'

const { t } = useI18n()

// ── List ──────────────────────────────────────────────────────────────────

const announcements = ref([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    const { data } = await announcementsApi.list()
    announcements.value = data.results ?? data
  } catch {
    error.value = t('printCenterAnnouncements.failedToLoad')
  } finally {
    loading.value = false
  }
}

const subUsers = ref([])
const subUserName = computed(() => {
  const map = new Map(subUsers.value.map((su) => [su.id, su.full_name || su.email]))
  return (id) => map.get(id) || `#${id}`
})

onMounted(async () => {
  load()
  try {
    const { data } = await subUsersApi.list()
    subUsers.value = data.results ?? data
  } catch { /* target names just fall back to "#id"; picker still works once retried */ }
})

function statusBadgeClass(status) {
  if (status === 'active')  return 'bg-emerald-100 text-emerald-800'
  if (status === 'expired') return 'bg-gray-100 text-gray-600'
  return 'bg-red-100 text-red-700' // removed
}

function targetSummary(a) {
  if (a.target_all) return t('printCenterAnnouncements.allCustomers')
  const n = a.target_ids.length
  return t('printCenterAnnouncements.customersCount', n, { n })
}

function fmtDate(iso) {
  return iso ? iso.slice(0, 16).replace('T', ' ') : '—'
}

// ── Create modal ──────────────────────────────────────────────────────────

const createModal   = ref(false)
const createForm    = ref({ title: '', body: '', target_all: true, target_ids: [], expires_at: '' })
const createLoading = ref(false)
const createError   = ref('')
const targetSearch  = ref('')

const filteredSubUsers = computed(() => {
  const q = targetSearch.value.trim().toLowerCase()
  if (!q) return subUsers.value
  return subUsers.value.filter((su) => (su.full_name || su.email).toLowerCase().includes(q))
})

function isTargetChecked(id) {
  return createForm.value.target_ids.includes(id)
}
function toggleTarget(id) {
  const ids = createForm.value.target_ids
  const idx = ids.indexOf(id)
  if (idx === -1) ids.push(id)
  else ids.splice(idx, 1)
}
function selectAllTargets() {
  createForm.value.target_ids = filteredSubUsers.value.map((su) => su.id)
}
function clearTargets() {
  createForm.value.target_ids = []
}

function openCreate() {
  createForm.value  = { title: '', body: '', target_all: true, target_ids: [], expires_at: '' }
  createError.value = ''
  targetSearch.value = ''
  createModal.value = true
}

const DURATION_PRESETS = computed(() => [
  { label: t('printCenterAnnouncements.createModal.durationPresets.oneDay'),    ms: 1 * 24 * 60 * 60 * 1000 },
  { label: t('printCenterAnnouncements.createModal.durationPresets.twoDays'),   ms: 2 * 24 * 60 * 60 * 1000 },
  { label: t('printCenterAnnouncements.createModal.durationPresets.threeDays'), ms: 3 * 24 * 60 * 60 * 1000 },
  { label: t('printCenterAnnouncements.createModal.durationPresets.oneWeek'),   ms: 7 * 24 * 60 * 60 * 1000 },
])

function pad(n) { return String(n).padStart(2, '0') }
function toLocalInputValue(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
function applyPreset(ms) {
  createForm.value.expires_at = toLocalInputValue(new Date(Date.now() + ms))
}

async function submitCreate() {
  if (!createForm.value.title.trim() || !createForm.value.body.trim()) {
    createError.value = t('printCenterAnnouncements.errors.titleAndMessageRequired')
    return
  }
  if (!createForm.value.expires_at) {
    createError.value = t('printCenterAnnouncements.errors.chooseExpiry')
    return
  }
  if (!createForm.value.target_all && !createForm.value.target_ids.length) {
    createError.value = t('printCenterAnnouncements.errors.selectAtLeastOneCustomer')
    return
  }
  createLoading.value = true
  createError.value = ''
  try {
    await announcementsApi.create({
      title: createForm.value.title.trim(),
      body: createForm.value.body.trim(),
      target_all: createForm.value.target_all,
      target_ids: createForm.value.target_all ? [] : createForm.value.target_ids,
      expires_at: new Date(createForm.value.expires_at).toISOString(),
    })
    showToast(t('printCenterAnnouncements.toasts.published'))
    createModal.value = false
    load()
  } catch (e) {
    const d = e?.response?.data
    createError.value = d?.title?.[0] ?? d?.body?.[0] ?? d?.expires_at?.[0] ?? d?.target_ids?.[0]
      ?? d?.detail ?? t('printCenterAnnouncements.errors.publishFailed')
  } finally {
    createLoading.value = false
  }
}

// ── View (reopen full detail) ──────────────────────────────────────────────

const viewModal = ref(null)

function openView(a) {
  viewModal.value = a
}

// ── Stop early / permanent delete ──────────────────────────────────────────

const actingId = ref(null)

async function stopEarly(a) {
  const ok = await confirmDialog({
    title: t('printCenterAnnouncements.confirmStop.title'),
    message: t('printCenterAnnouncements.confirmStop.message', { title: a.title }),
    danger: true,
  })
  if (!ok) return
  actingId.value = a.id
  try {
    const { data } = await announcementsApi.stop(a.id)
    showToast(t('printCenterAnnouncements.toasts.stopped'))
    if (viewModal.value?.id === a.id) viewModal.value = data
    load()
  } catch {
    error.value = t('printCenterAnnouncements.errors.stopFailed')
  } finally {
    actingId.value = null
  }
}

async function deletePermanently(a) {
  const ok = await confirmDialog({
    title: t('printCenterAnnouncements.confirmDelete.title'),
    message: t('printCenterAnnouncements.confirmDelete.message', { title: a.title }),
    danger: true,
  })
  if (!ok) return
  actingId.value = a.id
  try {
    await announcementsApi.delete(a.id)
    showToast(t('printCenterAnnouncements.toasts.deleted'))
    if (viewModal.value?.id === a.id) viewModal.value = null
    load()
  } catch {
    error.value = t('printCenterAnnouncements.errors.deleteFailed')
  } finally {
    actingId.value = null
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-end">
      <button @click="openCreate" class="btn-primary text-sm">+ {{ t('printCenterAnnouncements.newAnnouncement') }}</button>
    </div>

    <p class="text-sm text-text-secondary -mt-4">
      {{ t('printCenterAnnouncements.intro') }}
    </p>

    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <div v-if="loading" class="space-y-3">
      <div v-for="i in 3" :key="i" class="card p-4 h-20 animate-pulse bg-gray-100" />
    </div>

    <div v-else-if="!announcements.length" class="card p-12 text-center text-text-secondary">
      <div class="text-4xl mb-3">📢</div>
      <div class="font-semibold">{{ t('printCenterAnnouncements.empty.title') }}</div>
      <div class="text-sm mt-1">{{ t('printCenterAnnouncements.empty.subtitle') }}</div>
      <button @click="openCreate" class="btn-primary mt-4 text-sm">{{ t('printCenterAnnouncements.newAnnouncement') }}</button>
    </div>

    <div v-else class="card overflow-hidden">
      <table class="w-full text-sm">
        <thead class="bg-sidebar-bg text-text-secondary text-xs">
          <tr>
            <th class="text-left px-5 py-3">{{ t('printCenterAnnouncements.table.announcement') }}</th>
            <th class="text-left px-5 py-3">{{ t('printCenterAnnouncements.table.audience') }}</th>
            <th class="text-left px-5 py-3">{{ t('printCenterAnnouncements.table.status') }}</th>
            <th class="text-left px-5 py-3">{{ t('printCenterAnnouncements.table.expires') }}</th>
            <th class="text-right px-5 py-3">{{ t('printCenterAnnouncements.table.actions') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="a in announcements" :key="a.id" @click="openView(a)"
            class="border-t border-card-border hover:bg-sidebar-bg/40 transition align-top cursor-pointer">
            <td class="px-5 py-3 max-w-sm">
              <div class="font-medium truncate">{{ a.title }}</div>
              <div class="text-xs text-text-secondary mt-0.5 line-clamp-2">{{ a.body }}</div>
            </td>
            <td class="px-5 py-3 whitespace-nowrap">{{ targetSummary(a) }}</td>
            <td class="px-5 py-3">
              <span class="badge text-xs" :class="statusBadgeClass(a.status)">{{ a.status }}</span>
            </td>
            <td class="px-5 py-3 whitespace-nowrap text-text-secondary">{{ fmtDate(a.expires_at) }}</td>
            <td class="px-5 py-3">
              <div class="flex justify-end gap-1">
                <button v-if="a.status === 'active'" @click.stop="stopEarly(a)" :disabled="actingId === a.id"
                  class="btn-secondary text-xs py-1 px-2 text-amber-700">
                  {{ actingId === a.id ? '…' : t('printCenterAnnouncements.stop') }}
                </button>
                <button @click.stop="deletePermanently(a)" :disabled="actingId === a.id"
                  class="btn-secondary text-xs py-1 px-2 text-red-600">
                  {{ actingId === a.id ? '…' : t('printCenterAnnouncements.delete') }}
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <!-- ── New Announcement modal ────────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="createModal" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" @click.self="createModal = false">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div class="px-6 py-4 border-b border-card-border">
          <h3 class="font-semibold text-lg">{{ t('printCenterAnnouncements.newAnnouncement') }}</h3>
        </div>

        <div class="px-6 py-5 space-y-5">
          <div v-if="createError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
            {{ createError }}
          </div>

          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('printCenterAnnouncements.createModal.titleLabel') }}</label>
            <input v-model="createForm.title" type="text" maxlength="200" :placeholder="t('printCenterAnnouncements.createModal.titlePlaceholder')"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>

          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('printCenterAnnouncements.createModal.messageLabel') }}</label>
            <textarea v-model="createForm.body" rows="4" :placeholder="t('printCenterAnnouncements.createModal.messagePlaceholder')"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm resize-none"></textarea>
          </div>

          <!-- Audience -->
          <div>
            <label class="text-xs text-text-secondary block mb-1.5">{{ t('printCenterAnnouncements.createModal.audienceLabel') }}</label>
            <div class="flex gap-2 mb-2">
              <button type="button" @click="createForm.target_all = true"
                class="flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition"
                :class="createForm.target_all ? 'border-accent bg-accent/5 text-accent' : 'border-card-border text-text-primary hover:bg-sidebar-bg'">
                {{ t('printCenterAnnouncements.createModal.allCustomersOption') }}
              </button>
              <button type="button" @click="createForm.target_all = false"
                class="flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition"
                :class="!createForm.target_all ? 'border-accent bg-accent/5 text-accent' : 'border-card-border text-text-primary hover:bg-sidebar-bg'">
                {{ t('printCenterAnnouncements.createModal.specificCustomersOption') }}
              </button>
            </div>

            <div v-if="!createForm.target_all" class="rounded-lg border border-card-border p-2.5">
              <input v-model="targetSearch" type="text" :placeholder="t('printCenterAnnouncements.createModal.searchCustomersPlaceholder')"
                class="w-full rounded border border-card-border px-2 py-1.5 text-xs mb-2" />
              <div class="flex gap-3 mb-1.5 text-[11px] px-0.5">
                <button type="button" @click="selectAllTargets" class="text-accent hover:underline font-semibold">{{ t('printCenterAnnouncements.createModal.selectAll') }}</button>
                <button type="button" @click="clearTargets" class="text-text-secondary hover:underline font-semibold">{{ t('printCenterAnnouncements.createModal.clear') }}</button>
                <span class="ml-auto text-text-muted">{{ t('printCenterAnnouncements.createModal.selectedCount', { n: createForm.target_ids.length }) }}</span>
              </div>
              <div class="max-h-40 overflow-y-auto space-y-0.5">
                <label v-for="su in filteredSubUsers" :key="su.id"
                  class="flex items-center gap-2 text-sm py-1 px-1 rounded hover:bg-sidebar-bg cursor-pointer">
                  <input type="checkbox" class="accent-accent shrink-0" :checked="isTargetChecked(su.id)" @change="toggleTarget(su.id)" />
                  <span class="truncate">{{ su.full_name || su.email }}</span>
                </label>
                <div v-if="!filteredSubUsers.length" class="text-xs text-text-muted py-3 text-center">{{ t('printCenterAnnouncements.createModal.noCustomersFound') }}</div>
              </div>
            </div>
          </div>

          <!-- Duration -->
          <div>
            <label class="text-xs text-text-secondary block mb-1.5">{{ t('printCenterAnnouncements.createModal.activeUntilLabel') }}</label>
            <div class="flex gap-1.5 mb-2">
              <button v-for="p in DURATION_PRESETS" :key="p.label" type="button" @click="applyPreset(p.ms)"
                class="flex-1 rounded-lg border border-card-border px-2 py-1.5 text-xs font-medium text-text-primary hover:bg-sidebar-bg hover:border-accent transition">
                {{ p.label }}
              </button>
            </div>
            <input v-model="createForm.expires_at" type="datetime-local"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
        </div>

        <div class="px-6 py-4 border-t border-card-border flex justify-end gap-2">
          <button @click="createModal = false" class="btn-secondary text-sm">{{ t('printCenterAnnouncements.createModal.cancel') }}</button>
          <button @click="submitCreate" :disabled="createLoading" class="btn-primary text-sm">
            {{ createLoading ? t('printCenterAnnouncements.createModal.publishing') : t('printCenterAnnouncements.createModal.publish') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- ── View announcement modal (reopen full detail) ───────────────────────── -->
  <Teleport to="body">
    <div v-if="viewModal" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" @click.self="viewModal = null">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div class="px-6 py-5 bg-gradient-to-br from-accent/10 to-transparent">
          <div class="flex items-start justify-between gap-3">
            <div class="text-3xl mb-2">📢</div>
            <span class="badge text-xs shrink-0" :class="statusBadgeClass(viewModal.status)">{{ viewModal.status }}</span>
          </div>
          <h3 class="font-semibold text-lg text-text-primary">{{ viewModal.title }}</h3>
        </div>

        <div class="px-6 py-4 text-sm text-text-secondary whitespace-pre-wrap">{{ viewModal.body }}</div>

        <div class="px-6 pb-4 text-xs text-text-secondary space-y-1">
          <div><span class="text-text-muted">{{ t('printCenterAnnouncements.viewModal.audienceLabel') }}</span>
            {{ viewModal.target_all ? t('printCenterAnnouncements.allCustomers') : (viewModal.target_ids.map(subUserName).join(', ') || '—') }}
          </div>
          <div><span class="text-text-muted">{{ t('printCenterAnnouncements.viewModal.createdLabel') }}</span> {{ fmtDate(viewModal.created_at) }}</div>
          <div><span class="text-text-muted">{{ t('printCenterAnnouncements.viewModal.expiresLabel') }}</span> {{ fmtDate(viewModal.expires_at) }}</div>
        </div>

        <div class="px-6 py-4 border-t border-card-border flex justify-end gap-2">
          <button v-if="viewModal.status === 'active'" @click="stopEarly(viewModal)" :disabled="actingId === viewModal.id"
            class="btn-secondary text-sm text-amber-700">
            {{ actingId === viewModal.id ? '…' : t('printCenterAnnouncements.stop') }}
          </button>
          <button @click="deletePermanently(viewModal)" :disabled="actingId === viewModal.id"
            class="btn-secondary text-sm text-red-600">
            {{ actingId === viewModal.id ? '…' : t('printCenterAnnouncements.delete') }}
          </button>
          <button @click="viewModal = null" class="btn-primary text-sm">{{ t('printCenterAnnouncements.close') }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
