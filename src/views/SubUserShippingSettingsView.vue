<script setup>
import { ref, reactive, onMounted } from 'vue'
import { shippingApi, authApi, ordersApi } from '@/api/endpoints'
import { carrierMeta } from '@/utils/carriers'
import { showToast } from '@/composables/useToast'
import { confirmDialog } from '@/composables/useConfirm'

// After any rule change, offer to re-run carrier/rate selection for orders
// still pending (New/Matching/Ready) — an order already sent to print is
// never touched regardless, this only ever reaches ones that still can be.
async function offerReapply() {
  if (!(await confirmDialog({
    title: 'Apply to pending orders?',
    message: 'Re-check shipping for your orders that haven\'t been sent to print yet, using this updated setting? Orders already sent to print are never affected.',
    confirmText: 'Yes, Re-check Pending Orders',
    cancelText: 'Not Now',
  }))) return
  try {
    const { data } = await ordersApi.reapplyShippingSettings()
    showToast(`Re-checking ${data.count} pending order(s)…`)
  } catch {
    showToast('Failed to start re-check.', { type: 'error' })
  }
}

const CATEGORIES = [
  { key: 'standard', label: 'Standard Shipping', hint: 'Used when the marketplace requests standard/ground shipping.' },
  { key: 'priority', label: 'Priority', hint: 'Used when the marketplace requests priority/expedited shipping.' },
  { key: 'express',  label: 'Express', hint: 'Used when the marketplace requests express/overnight shipping.' },
]

const options  = ref([])   // print center's active service options
const defaults = ref([])   // current default per category
const loading  = ref(true)
const error    = ref('')
const savingCategory = ref(null)

function optionsForCategory(category) {
  return options.value.filter(o => o.category === category)
}

function defaultFor(category) {
  return defaults.value.find(d => d.category === category)
}

// Normalized carrier code for an option — same grouping the backend uses
// (real_service_key): ShipStation's stamps_com and ByeLabel's usps are both
// "usps", ups/ups_walleted are both "ups", etc.
function normalizedCarrier(carrierCode) {
  return carrierMeta(carrierCode)?.name?.toLowerCase() || (carrierCode || '').toLowerCase()
}

// Distinct carriers present in a category, each as {code, name, logo} — one
// "Always <Carrier>" row per carrier, even if it only has a single service
// today (harmless, and future services from that carrier fall right in).
function carriersForCategory(category) {
  const seen = new Map()
  for (const opt of optionsForCategory(category)) {
    const code = normalizedCarrier(opt.carrier_code)
    if (!seen.has(code)) {
      const meta = carrierMeta(opt.carrier_code)
      seen.set(code, { code, name: meta?.name || opt.carrier_code, logo: meta?.logo || null })
    }
  }
  return [...seen.values()]
}

async function loadAll() {
  loading.value = true
  error.value   = ''
  try {
    const [optRes, defRes, ovrRes] = await Promise.all([
      shippingApi.myServiceOptions(),
      shippingApi.myServiceDefaults(),
      shippingApi.myValueOverrides(),
      loadAutoMediaMail(),
    ])
    options.value       = optRes.data.results ?? optRes.data
    defaults.value      = defRes.data.results ?? defRes.data
    valueOverrides.value = ovrRes.data.results ?? ovrRes.data
  } catch {
    error.value = 'Failed to load shipping settings.'
  } finally {
    loading.value = false
  }
}

onMounted(loadAll)

// ── Value-threshold rules — "orders worth $X+ always ship via Y" ─────────────

const valueOverrides = ref([])
const newRuleForms = reactive({})  // category -> { min_order_value, target }
const savingRule    = ref(null)

function overridesForCategory(category) {
  return valueOverrides.value.filter(o => o.category === category)
}

function ruleForm(category) {
  if (!newRuleForms[category]) newRuleForms[category] = { min_order_value: '', target: '' }
  return newRuleForms[category]
}

function targetLabel(rule) {
  if (rule.service_option_detail) return rule.service_option_detail.service_name || rule.service_option_detail.service_code
  return `Always ${carrierMeta(rule.carrier_code)?.name || rule.carrier_code}`
}

