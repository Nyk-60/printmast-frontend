<script setup>
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { pcTeamMembersApi } from '@/api/endpoints'
import { showToast } from '@/composables/useToast'

const { t } = useI18n()

// ── State ─────────────────────────────────────────────────────────────────────

const teamMembers = ref([])
const loading      = ref(true)
const error        = ref('')

const ACCESS_MODULES = computed(() => [
  t('pcTeamMembers.accessModules.orders'),
  t('pcTeamMembers.accessModules.production'),
  t('pcTeamMembers.accessModules.catalog'),
  t('pcTeamMembers.accessModules.shippingSettings'),
  t('pcTeamMembers.accessModules.customers'),
  t('pcTeamMembers.accessModules.stats'),
  t('pcTeamMembers.accessModules.balanceHistory'),
])
const RESTRICTED_MODULES = computed(() => [
  t('pcTeamMembers.restrictedModules.invoices'),
  t('pcTeamMembers.restrictedModules.itemReports'),
])

async function load() {
  loading.value = true
  error.value   = ''
  try {
    const { data } = await pcTeamMembersApi.list()
    teamMembers.value = data.results ?? data
  } catch {
    error.value = t('pcTeamMembers.failedToLoad')
  } finally {
    loading.value = false
  }
}

onMounted(load)

// ── Create modal ──────────────────────────────────────────────────────────────

const createModal   = ref(false)
const createForm    = ref({ email: '', full_name: '', password: '' })
const createLoading = ref(false)
const createError   = ref('')

function openCreate() {
  createForm.value  = { email: '', full_name: '', password: '' }
  createError.value = ''
  createModal.value = true
}

async function submitCreate() {
  createLoading.value = true
  createError.value   = ''
  try {
    await pcTeamMembersApi.create(createForm.value)
    showToast(t('pcTeamMembers.toasts.created'))
    createModal.value = false
    load()
  } catch (e) {
    createError.value = e?.response?.data?.detail
      ?? e?.response?.data?.email?.[0]
      ?? JSON.stringify(e?.response?.data)
      ?? t('pcTeamMembers.errors.createFailed')
  } finally {
    createLoading.value = false
  }
}

// ── Edit modal (email / name / password reset) ─────────────────────────────────

const editModal   = ref(false)
const editTarget  = ref(null)
const editForm    = ref({})
const editLoading = ref(false)
const editError   = ref('')

function openEdit(tm) {
  editTarget.value = tm
  editForm.value   = { email: tm.email ?? '', full_name: tm.full_name ?? '', password: '' }
  editError.value  = ''
  editModal.value  = true
}

async function saveEdit() {
  editLoading.value = true
  editError.value   = ''
  try {
    const payload = { ...editForm.value }
    if (!payload.password) delete payload.password
    await pcTeamMembersApi.update(editTarget.value.id, payload)
    showToast(t('pcTeamMembers.toasts.updated'))
    editModal.value = false
    load()
  } catch {
    editError.value = t('pcTeamMembers.errors.saveFailed')
  } finally {
    editLoading.value = false
  }
}

// ── Toggle active ─────────────────────────────────────────────────────────────

const togglingId = ref(null)

