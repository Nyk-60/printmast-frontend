<script setup>
import { ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { authApi } from '@/api/endpoints'
import { showToast } from '@/composables/useToast'
import { confirmDialog } from '@/composables/useConfirm'

const { t } = useI18n()

const loading = ref(true)
const saving  = ref(false)
const error   = ref('')

// Once configured, the form stays locked behind a read-only summary — see
// editing below. Changing an already-connected bucket isn't something a PC
// should fall into casually, since every file already in the old bucket
// stays there (nothing migrates automatically).
const editing = ref(false)

const hasAccessKeyId     = ref(false)
const hasSecretAccessKey = ref(false)
const isConfigured       = ref(false)

const form = ref({
  provider: 'r2',
  bucket_name: '',
  region_name: 'auto',
  endpoint_url: '',
  access_key_id: '',
  secret_access_key: '',
})

function applyData(data) {
  form.value.provider     = data.provider
  form.value.bucket_name  = data.bucket_name
  form.value.region_name  = data.region_name
  form.value.endpoint_url = data.endpoint_url
  form.value.access_key_id = ''
  form.value.secret_access_key = ''
  hasAccessKeyId.value     = data.has_access_key_id
  hasSecretAccessKey.value = data.has_secret_access_key
  isConfigured.value       = data.is_configured
  // Not configured yet → go straight to the form, nothing to lose. Already
  // configured → start on the locked summary view.
  editing.value = !data.is_configured
}

async function load() {
  loading.value = true
  error.value   = ''
  try {
    const { data } = await authApi.storageConfig()
    applyData(data)
  } catch {
    error.value = t('integrations.storageSettings.failedToLoad')
  } finally {
    loading.value = false
  }
}

onMounted(load)

async function startEditing() {
  if (!(await confirmDialog({
    title: t('integrations.storageSettings.changeConnectionTitle'),
    message: t('integrations.storageSettings.changeConnectionMessage'),
    confirmText: t('integrations.storageSettings.changeConnectionConfirm'),
    danger: true,
  }))) return
  editing.value = true
}

function cancelEditing() {
  load()
}

async function save() {
  saving.value = true
  error.value  = ''
  try {
    const payload = {
      provider: form.value.provider,
      bucket_name: form.value.bucket_name,
      region_name: form.value.region_name,
      endpoint_url: form.value.endpoint_url,
    }
    if (form.value.access_key_id) payload.access_key_id = form.value.access_key_id
    if (form.value.secret_access_key) payload.secret_access_key = form.value.secret_access_key
    const { data } = await authApi.updateStorageConfig(payload)
    applyData(data)
    showToast(t('integrations.storageSettings.saved'))
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('integrations.storageSettings.failedToSave')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="space-y-5 max-w-xl">
    <div class="rounded-lg bg-amber-50 border border-amber-100 px-4 py-3 text-sm text-amber-800">
      {{ t('integrations.storageSettings.notYetActiveHint') }}
    </div>

    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <div v-if="loading" class="card p-6 h-48 animate-pulse bg-gray-100" />

    <!-- Locked summary — shown once configured, until the PC explicitly confirms a change -->
    <div v-else-if="!editing" class="card p-5 space-y-4">
      <div class="flex items-center justify-between">
        <div class="font-semibold text-sm">{{ t('integrations.storageSettings.title') }}</div>
        <span class="badge text-xs bg-emerald-100 text-emerald-800">{{ t('integrations.storageSettings.configured') }}</span>
      </div>

      <dl class="text-sm space-y-2">
        <div class="flex justify-between"><dt class="text-text-secondary">{{ t('integrations.storageSettings.providerField') }}</dt>
          <dd class="font-medium">{{ form.provider === 'r2' ? t('integrations.storageSettings.providerR2') : t('integrations.storageSettings.providerS3') }}</dd></div>
        <div class="flex justify-between"><dt class="text-text-secondary">{{ t('integrations.storageSettings.bucketField') }}</dt>
          <dd class="font-mono">{{ form.bucket_name }}</dd></div>
        <div class="flex justify-between"><dt class="text-text-secondary">{{ t('integrations.storageSettings.regionField') }}</dt>
          <dd class="font-mono">{{ form.region_name }}</dd></div>
        <div v-if="form.endpoint_url" class="flex justify-between gap-4"><dt class="text-text-secondary shrink-0">{{ t('integrations.storageSettings.endpointField') }}</dt>
          <dd class="font-mono truncate">{{ form.endpoint_url }}</dd></div>
        <div class="flex justify-between"><dt class="text-text-secondary">{{ t('integrations.storageSettings.accessKeyField') }}</dt>
          <dd class="font-mono">{{ hasAccessKeyId ? '••••••••' : '—' }}</dd></div>
        <div class="flex justify-between"><dt class="text-text-secondary">{{ t('integrations.storageSettings.secretKeyField') }}</dt>
          <dd class="font-mono">{{ hasSecretAccessKey ? '••••••••' : '—' }}</dd></div>
      </dl>

      <div class="flex justify-end pt-1">
        <button @click="startEditing" class="btn-secondary text-sm">
          {{ t('integrations.storageSettings.changeConnectionButton') }}
        </button>
      </div>
    </div>

    <div v-else class="card p-5 space-y-4">
      <div class="flex items-center justify-between">
        <div class="font-semibold text-sm">{{ t('integrations.storageSettings.title') }}</div>
        <span class="badge text-xs" :class="isConfigured ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'">
          {{ isConfigured ? t('integrations.storageSettings.configured') : t('integrations.storageSettings.notConfigured') }}
        </span>
      </div>

      <div>
        <label class="text-xs text-text-secondary block mb-1">{{ t('integrations.storageSettings.providerField') }}</label>
        <select v-model="form.provider" class="w-full rounded-lg border border-card-border px-3 py-2 text-sm">
          <option value="r2">{{ t('integrations.storageSettings.providerR2') }}</option>
          <option value="s3">{{ t('integrations.storageSettings.providerS3') }}</option>
        </select>
      </div>

      <div>
        <label class="text-xs text-text-secondary block mb-1">{{ t('integrations.storageSettings.bucketField') }}</label>
        <input v-model="form.bucket_name" type="text" autocomplete="off"
          class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="text-xs text-text-secondary block mb-1">{{ t('integrations.storageSettings.regionField') }}</label>
          <input v-model="form.region_name" type="text" autocomplete="off"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
        </div>
        <div>
          <label class="text-xs text-text-secondary block mb-1">{{ t('integrations.storageSettings.endpointField') }}</label>
          <input v-model="form.endpoint_url" type="text" autocomplete="off"
            :placeholder="t('integrations.storageSettings.endpointPlaceholder')"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
        </div>
      </div>

      <div class="border-t border-card-border pt-4 space-y-3">
        <div class="text-xs text-text-muted">{{ t('integrations.storageSettings.leaveBlankHint') }}</div>
        <div>
          <label class="text-xs text-text-secondary block mb-1">
            {{ t('integrations.storageSettings.accessKeyField') }}
            <span v-if="hasAccessKeyId" class="text-emerald-600">{{ t('integrations.storageSettings.savedSuffix') }}</span>
          </label>
          <input v-model="form.access_key_id" type="password" autocomplete="new-password"
            :placeholder="hasAccessKeyId ? t('integrations.storageSettings.enterNewValuePlaceholder') : ''"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
        </div>
        <div>
          <label class="text-xs text-text-secondary block mb-1">
            {{ t('integrations.storageSettings.secretKeyField') }}
            <span v-if="hasSecretAccessKey" class="text-emerald-600">{{ t('integrations.storageSettings.savedSuffix') }}</span>
          </label>
          <input v-model="form.secret_access_key" type="password" autocomplete="new-password"
            :placeholder="hasSecretAccessKey ? t('integrations.storageSettings.enterNewValuePlaceholder') : ''"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
        </div>
      </div>

      <div class="flex justify-end gap-2 pt-1">
        <button v-if="isConfigured" @click="cancelEditing" class="btn-secondary text-sm">
          {{ t('common.cancel') }}
        </button>
        <button @click="save" :disabled="saving" class="btn-primary text-sm disabled:opacity-50">
          {{ saving ? t('common.saving') : t('common.save') }}
        </button>
      </div>
    </div>
  </div>
</template>