async function addValueOverride(category) {
  const form = ruleForm(category)
  const amount = parseFloat(form.min_order_value)
  if (!amount || amount <= 0 || !form.target) return
  savingRule.value = category
  error.value = ''
  try {
    const payload = { category, min_order_value: amount.toFixed(2) }
    if (form.target.startsWith('carrier:')) payload.carrier_code = form.target.slice('carrier:'.length)
    else payload.service_option = Number(form.target.slice('service:'.length))
    const { data } = await shippingApi.createValueOverride(payload)
    valueOverrides.value.push(data)
    newRuleForms[category] = { min_order_value: '', target: '' }
    showToast('Rule added.')
    await offerReapply()
  } catch (e) {
    error.value = e?.response?.data?.min_order_value?.[0]
      ?? e?.response?.data?.detail
      ?? JSON.stringify(e?.response?.data ?? '')
      ?? 'Failed to add rule.'
  } finally {
    savingRule.value = null
  }
}

async function toggleValueOverrideActive(rule) {
  try {
    const { data } = await shippingApi.updateValueOverride(rule.id, { is_active: !rule.is_active })
    const idx = valueOverrides.value.findIndex(o => o.id === rule.id)
    if (idx !== -1) valueOverrides.value[idx] = data
    await offerReapply()
  } catch {
    error.value = 'Failed to update rule.'
  }
}

async function removeValueOverride(rule) {
  try {
    await shippingApi.deleteValueOverride(rule.id)
    valueOverrides.value = valueOverrides.value.filter(o => o.id !== rule.id)
    showToast('Rule removed.')
    await offerReapply()
  } catch {
    error.value = 'Failed to remove rule.'
  }
}

// ── Media Mail — print-center-granted, sub-user opts in per shipment ─────────
// can_use_media_mail: whether the print center allows this sub-user to use it
// at all. auto_media_mail_enabled: the sub-user's own choice, once granted,
// to actually use it for eligible shipments.

const canUseMediaMail = ref(false)
const mediaMailMaxWeightOz = ref(null)
const autoMediaMail = ref(true)
const autoMediaMailSaving = ref(false)

async function toggleAutoMediaMail() {
  autoMediaMail.value = !autoMediaMail.value
  autoMediaMailSaving.value = true
  try {
    await authApi.updateProfile({ auto_media_mail_enabled: autoMediaMail.value })
  } catch {
    autoMediaMail.value = !autoMediaMail.value // revert on error
  } finally {
    autoMediaMailSaving.value = false
  }
}

async function loadAutoMediaMail() {
  try {
    const { data } = await authApi.me()
    canUseMediaMail.value = !!data.profile?.can_use_media_mail
    mediaMailMaxWeightOz.value = data.profile?.media_mail_effective_max_weight_oz ?? null
    if (data.profile?.auto_media_mail_enabled !== undefined)
      autoMediaMail.value = data.profile.auto_media_mail_enabled
  } catch { /* leave default */ }
}

async function setDefault(category, serviceOptionId) {
  await saveDefault(category, { service_option: serviceOptionId, carrier_code: '' })
}

async function setDefaultCarrier(category, carrierCode) {
  await saveDefault(category, { service_option: null, carrier_code: carrierCode })
}

async function saveDefault(category, payload) {
  savingCategory.value = category
  error.value = ''
  try {
    const { data } = await shippingApi.setMyServiceDefault({ category, ...payload })
    const idx = defaults.value.findIndex(d => d.category === category)
    if (idx !== -1) defaults.value[idx] = data
    else defaults.value.push(data)
    showToast('Default updated.')
    await offerReapply()
  } catch {
    error.value = 'Failed to save default.'
  } finally {
    savingCategory.value = null
  }
}
</script>