async function toggleActive(tm) {
  togglingId.value = tm.id
  try {
    await pcTeamMembersApi.update(tm.id, { is_active: !tm.is_active })
    showToast(t('pcTeamMembers.toasts.toggled', {
      email: tm.email,
      status: tm.is_active ? t('pcTeamMembers.statusWords.deactivated') : t('pcTeamMembers.statusWords.activated'),
    }))
    load()
  } catch {
    error.value = t('pcTeamMembers.errors.toggleFailed')
  } finally {
    togglingId.value = null
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-end">
      <button @click="openCreate" class="btn-primary text-sm">+ {{ t('pcTeamMembers.addTeamMember') }}</button>
    </div>

    <div class="-mt-4 space-y-2">
      <p class="text-sm text-text-secondary">{{ t('pcTeamMembers.accessIntro') }}</p>
      <div class="flex flex-wrap gap-1.5">
        <span v-for="m in ACCESS_MODULES"
          :key="m" class="badge text-xs bg-emerald-100 text-emerald-800">{{ m }}</span>
        <span v-for="m in RESTRICTED_MODULES" :key="m"
          class="badge text-xs bg-gray-100 text-gray-500 line-through" :title="t('pcTeamMembers.ownerOnlyTitle')">
          {{ m }}
        </span>
      </div>
      <p class="text-xs text-text-secondary">{{ t('pcTeamMembers.accessListFixedNote') }}</p>
    </div>

    <!-- Feedback -->
    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <!-- Loading -->
    <div v-if="loading" class="space-y-3">
      <div v-for="i in 3" :key="i" class="card p-4 h-20 animate-pulse bg-gray-100" />
    </div>

    <!-- Empty -->
    <div v-else-if="!teamMembers.length" class="card p-12 text-center text-text-secondary">
      <div class="text-4xl mb-3">🧑‍🤝‍🧑</div>
      <div class="font-semibold">{{ t('pcTeamMembers.empty.title') }}</div>
      <div class="text-sm mt-1">{{ t('pcTeamMembers.empty.subtitle') }}</div>
      <button @click="openCreate" class="btn-primary mt-4 text-sm">{{ t('pcTeamMembers.addTeamMember') }}</button>
    </div>

    <!-- Table -->
    <div v-else class="card overflow-hidden">
      <table class="w-full text-sm">
        <thead class="bg-sidebar-bg text-text-secondary text-xs">
          <tr>
            <th class="text-left px-5 py-3">{{ t('pcTeamMembers.table.nameEmail') }}</th>
            <th class="text-left px-5 py-3">{{ t('pcTeamMembers.table.status') }}</th>
            <th class="text-right px-5 py-3">{{ t('pcTeamMembers.table.actions') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="tm in teamMembers" :key="tm.id"
            class="border-t border-card-border hover:bg-sidebar-bg/40 transition">
            <td class="px-5 py-3">
              <div class="font-medium">{{ tm.full_name || '—' }}</div>
              <div class="text-xs text-text-secondary">{{ tm.email }}</div>
            </td>
            <td class="px-5 py-3">
              <span class="badge text-xs"
                :class="tm.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'">
                {{ tm.is_active ? t('pcTeamMembers.active') : t('pcTeamMembers.inactive') }}
              </span>
            </td>
            <td class="px-5 py-3">
              <div class="flex justify-end gap-1">
                <button @click="openEdit(tm)"   class="btn-secondary text-xs py-1 px-2">{{ t('common.edit') }}</button>
                <button @click="toggleActive(tm)" :disabled="togglingId === tm.id"
                  class="btn-secondary text-xs py-1 px-2"
                  :class="tm.is_active ? 'text-red-600' : 'text-emerald-600'">
                  {{ togglingId === tm.id ? '…' : (tm.is_active ? t('pcTeamMembers.deactivate') : t('pcTeamMembers.activate')) }}
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <!-- ── Create / Edit modal ─────────────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="createModal || editModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-5">
        <h3 class="font-semibold text-lg">
          {{ createModal ? t('pcTeamMembers.modal.newTeamMember') : t('pcTeamMembers.modal.editTitle', { email: editTarget?.email }) }}
        </h3>

        <div v-if="createError || editError"
          class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          {{ createModal ? createError : editError }}
        </div>

        <div class="space-y-3">
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('pcTeamMembers.modal.emailLabel') }}</label>
            <input v-model="(createModal ? createForm : editForm).email" type="email"
              autocomplete="off"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('pcTeamMembers.modal.fullNameLabel') }}</label>
            <input v-model="(createModal ? createForm : editForm).full_name" type="text"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="text-xs text-text-secondary block mb-1">
              {{ createModal ? t('pcTeamMembers.modal.passwordLabel') : t('pcTeamMembers.modal.newPasswordLabel') }}
            </label>
            <input v-model="(createModal ? createForm : editForm).password" type="password"
              autocomplete="new-password"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
        </div>

        <div class="flex justify-end gap-2">
          <button @click="createModal = false; editModal = false" class="btn-secondary text-sm">{{ t('common.cancel') }}</button>
          <button v-if="createModal" @click="submitCreate" :disabled="createLoading" class="btn-primary text-sm">
            {{ createLoading ? t('pcTeamMembers.modal.creating') : t('pcTeamMembers.modal.create') }}
          </button>
          <button v-else @click="saveEdit" :disabled="editLoading" class="btn-primary text-sm">
            {{ editLoading ? t('common.saving') : t('common.save') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
