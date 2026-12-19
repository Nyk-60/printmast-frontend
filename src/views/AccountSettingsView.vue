<script setup>
import { ref, reactive, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { authApi } from '@/api/endpoints'
import { useAuthStore } from '@/stores/auth'
import { showToast } from '@/composables/useToast'

const { t } = useI18n()
const auth  = useAuthStore()

const loading = ref(true)
const error   = ref('')

const TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Anchorage',
  'America/Honolulu',
  'Europe/London',
  'Europe/Istanbul',
  'Europe/Berlin',
  'Europe/Paris',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'Asia/Kolkata',
  'Australia/Sydney',
]

// ── Email ─────────────────────────────────────────────────────────────────────

const currentEmail = ref('')
const emailValue    = ref('')
const emailEditing  = ref(false)
const emailSaving   = ref(false)

function startEditEmail() {
  emailValue.value   = currentEmail.value
  emailEditing.value = true
}

async function saveEmail() {
  emailSaving.value = true
  error.value = ''
  try {
    await authApi.updateProfile({ email: emailValue.value.trim() })
    await auth.fetchMe()
    currentEmail.value = emailValue.value.trim()
    emailEditing.value = false
    showToast(t('accountSettings.emailSaved'))
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('accountSettings.saveFailed')
  } finally {
    emailSaving.value = false
  }
}

// ── Password ──────────────────────────────────────────────────────────────────

const passwordForm = reactive({ current: '', password: '', confirm: '' })
const passwordSaving = ref(false)

async function savePassword() {
  if (!passwordForm.current) {
    error.value = t('accountSettings.currentPasswordRequired')
    return
  }
  if (!passwordForm.password || passwordForm.password !== passwordForm.confirm) {
    error.value = t('accountSettings.passwordMismatch')
    return
  }
  passwordSaving.value = true
  error.value = ''
  try {
    await authApi.updateProfile({ current_password: passwordForm.current, password: passwordForm.password })
    passwordForm.current  = ''
    passwordForm.password = ''
    passwordForm.confirm  = ''
    showToast(t('accountSettings.passwordSaved'))
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('accountSettings.saveFailed')
  } finally {
    passwordSaving.value = false
  }
}

// ── Company & logo ────────────────────────────────────────────────────────────

const companyForm    = reactive({ company_name: '' })
const currentLogoUrl = ref(null)
const logoFile       = ref(null)
const logoPreview    = ref(null)
const companyEditing = ref(false)
const companySaving  = ref(false)

function startEditCompany() {
  logoFile.value    = null
  logoPreview.value = null
  companyEditing.value = true
}

function handleLogoChange(e) {
  const file = e.target.files?.[0]
  if (!file) return
  logoFile.value    = file
  logoPreview.value = URL.createObjectURL(file)
}

async function saveCompany() {
  companySaving.value = true
  error.value = ''
  try {
    const fd = new FormData()
    fd.append('company_name', companyForm.company_name)
    if (logoFile.value) fd.append('logo', logoFile.value)
    await authApi.updateProfileForm(fd)
    await auth.fetchMe()
    currentLogoUrl.value = auth.user?.profile?.logo_url ?? currentLogoUrl.value
    companyEditing.value = false
    showToast(t('accountSettings.companySaved'))
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('accountSettings.saveFailed')
  } finally {
    companySaving.value = false
  }
}

// ── Local time (base timezone) ────────────────────────────────────────────────

const currentTimezone = ref('UTC')
const pendingTimezone = ref('')
const timezoneSelect  = ref('UTC')
const timezoneEditing = ref(false)
const timezoneSaving  = ref(false)

function startEditTimezone() {
  timezoneSelect.value = pendingTimezone.value || currentTimezone.value
  timezoneEditing.value = true
}

async function saveTimezone() {
  timezoneSaving.value = true
  error.value = ''
  try {
    await authApi.updateProfile({ timezone: timezoneSelect.value })
    pendingTimezone.value = timezoneSelect.value
    timezoneEditing.value = false
    showToast(t('accountSettings.localTimeSaved'))
  } catch {
    error.value = t('accountSettings.saveFailed')
  } finally {
    timezoneSaving.value = false
  }
}

// ── Load ──────────────────────────────────────────────────────────────────────