<template>
  <div class="space-y-6">
    <h1 class="text-2xl font-bold">Shipping Settings</h1>

    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <div v-if="loading" class="space-y-3">
      <div v-for="i in 3" :key="i" class="card p-4 h-24 animate-pulse bg-gray-100" />
    </div>

    <template v-else>
      <div v-if="!options.length" class="card p-8 text-center text-text-secondary">
        <div class="text-4xl mb-3">📦</div>
        <div class="font-semibold">No shipping options available yet</div>
        <div class="text-sm mt-1">Your print center hasn't configured any shipping options. Contact them to set this up.</div>
      </div>

      <div v-if="canUseMediaMail" class="card p-5">
        <label class="flex items-center justify-between gap-3 cursor-pointer select-none">
          <span>
            <span class="font-semibold">Use USPS Media Mail for eligible shipments</span>
            <span class="block text-xs text-text-muted mt-0.5">
              Your print center has enabled Media Mail for your account. When on, eligible orders
              (every item tagged "Media Mail Eligible" in Catalog, Standard-category only, at or under
              the weight limit below) auto-ship via USPS Media Mail instead of your normal Standard
              selection. Turn this off to always use your normal category/rate selection instead.
            </span>
            <span class="block text-xs text-text-muted mt-1.5 space-y-0.5">
              <span class="block">• Only ever replaces Standard shipping — never Priority or Express.</span>
              <span class="block">• Every item in the order must be Media Mail eligible, or it's skipped.</span>
              <span v-if="mediaMailMaxWeightOz" class="block">• Order weight must be {{ mediaMailMaxWeightOz }} oz or under.</span>
              <span class="block">• Media Mail has content restrictions and no official speed guarantee — by turning this on, you accept responsibility for any USPS adjustment or delivery issue on a Media Mail shipment.</span>
            </span>
          </span>
          <input type="checkbox" :checked="autoMediaMail" @change="toggleAutoMediaMail"
            :disabled="autoMediaMailSaving" class="accent-accent w-5 h-5 shrink-0" />
        </label>
      </div>

      <div v-if="options.length" class="space-y-5">
        <div v-for="cat in CATEGORIES" :key="cat.key" class="card p-5">
          <div class="mb-3">
            <div class="font-semibold">{{ cat.label }}</div>
            <div class="text-xs text-text-muted mt-0.5">{{ cat.hint }}</div>
          </div>

          <div v-if="!optionsForCategory(cat.key).length" class="text-sm text-text-muted">
            Your print center hasn't configured any options for this category.
          </div>

          <div v-else class="space-y-2">
            <!-- Cheapest-of / always-this-carrier mode — separate cards, side by side -->
            <div class="flex flex-wrap gap-2">
              <label class="flex-1 min-w-[160px] flex items-center gap-2 p-2.5 rounded-lg border border-card-border cursor-pointer hover:bg-sidebar-bg">
                <input type="radio"
                  :name="`default-${cat.key}`"
                  :checked="!defaultFor(cat.key)?.service_option && !defaultFor(cat.key)?.carrier_code"
                  @change="setDefault(cat.key, null)"
                  :disabled="savingCategory === cat.key"
                  class="accent-accent shrink-0" />
                <div class="text-sm min-w-0">
                  <div class="font-medium">Cheapest available</div>
                  <div class="text-xs text-text-muted">Lowest cost among all choices below.</div>
                </div>
              </label>
              <label v-for="c in carriersForCategory(cat.key)" :key="'carrier-' + c.code"
                class="flex-1 min-w-[160px] flex items-center gap-2 p-2.5 rounded-lg border border-card-border cursor-pointer hover:bg-sidebar-bg">
                <input type="radio"
                  :name="`default-${cat.key}`"
                  :checked="defaultFor(cat.key)?.carrier_code === c.code"
                  @change="setDefaultCarrier(cat.key, c.code)"
                  :disabled="savingCategory === cat.key"
                  class="accent-accent shrink-0" />
                <img v-if="c.logo" :src="c.logo" :alt="c.name" class="w-6 h-6 object-contain shrink-0" />
                <div class="text-sm min-w-0">
                  <div class="font-medium">Always {{ c.name }}</div>
                  <div class="text-xs text-text-muted">Lowest cost {{ c.name }} option below.</div>
                </div>
              </label>
            </div>

            <!-- PC-configured options -->
            <label v-for="opt in optionsForCategory(cat.key)" :key="opt.id"
              class="flex items-center gap-3 p-2.5 rounded-lg border border-card-border cursor-pointer hover:bg-sidebar-bg">
              <input type="radio"
                :name="`default-${cat.key}`"
                :checked="defaultFor(cat.key)?.service_option === opt.id"
                @change="setDefault(cat.key, opt.id)"
                :disabled="savingCategory === cat.key"
                class="accent-accent" />
              <img v-if="carrierMeta(opt.carrier_code)" :src="carrierMeta(opt.carrier_code).logo" :alt="carrierMeta(opt.carrier_code).name"
                class="w-6 h-6 object-contain shrink-0" />
              <div class="text-sm">
                <div class="font-medium">{{ opt.service_name || opt.service_code }}</div>
                <div v-if="opt.estimated_days" class="text-xs text-text-muted">{{ opt.estimated_days }}</div>
              </div>
            </label>
          </div>

          <!-- High-value override — "orders worth $X+ always ship via Y" ─── -->
          <div v-if="optionsForCategory(cat.key).length" class="mt-3 pt-3 border-t border-card-border">
            <div class="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-1.5">High-Value Rule</div>
            <p class="text-xs text-text-muted mb-2">
              Force a specific carrier for {{ cat.label.toLowerCase() }} orders worth at least a set amount
              (based on what the buyer paid for products + shipping, excluding tax) — e.g. skip a carrier
              that offers less protection on expensive packages once there's real money on the line.
            </p>

            <div v-if="overridesForCategory(cat.key).length" class="space-y-1.5 mb-2">
              <div v-for="rule in overridesForCategory(cat.key)" :key="rule.id"
                class="flex items-center justify-between gap-2 p-2 rounded-lg border border-card-border text-sm">
                <span>
                  Orders ≥ <strong>${{ Number(rule.min_order_value).toFixed(2) }}</strong> → <strong>{{ targetLabel(rule) }}</strong>
                </span>
                <span class="flex items-center gap-2 shrink-0">
                  <button type="button" @click="toggleValueOverrideActive(rule)"
                    class="text-xs px-2 py-0.5 rounded-full"
                    :class="rule.is_active ? 'bg-emerald-50 text-emerald-600' : 'bg-gray-100 text-text-muted'">
                    {{ rule.is_active ? 'Active' : 'Inactive' }}
                  </button>
                  <button type="button" @click="removeValueOverride(rule)" class="text-xs text-red-500 hover:underline">Remove</button>
                </span>
              </div>
            </div>

            <div class="flex flex-wrap items-end gap-2">
              <div>
                <label class="text-[10px] text-text-muted block mb-0.5">Order value ≥ ($)</label>
                <input v-model="ruleForm(cat.key).min_order_value" type="number" step="0.01" min="0" placeholder="e.g. 100"
                  class="rounded-lg border border-card-border px-2 py-1.5 text-xs w-28" />
              </div>
              <div>
                <label class="text-[10px] text-text-muted block mb-0.5">Then always ship via</label>
                <select v-model="ruleForm(cat.key).target" class="rounded-lg border border-card-border px-2 py-1.5 text-xs w-48">
                  <option value="" disabled>Choose…</option>
                  <option v-for="c in carriersForCategory(cat.key)" :key="'t-carrier-' + c.code" :value="'carrier:' + c.code">
                    Always {{ c.name }}
                  </option>
                  <option v-for="opt in optionsForCategory(cat.key)" :key="'t-service-' + opt.id" :value="'service:' + opt.id">
                    {{ opt.service_name || opt.service_code }}
                  </option>
                </select>
              </div>
              <button type="button" @click="addValueOverride(cat.key)"
                :disabled="savingRule === cat.key || !ruleForm(cat.key).min_order_value || !ruleForm(cat.key).target"
                class="btn-secondary text-xs py-1.5 px-3 disabled:opacity-50">
                {{ savingRule === cat.key ? '…' : '+ Add Rule' }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="text-xs text-text-muted">
        When an order is matched, the platform automatically applies your default for the requested
        service category. You can always click "Change" on an order to compare rates and pick a
        different option from the ones your print center offers.
      </div>
    </template>
  </div>
</template>
