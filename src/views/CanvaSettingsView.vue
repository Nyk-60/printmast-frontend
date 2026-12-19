<script setup>
import { ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { canvaApi } from '@/api/endpoints'
import { showToast } from '@/composables/useToast'
import { confirmDialog } from '@/composables/useConfirm'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

// ── Connection — this customer's own Canva account ─────────────────────────────

const loading    = ref(true)
const connected  = ref(false)
const connecting = ref(false)
const error      = ref('')

async function loadConnection() {
  try {
    const { data } = await canvaApi.connection()
    connected.value = data.connected
  } catch {
    error.value = t('canvaSettings.failedToLoad')
  }
}

async function connect() {
  connecting.value = true
  try {
    const { data } = await canvaApi.oauthStart()
    window.location.href = data.authorize_url
  } catch {
    showToast(t('canvaSettings.failedToStartConnect'), { type: 'error' })
    connecting.value = false
  }
}

async function disconnect() {
  if (!(await confirmDialog({
    title: t('canvaSettings.disconnectConfirmTitle'),
    message: t('canvaSettings.disconnectConfirmMessage'),
    danger: true,
  }))) return
  try {
    await canvaApi.disconnect()
    connected.value = false
    showToast(t('canvaSettings.disconnected'))
  } catch {
    showToast(t('canvaSettings.failedToLoad'), { type: 'error' })
  }
}

// ── Design mappings — this customer's own SKU → Canva design list ─────────────

const mappings = ref([])

async function loadMappings() {
  try {
    const { data } = await canvaApi.mappings()
    mappings.value = data
  } catch {
    showToast(t('canvaSettings.failedToLoadMappings'), { type: 'error' })
  }
}

const formOpen   = ref(false)
const formTarget = ref(null)
const form = ref({ sku: '', canva_design_id: '', label: '' })
const formSaving = ref(false)
const formError  = ref('')

function openCreateForm() {
  formTarget.value = null
  form.value = { sku: '', canva_design_id: '', label: '' }
  formError.value = ''
  formOpen.value = true
}

function openEditForm(mapping) {
  formTarget.value = mapping
  form.value = { sku: mapping.sku, canva_design_id: mapping.canva_design_id, label: mapping.label }
  formError.value = ''
  formOpen.value = true
}

async function saveForm() {
  formSaving.value = true
  formError.value = ''
  try {
    if (formTarget.value) {
      await canvaApi.updateMapping(formTarget.value.id, form.value)
    } else {
      await canvaApi.createMapping(form.value)
    }
    formOpen.value = false
    loadMappings()
  } catch (e) {
    formError.value = e?.response?.data?.detail
      ?? Object.values(e?.response?.data || {})[0]?.[0]
      ?? t('canvaSettings.failedToSaveMapping')
  } finally {
    formSaving.value = false
  }
}

async function toggleActive(mapping) {
  try {
    await canvaApi.updateMapping(mapping.id, { is_active: !mapping.is_active })
    mapping.is_active = !mapping.is_active
  } catch {
    showToast(t('canvaSettings.failedToSaveMapping'), { type: 'error' })
  }
}

async function deleteMapping(mapping) {
  if (!(await confirmDialog({
    title: t('canvaSettings.deleteConfirmTitle'),
    message: mapping.sku,
    danger: true,
  }))) return
  try {
    await canvaApi.deleteMapping(mapping.id)
    mappings.value = mappings.value.filter(m => m.id !== mapping.id)
  } catch {
    showToast(t('canvaSettings.failedToDeleteMapping'), { type: 'error' })
  }
}

onMounted(async () => {
  loading.value = true
  if (route.query.connected === '1') {
    showToast(t('canvaSettings.connected'))
    router.replace({ query: {} })
  }
  await Promise.all([loadConnection(), loadMappings()])
  loading.value = false
})
</script>

<template>
  <div class="space-y-6 max-w-3xl">

    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <!-- Connection card -->
    <div class="card p-5 space-y-3">
      <h2 class="font-semibold">{{ t('canvaSettings.title') }}</h2>
      <p class="text-sm text-text-secondary">{{ t('canvaSettings.explainer') }}</p>

      <div v-if="!loading" class="flex items-center justify-between pt-1">
        <span class="text-sm font-semibold" :class="connected ? 'text-emerald-600' : 'text-text-muted'">
          {{ connected ? t('canvaSettings.connected') : t('canvaSettings.notConnected') }}
        </span>
        <button v-if="!connected" @click="connect" :disabled="connecting" class="btn-primary text-sm disabled:opacity-50">
          {{ t('canvaSettings.connectButton') }}
        </button>
        <button v-else @click="disconnect" class="btn-secondary text-sm text-red-600 hover:bg-red-50">
          {{ t('canvaSettings.disconnectButton') }}
        </button>
      </div>
    </div>

    <!-- Design mappings -->
    <div class="card p-5 space-y-3">
      <div class="flex items-center justify-between">
        <h2 class="font-semibold">{{ t('canvaSettings.mappingsHeading') }}</h2>
        <button @click="openCreateForm" class="btn-primary text-sm">{{ t('canvaSettings.addMapping') }}</button>
      </div>

      <div v-if="!mappings.length" class="text-sm text-text-muted py-4 text-center">
        {{ t('canvaSettings.mappingsEmpty') }}
      </div>
      <table v-else class="w-full text-sm">
        <thead class="text-xs text-text-secondary">
          <tr class="border-b border-card-border">
            <th class="text-left py-2 font-medium">{{ t('canvaSettings.skuField') }}</th>
            <th class="text-left py-2 font-medium">{{ t('canvaSettings.canvaDesignIdField') }}</th>
            <th class="text-left py-2 font-medium">{{ t('canvaSettings.labelField') }}</th>
            <th class="w-24"></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-card-border">
          <tr v-for="m in mappings" :key="m.id" :class="!m.is_active ? 'opacity-50' : ''">
            <td class="py-2 font-mono text-xs">{{ m.sku }}</td>
            <td class="py-2 font-mono text-xs">
              <a :href="`https://www.canva.com/design/${m.canva_design_id}/edit`" target="_blank" rel="noopener"
                class="text-accent hover:underline">{{ m.canva_design_id }}</a>
            </td>
            <td class="py-2 text-text-secondary">{{ m.label }}</td>
            <td class="py-2 text-right whitespace-nowrap">
              <button @click="toggleActive(m)" class="text-text-muted hover:text-text-primary px-1" :title="t('canvaSettings.activeLabel')">
                {{ m.is_active ? '●' : '○' }}
              </button>
              <button @click="openEditForm(m)" class="text-accent hover:underline px-1">{{ t('printCenterCatalog.edit') }}</button>
              <button @click="deleteMapping(m)" class="text-red-500 hover:underline px-1">✕</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Add/edit modal -->
    <Teleport to="body">
      <div v-if="formOpen" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
        <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
          <h3 class="font-semibold text-lg">{{ t('canvaSettings.addMapping') }}</h3>
          <div v-if="formError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ formError }}</div>

          <div class="space-y-3">
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('canvaSettings.skuField') }}</label>
              <input v-model="form.sku" type="text" autocomplete="off"
                :placeholder="t('canvaSettings.skuPlaceholder')"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('canvaSettings.canvaDesignIdField') }}</label>
              <input v-model="form.canva_design_id" type="text" autocomplete="off"
                :placeholder="t('canvaSettings.canvaDesignIdPlaceholder')"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('canvaSettings.labelField') }}</label>
              <input v-model="form.label" type="text" autocomplete="off"
                :placeholder="t('canvaSettings.labelPlaceholder')"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
            </div>
          </div>

          <div class="flex gap-3 pt-1">
            <button @click="formOpen = false" class="btn-secondary flex-1 text-sm">{{ t('canvaSettings.cancelButton') }}</button>
            <button @click="saveForm" :disabled="formSaving || !form.sku || !form.canva_design_id"
              class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ t('canvaSettings.saveButton') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