async function load() {
  loading.value = true
  error.value   = ''
  try {
    const { data } = await authApi.me()
    currentEmail.value    = data.email || ''
    companyForm.company_name = data.profile?.company_name || ''
    currentLogoUrl.value  = data.profile?.logo_url || null
    currentTimezone.value = data.profile?.timezone || 'UTC'
    pendingTimezone.value = data.profile?.pending_timezone || ''
  } catch {
    error.value = t('accountSettings.failedToLoad')
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="space-y-6 max-w-xl">
    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <div v-if="loading" class="space-y-4">
      <div v-for="i in 4" :key="i" class="card p-5 h-20 animate-pulse bg-gray-100" />
    </div>

    <template v-else>
      <!-- Email -->
      <div class="card p-5">
        <div class="flex items-center justify-between mb-3">
          <div class="font-semibold text-sm">{{ t('accountSettings.emailHeading') }}</div>
          <button v-if="!emailEditing" @click="startEditEmail" class="btn-secondary text-xs py-1.5 px-3">{{ t('common.edit') }}</button>
        </div>
        <div v-if="!emailEditing" class="text-sm text-text-primary">{{ currentEmail }}</div>
        <template v-else>
          <input v-model="emailValue" type="email" autocomplete="off" name="account-email"
            readonly @focus="($event) => $event.target.removeAttribute('readonly')"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          <div class="mt-3 flex justify-end gap-2">
            <button @click="emailEditing = false" :disabled="emailSaving" class="btn-secondary text-sm">{{ t('common.cancel') }}</button>
            <button @click="saveEmail" :disabled="emailSaving || !emailValue" class="btn-primary text-sm disabled:opacity-50">
              {{ emailSaving ? t('common.saving') : t('common.save') }}
            </button>
          </div>
        </template>
      </div>

      <!-- Password -->
      <div class="card p-5">
        <div class="font-semibold text-sm mb-3">{{ t('accountSettings.passwordHeading') }}</div>

        <!-- Decoy fields: invisible but real (not display:none, which Chrome's
             autofill heuristic ignores) — gives the browser's saved-login
             autofill a harmless place to land instead of the real fields below
             or, worse, an unrelated input elsewhere on the page (the sidebar
             search box). Never read from. -->
        <div aria-hidden="true" style="position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0;">
          <input type="text" name="username" autocomplete="username" tabindex="-1" />
          <input type="password" name="password" autocomplete="current-password" tabindex="-1" />
        </div>

        <div class="space-y-3">
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('accountSettings.currentPasswordLabel') }}</label>
            <input v-model="passwordForm.current" type="password" autocomplete="off" name="current-password-real"
              readonly @focus="($event) => $event.target.removeAttribute('readonly')"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('accountSettings.newPasswordLabel') }}</label>
            <input v-model="passwordForm.password" type="password" autocomplete="off" name="new-password-real"
              readonly @focus="($event) => $event.target.removeAttribute('readonly')"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('accountSettings.confirmPasswordLabel') }}</label>
            <input v-model="passwordForm.confirm" type="password" autocomplete="off" name="confirm-password-real"
              readonly @focus="($event) => $event.target.removeAttribute('readonly')"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
        </div>
        <div class="mt-3 flex justify-end">
          <button @click="savePassword" :disabled="passwordSaving || !passwordForm.current || !passwordForm.password"
            class="btn-primary text-sm disabled:opacity-50">
            {{ passwordSaving ? t('common.saving') : t('accountSettings.changePasswordButton') }}
          </button>
        </div>
      </div>

      <!-- Company & logo (print center identity — not a sub-user concern) -->
      <div v-if="auth.isPrintCenter" class="card p-5">
        <div class="flex items-center justify-between mb-3">
          <div class="font-semibold text-sm">{{ t('accountSettings.companyHeading') }}</div>
          <button v-if="!companyEditing" @click="startEditCompany" class="btn-secondary text-xs py-1.5 px-3">{{ t('common.edit') }}</button>
        </div>
        <div v-if="!companyEditing" class="flex items-center gap-3">
          <img v-if="currentLogoUrl" :src="currentLogoUrl" alt="" class="w-12 h-12 rounded-lg object-contain border border-card-border" />
          <div class="text-sm text-text-primary">{{ companyForm.company_name || '—' }}</div>
        </div>
        <template v-else>
          <div class="space-y-3">
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('accountSettings.companyNameLabel') }}</label>
              <input v-model="companyForm.company_name" type="text"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('accountSettings.logoLabel') }}</label>
              <div class="flex items-center gap-3">
                <img :src="logoPreview || currentLogoUrl" v-if="logoPreview || currentLogoUrl" alt=""
                  class="w-12 h-12 rounded-lg object-contain border border-card-border" />
                <input type="file" accept="image/*" @change="handleLogoChange" class="text-sm" />
              </div>
            </div>
          </div>
          <div class="mt-3 flex justify-end gap-2">
            <button @click="companyEditing = false" :disabled="companySaving" class="btn-secondary text-sm">{{ t('common.cancel') }}</button>
            <button @click="saveCompany" :disabled="companySaving" class="btn-primary text-sm disabled:opacity-50">
              {{ companySaving ? t('common.saving') : t('common.save') }}
            </button>
          </div>
        </template>
      </div>

      <!-- Local time (base timezone) — print-center-only: a sub-user's own
           timezone is set by their PC (SubUsersView.vue), not here. -->
      <div v-if="auth.isPrintCenter" class="card p-5">
        <div class="flex items-center justify-between mb-3">
          <div>
            <div class="font-semibold text-sm">{{ t('accountSettings.localTimeHeading') }}</div>
            <div class="text-xs text-text-muted mt-0.5">{{ t('accountSettings.localTimeHelperText') }}</div>
          </div>
          <button v-if="!timezoneEditing" @click="startEditTimezone" class="btn-secondary text-xs py-1.5 px-3 shrink-0">{{ t('common.edit') }}</button>
        </div>
        <div v-if="!timezoneEditing" class="text-sm">
          <div class="font-medium text-text-primary">{{ currentTimezone }}</div>
          <div v-if="pendingTimezone" class="text-xs text-amber-600 mt-1">
            {{ t('accountSettings.changingToPrefix') }} <strong>{{ pendingTimezone }}</strong> {{ t('accountSettings.changingToSuffix') }}
          </div>
        </div>
        <template v-else>
          <select v-model="timezoneSelect" class="w-full max-w-sm rounded-lg border border-card-border px-3 py-2 text-sm">
            <option v-for="tz in TIMEZONES" :key="tz" :value="tz">{{ tz }}</option>
          </select>
          <div class="mt-3 flex justify-end gap-2">
            <button @click="timezoneEditing = false" :disabled="timezoneSaving" class="btn-secondary text-sm">{{ t('common.cancel') }}</button>
            <button @click="saveTimezone" :disabled="timezoneSaving" class="btn-primary text-sm disabled:opacity-50">
              {{ timezoneSaving ? t('common.saving') : t('common.save') }}
            </button>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>
