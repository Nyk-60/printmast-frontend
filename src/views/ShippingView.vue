<script setup>
import { ref, reactive, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { shippingApi, subUsersApi } from '@/api/endpoints'
import { confirmDialog } from '@/composables/useConfirm'
import { showToast } from '@/composables/useToast'

const { t } = useI18n()

// ── State ─────────────────────────────────────────────────────────────────────

const accounts    = ref([])
const stores      = ref([])
const subUsers    = ref([])
const loading     = ref(true)
const error       = ref('')

// ── Load data ─────────────────────────────────────────────────────────────────

async function fetchAllStores() {
  let page = 1, results = []
  while (true) {
    const { data } = await shippingApi.stores({ page, page_size: 100 })
    const items = data.results ?? data
    results = results.concat(items)
    if (!data.next) break
    page++
  }
  return results
}

async function loadAll() {
  loading.value = true
  error.value   = ''
  try {
    const [accRes, suRes] = await Promise.all([
      shippingApi.accounts(),
      subUsersApi.list(),
    ])
    accounts.value = accRes.data.results ?? accRes.data
    subUsers.value = suRes.data.results ?? suRes.data
    stores.value   = await fetchAllStores()
  } catch {
    error.value = t('shipping.failedToLoadData')
  } finally {
    loading.value = false
  }
}

onMounted(loadAll)

// ── Add account modal ─────────────────────────────────────────────────────────

const addModal   = ref(false)
const addForm    = ref({ label: '', api_version: 'V1', api_key: '', api_secret: '' })
const addLoading = ref(false)
const addError   = ref('')

function openAddModal() {
  addForm.value  = { label: '', api_version: 'V1', api_key: '', api_secret: '' }
  addError.value = ''
  addModal.value = true
}

async function submitAdd() {
  addLoading.value = true
  addError.value   = ''
  try {
    await shippingApi.createAccount(addForm.value)
    showToast(t('shipping.accountAddedSyncing'))
    addModal.value = false
    loadAll()
  } catch (e) {
    addError.value = e?.response?.data?.detail ?? t('shipping.failedToAddAccount')
  } finally {
    addLoading.value = false
  }
}

// ── Edit credentials modal ────────────────────────────────────────────────────

const editModal   = ref(false)
const editTarget  = ref(null)
const editForm    = ref({ label: '', api_key: '', api_secret: '' })
const editLoading = ref(false)
const editError   = ref('')

function openEditModal(acc) {
  editTarget.value  = acc
  editForm.value    = { label: acc.label, api_key: '', api_secret: '' }
  editError.value   = ''
  editModal.value   = true
}

async function submitEdit() {
  editLoading.value = true
  editError.value   = ''
  try {
    const payload = {}
    if (editForm.value.label !== editTarget.value.label) payload.label = editForm.value.label
    if (editForm.value.api_key) {
      payload.api_key = editForm.value.api_key
      if (editForm.value.api_secret) payload.api_secret = editForm.value.api_secret
    }
    if (!Object.keys(payload).length) { editModal.value = false; return }
    await shippingApi.updateAccount(editTarget.value.id, payload)
    showToast(t('shipping.accountCredentialsUpdated'))
    editModal.value = false
    loadAll()
  } catch (e) {
    editError.value = e?.response?.data?.detail ?? t('shipping.updateFailed')
  } finally {
    editLoading.value = false
  }
}

// ── Tracking-only V2 key modal ────────────────────────────────────────────────
// Separate from the account's own V1 write credentials above — this key is
// only ever used to poll ShipStation's V2 tracking endpoint for the stuck-
// shipment feature, generated from the same ShipStation account's API Keys
// page (Select API Version → V2 API).

const trackingKeyModal   = ref(false)
const trackingKeyTarget  = ref(null)
const trackingKeyForm    = ref({ tracking_v2_api_key: '' })
const trackingKeyLoading = ref(false)
const trackingKeyError   = ref('')

function openTrackingKeyModal(acc) {
  trackingKeyTarget.value = acc
  trackingKeyForm.value   = { tracking_v2_api_key: '' }
  trackingKeyError.value  = ''
  trackingKeyModal.value  = true
}

async function submitTrackingKey() {
  trackingKeyLoading.value = true
  trackingKeyError.value   = ''
  try {
    await shippingApi.updateAccount(trackingKeyTarget.value.id, {
      tracking_v2_api_key: trackingKeyForm.value.tracking_v2_api_key,
    })
    showToast(t('shipping.trackingKeySaved'))
    trackingKeyModal.value = false
    loadAll()
  } catch (e) {
    trackingKeyError.value = e?.response?.data?.detail ?? t('shipping.updateFailed')
  } finally {
    trackingKeyLoading.value = false
  }
}

// ── Delete account ────────────────────────────────────────────────────────────

async function deleteAccount(acc) {
  if (!(await confirmDialog({
    title: t('shipping.confirmDeleteAccountTitle', { label: acc.label }),
    message: t('shipping.confirmDeleteAccountMessage'),
    danger: true,
  }))) return
  error.value = ''
  try {
    await shippingApi.deleteAccount(acc.id)
    showToast(t('shipping.accountDeleted'))
    loadAll()
  } catch {
    error.value = t('shipping.deleteFailed')
  }
}

// ── Sync account ──────────────────────────────────────────────────────────────

const syncingId = ref(null)

async function syncAccount(acc) {
  syncingId.value = acc.id
  error.value     = ''
  try {
    await shippingApi.syncAccount(acc.id)
    showToast(t('shipping.storeSyncStarted'))
  } catch {
    error.value = t('shipping.syncFailed')
  } finally {
    syncingId.value = null
  }
}

// ── Register webhooks ─────────────────────────────────────────────────────────

const webhookRegId = ref(null)

async function registerWebhooks(acc) {
  webhookRegId.value = acc.id
  error.value        = ''
  try {
    await shippingApi.registerWebhooks(acc.id)
    showToast(t('shipping.webhooksRegistered'))
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('shipping.webhookRegistrationFailed')
  } finally {
    webhookRegId.value = null
  }
}

// ── Assign store modal ────────────────────────────────────────────────────────

const assignModal   = ref(false)
const assignStore   = ref(null)
const assignSelected = ref([])
const assignLoading  = ref(false)

function openAssign(store) {
  assignStore.value    = store
  assignSelected.value = store.assigned_sub_user_ids ?? []
  assignModal.value    = true
}

function toggleSub(id) {
  const idx = assignSelected.value.indexOf(id)
  if (idx === -1) assignSelected.value.push(id)
  else assignSelected.value.splice(idx, 1)
}

async function saveAssign() {
  assignLoading.value = true
  error.value         = ''
  try {
    await shippingApi.assignStore(assignStore.value.id, assignSelected.value)
    showToast(t('shipping.storeAssignmentSaved'))
    assignModal.value = false
    loadAll()
  } catch {
    error.value = t('shipping.failedToSaveAssignment')
  } finally {
    assignLoading.value = false
  }
}

// ── Sync store orders ─────────────────────────────────────────────────────────

const syncingStoreId = ref(null)

async function syncStoreOrders(store) {
  syncingStoreId.value = store.id
  error.value          = ''
  try {
    await shippingApi.syncStore(store.id)
    showToast(t('shipping.orderSyncStarted', { name: store.name }))
  } catch {
    error.value = t('shipping.orderSyncFailed')
  } finally {
    syncingStoreId.value = null
  }
}

// ── Store sender name inline edit ─────────────────────────────────────────────

const editingSenderStoreId = ref(null)
const senderForm = reactive({ ship_from_name: '', ship_from_company: '' })
const senderSaving = ref(false)

function openSenderEdit(store) {
  editingSenderStoreId.value  = store.id
  senderForm.ship_from_name    = store.ship_from_name    || ''
  senderForm.ship_from_company = store.ship_from_company || ''
}

async function saveSender(store) {
  senderSaving.value = true
  try {
    const { data } = await shippingApi.updateStore(store.id, { ...senderForm })
    const idx = stores.value.findIndex(s => s.id === store.id)
    if (idx !== -1) stores.value[idx] = data
    editingSenderStoreId.value = null
  } catch {
    error.value = t('shipping.failedToSaveSenderName')
  } finally {
    senderSaving.value = false
  }
}

// ── Ship-from address sync (read from ShipStation, per store) ────────────────

const syncingShipFromId = ref(null)

async function syncStoreShipFrom(store) {
  syncingShipFromId.value = store.id
  error.value             = ''
  try {
    const { data } = await shippingApi.syncStoreShipFrom(store.id)
    const idx = stores.value.findIndex(s => s.id === store.id)
    if (idx !== -1) stores.value[idx] = data
    showToast(t('shipping.shipFromAddressSynced', { name: store.name }))
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('shipping.failedToSyncShipFromAddress')
  } finally {
    syncingShipFromId.value = null
  }
}

function shipFromAddressLine(store) {
  const parts = [
    store.ship_from_street1,
    store.ship_from_street2,
    [store.ship_from_city, store.ship_from_state, store.ship_from_postal_code].filter(Boolean).join(', '),
    store.ship_from_country,
  ].filter(Boolean)
  return parts.join(' · ')
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const subUserFilter = ref('') // '' = all, 'unassigned' = no sub-user, else a sub-user id

function accountStores(accountId) {
  let list = stores.value.filter(s => s.shipstation_account_id === accountId)
  if (subUserFilter.value === 'unassigned') {
    list = list.filter(s => !s.assigned_sub_user_ids?.length)
  } else if (subUserFilter.value) {
    const id = Number(subUserFilter.value)
    list = list.filter(s => s.assigned_sub_user_ids?.includes(id))
  }
  return list
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-end">
      <div class="flex items-center gap-2">
        <select v-model="subUserFilter"
          class="rounded-lg border border-card-border px-3 py-2 text-sm bg-white text-text-primary">
          <option value="">{{ t('shipping.allCustomers') }}</option>
          <option value="unassigned">{{ t('shipping.unassigned') }}</option>
          <option v-for="su in subUsers" :key="su.id" :value="su.id">{{ su.full_name || su.email }}</option>
        </select>
        <button @click="openAddModal" class="btn-primary text-sm">{{ t('shipping.addAccount') }}</button>
      </div>
    </div>

    <!-- Feedback -->
    <div v-if="error"   class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <div v-if="loading" class="space-y-3">
      <div v-for="i in 2" :key="i" class="card p-4 h-24 animate-pulse bg-gray-100" />
    </div>

    <!-- Empty state -->
    <div v-else-if="!accounts.length"
      class="card p-12 text-center text-text-secondary">
      <div class="text-4xl mb-3">🔌</div>
      <div class="font-semibold">{{ t('shipping.noAccountsConnected') }}</div>
      <div class="text-sm mt-1">{{ t('shipping.addApiKeyHint') }}</div>
      <button @click="openAddModal" class="btn-primary mt-4 text-sm">{{ t('shipping.connectShipStationButton') }}</button>
    </div>

    <!-- Account cards -->
    <div v-else class="space-y-6">
      <div v-for="acc in accounts" :key="acc.id" class="card overflow-hidden">
        <!-- Account header -->
        <div class="flex items-center justify-between px-5 py-4 border-b border-card-border">
          <div>
            <div class="font-semibold">{{ acc.label }}</div>
            <div class="text-xs text-text-secondary mt-0.5">
              {{ t('shipping.apiVersionLabel', { version: acc.api_version }) }}
              <span :class="acc.is_active ? 'text-emerald-600' : 'text-red-500'">
                {{ acc.is_active ? t('shipping.active') : t('shipping.inactive') }}
              </span>
              · {{ t('shipping.trackingKeyLabel') }}
              <span :class="acc.tracking_v2_configured ? 'text-emerald-600' : 'text-text-muted italic'">
                {{ acc.tracking_v2_configured ? t('shipping.trackingKeyConfigured') : t('shipping.trackingKeyNotSet') }}
              </span>
            </div>
          </div>
          <div class="flex gap-2">
            <button @click="registerWebhooks(acc)" :disabled="webhookRegId === acc.id"
              class="btn-secondary text-xs py-1.5 px-3"
              :title="t('shipping.webhooksTooltip')">
              {{ webhookRegId === acc.id ? '…' : t('shipping.webhooksButton') }}
            </button>
            <button @click="syncAccount(acc)" :disabled="syncingId === acc.id"
              class="btn-secondary text-xs py-1.5 px-3">
              {{ syncingId === acc.id ? t('shipping.syncingEllipsis') : t('shipping.syncStoresButton') }}
            </button>
            <button @click="openTrackingKeyModal(acc)"
              class="btn-secondary text-xs py-1.5 px-3"
              :title="t('shipping.trackingKeyTooltip')">
              {{ t('shipping.trackingKeyButton') }}
            </button>
            <button @click="openEditModal(acc)"
              class="btn-secondary text-xs py-1.5 px-3">
              {{ t('shipping.editCredentialsButton') }}
            </button>
            <button @click="deleteAccount(acc)"
              class="btn-secondary text-xs py-1.5 px-3 text-red-600 hover:bg-red-50">
              {{ t('common.delete') }}
            </button>
          </div>
        </div>

        <!-- Stores under this account -->
        <div class="p-4">
          <div class="text-xs font-medium text-text-secondary mb-3">
            {{ t('shipping.storesCount', { count: accountStores(acc.id).length }) }}
          </div>
          <div v-if="!accountStores(acc.id).length" class="text-sm text-text-muted">
            {{ subUserFilter ? t('shipping.noStoresMatchFilter') : t('shipping.noStoresYet') }}
          </div>
          <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div v-for="store in accountStores(acc.id)" :key="store.id"
              class="p-3 rounded-lg border border-card-border space-y-2">
              <!-- Store header row -->
              <div class="flex items-center justify-between">
                <div>
                  <div class="font-medium text-sm">{{ store.name }}</div>
                  <div class="text-xs text-text-secondary">
                    {{ store.marketplace }} ·
                    {{ t('shipping.subUsersAssignedCount', { count: store.assigned_sub_user_ids?.length ?? 0 }) }}
                  </div>
                </div>
                <div class="flex gap-1.5 shrink-0 ml-2">
                  <button @click="syncStoreOrders(store)" :disabled="syncingStoreId === store.id"
                    class="btn-secondary text-xs py-1 px-2.5 disabled:opacity-50"
                    :title="t('shipping.syncOrdersTooltip')">
                    {{ syncingStoreId === store.id ? '…' : t('shipping.syncButton') }}
                  </button>
                  <button @click="openAssign(store)"
                    class="btn-secondary text-xs py-1 px-3">
                    {{ t('shipping.assignButton') }}
                  </button>
                </div>
              </div>
              <!-- Sender name (inline edit) -->
              <div v-if="editingSenderStoreId === store.id" class="flex gap-2 items-end pt-1">
                <div class="flex-1">
                  <label class="text-[10px] text-text-muted block mb-0.5">{{ t('shipping.senderNameLabel') }}</label>
                  <input v-model="senderForm.ship_from_name" type="text"
                    :placeholder="t('shipping.senderNamePlaceholder')"
                    class="w-full rounded border border-card-border px-2 py-1 text-xs" />
                </div>
                <div class="flex-1">
                  <label class="text-[10px] text-text-muted block mb-0.5">{{ t('shipping.companyOptionalLabel') }}</label>
                  <input v-model="senderForm.ship_from_company" type="text"
                    :placeholder="t('shipping.companyPlaceholder')"
                    class="w-full rounded border border-card-border px-2 py-1 text-xs" />
                </div>
                <button @click="saveSender(store)" :disabled="senderSaving"
                  class="btn-primary text-xs py-1 px-3 shrink-0 disabled:opacity-50">
                  {{ senderSaving ? '…' : t('common.save') }}
                </button>
                <button @click="editingSenderStoreId = null"
                  class="text-xs text-text-muted hover:text-text-primary px-1">✕</button>
              </div>
              <div v-else class="flex items-center gap-2 text-xs text-text-secondary">
                <span v-if="store.ship_from_name" class="font-medium text-text-primary">
                  "{{ store.ship_from_name }}"
                </span>
                <span v-else class="italic">{{ t('shipping.noCustomSenderName') }}</span>
                <button @click="openSenderEdit(store)"
                  class="text-accent hover:underline ml-auto">{{ t('shipping.editSenderButton') }}</button>
              </div>

              <!-- Ship-from address — read-only, synced from this store's ShipStation warehouse -->
              <div class="pt-2 border-t border-card-border/60 text-xs">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="text-text-muted mb-0.5">{{ t('shipping.shipFromAddressHeader') }}</div>
                    <div v-if="store.ship_from_configured" class="text-text-secondary">
                      {{ shipFromAddressLine(store) }}
                      <span v-if="store.ship_from_phone" class="text-text-muted"> · {{ store.ship_from_phone }}</span>
                    </div>
                    <div v-else class="text-amber-600 italic">
                      {{ t('shipping.shipFromNotConfigured') }}
                    </div>
                  </div>
                  <button @click="syncStoreShipFrom(store)" :disabled="syncingShipFromId === store.id"
                    class="btn-secondary text-xs py-1 px-2.5 shrink-0 disabled:opacity-50"
                    :title="t('shipping.syncAddressTooltip')">
                    {{ syncingShipFromId === store.id ? '…' : t('shipping.syncAddressButton') }}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Edit credentials modal -->
  <Teleport to="body">
    <div v-if="editModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
        <h3 class="font-semibold text-lg">{{ t('shipping.editAccountCredentialsTitle') }}</h3>
        <div class="text-sm text-text-secondary">{{ editTarget?.label }}</div>

        <div v-if="editError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          {{ editError }}
        </div>

        <div aria-hidden="true" style="position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0;">
          <input type="text" name="username" autocomplete="username" tabindex="-1" />
          <input type="password" name="password" autocomplete="current-password" tabindex="-1" />
        </div>

        <div class="space-y-3">
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('shipping.labelField') }}</label>
            <input v-model="editForm.label" type="text" autocomplete="off"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
          <div class="border-t border-card-border pt-3">
            <div class="text-xs text-text-muted mb-2">{{ t('shipping.leaveBlankHint') }}</div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('shipping.newApiKeyLabel') }}</label>
              <input v-model="editForm.api_key" type="password" autocomplete="new-password"
                :placeholder="t('shipping.enterNewKeyPlaceholder')"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
            </div>
          </div>
          <div v-if="editTarget?.api_version === 'V1'">
            <label class="text-xs text-text-secondary block mb-1">{{ t('shipping.newApiSecretLabel') }}</label>
            <input v-model="editForm.api_secret" type="password" autocomplete="new-password"
              :placeholder="t('shipping.enterNewSecretPlaceholder')"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
          </div>
        </div>

        <div v-if="editForm.api_key" class="text-xs text-text-muted bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
          {{ t('shipping.newCredentialsVerifyHint') }}
        </div>

        <div class="flex gap-3 pt-1">
          <button @click="editModal = false" class="btn-secondary flex-1 text-sm">{{ t('common.cancel') }}</button>
          <button @click="submitEdit" :disabled="editLoading"
            class="btn-primary flex-1 text-sm disabled:opacity-50">
            {{ editLoading ? t('shipping.verifyingEllipsis') : t('shipping.saveChangesButton') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Tracking-only V2 key modal -->
  <Teleport to="body">
    <div v-if="trackingKeyModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
        <h3 class="font-semibold text-lg">{{ t('shipping.trackingKeyModalTitle') }}</h3>
        <div class="text-sm text-text-secondary">{{ trackingKeyTarget?.label }}</div>
        <div class="text-xs text-text-muted bg-sky-50 border border-sky-100 rounded-lg px-3 py-2">
          {{ t('shipping.trackingKeyExplainer') }}
        </div>

        <div v-if="trackingKeyError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          {{ trackingKeyError }}
        </div>

        <!-- Decoy credential pair — gives Chrome's saved-login autofill a harmless
             place to land instead of the real key field or, worse, an unrelated
             input elsewhere on the page (the sidebar search box). Never read from. -->
        <div aria-hidden="true" style="position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0;">
          <input type="text" name="username" autocomplete="username" tabindex="-1" />
          <input type="password" name="password" autocomplete="current-password" tabindex="-1" />
        </div>

        <div>
          <label class="text-xs text-text-secondary block mb-1">{{ t('shipping.trackingKeyFieldLabel') }}</label>
          <input v-model="trackingKeyForm.tracking_v2_api_key" type="password" autocomplete="new-password"
            :placeholder="t('shipping.enterNewKeyPlaceholder')"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
        </div>

        <div class="flex gap-3 pt-1">
          <button @click="trackingKeyModal = false" class="btn-secondary flex-1 text-sm">{{ t('common.cancel') }}</button>
          <button @click="submitTrackingKey" :disabled="trackingKeyLoading || !trackingKeyForm.tracking_v2_api_key"
            class="btn-primary flex-1 text-sm disabled:opacity-50">
            {{ trackingKeyLoading ? t('shipping.verifyingEllipsis') : t('shipping.saveChangesButton') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Add account modal -->
  <Teleport to="body">
    <div v-if="addModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
      >
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
        <h3 class="font-semibold text-lg">{{ t('shipping.connectAccountTitle') }}</h3>

        <div v-if="addError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          {{ addError }}
        </div>

        <div aria-hidden="true" style="position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0;">
          <input type="text" name="username" autocomplete="username" tabindex="-1" />
          <input type="password" name="password" autocomplete="current-password" tabindex="-1" />
        </div>

        <div class="space-y-3">
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('shipping.labelExampleHint') }}</label>
            <input v-model="addForm.label" type="text" autocomplete="off"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('shipping.apiVersionField') }}</label>
            <select v-model="addForm.api_version"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm">
              <option value="V1">{{ t('shipping.v1Option') }}</option>
              <option value="V2">{{ t('shipping.v2Option') }}</option>
            </select>
          </div>
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('shipping.apiKeyField') }}</label>
            <input v-model="addForm.api_key" type="password" autocomplete="new-password"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
          </div>
          <div v-if="addForm.api_version === 'V1'">
            <label class="text-xs text-text-secondary block mb-1">{{ t('shipping.apiSecretField') }}</label>
            <input v-model="addForm.api_secret" type="password" autocomplete="new-password"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
          </div>
        </div>

        <div class="text-xs text-text-muted bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
          {{ t('shipping.credentialsEncryptedHint') }}
        </div>

        <div class="flex gap-3 pt-1">
          <button @click="addModal = false" class="btn-secondary flex-1 text-sm">{{ t('common.cancel') }}</button>
          <button @click="submitAdd" :disabled="addLoading || !addForm.api_key || !addForm.label"
            class="btn-primary flex-1 text-sm disabled:opacity-50">
            {{ addLoading ? t('shipping.verifyingEllipsis') : t('shipping.connectButton') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Assign customers modal -->
  <Teleport to="body">
    <div v-if="assignModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
      >
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4">
        <h3 class="font-semibold">{{ t('shipping.assignCustomersTitle') }}</h3>
        <div class="text-sm text-text-secondary">{{ t('shipping.storeLabel') }} <b>{{ assignStore?.name }}</b></div>

        <div class="space-y-2 max-h-60 overflow-y-auto">
          <label v-for="su in subUsers" :key="su.id"
            class="flex items-center gap-3 p-2 rounded-lg hover:bg-sidebar-bg cursor-pointer">
            <input type="checkbox"
              :checked="assignSelected.includes(su.id)"
              @change="toggleSub(su.id)"
              class="accent-accent" />
            <div class="text-sm">
              <div class="font-medium">{{ su.full_name || su.email }}</div>
              <div class="text-xs text-text-secondary">{{ su.email }}</div>
            </div>
          </label>
          <div v-if="!subUsers.length" class="text-sm text-text-muted text-center py-4">
            {{ t('shipping.noSubUsersYet') }}
          </div>
        </div>

        <div class="flex gap-3">
          <button @click="assignModal = false" class="btn-secondary flex-1 text-sm">{{ t('common.cancel') }}</button>
          <button @click="saveAssign" :disabled="assignLoading"
            class="btn-primary flex-1 text-sm">
            {{ assignLoading ? t('common.saving') : t('common.save') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
