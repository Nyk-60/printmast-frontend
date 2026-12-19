<script setup>
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ordersApi } from '@/api/endpoints'
import { carrierMeta } from '@/utils/carriers'

const { t } = useI18n()

const zoomedImage = ref('')
const zoomedImageKind = ref('item') // 'item' (product photo) | 'design' (print artwork)
const costBreakdownOrderId = ref(null)

// Same total + breakdown the Orders page itself shows for "Order Cost".
function orderCostTotal(order) {
  return Number(order.item_cost || 0) + Number(order.shipping_cost || 0) + Number(order.extra_print_area_fee || 0)
}

function toggleCostBreakdown(order) {
  costBreakdownOrderId.value = costBreakdownOrderId.value === order.id ? null : order.id
}

function colorScopeLabel(design) {
  if (design.color_scope === 'all') return t('printCenterActivityLog.colorScope.all')
  if (design.color_scope === 'dark') return t('printCenterActivityLog.colorScope.dark')
  if (design.color_scope === 'light') return t('printCenterActivityLog.colorScope.light')
  return design.specific_color || ''
}

const query    = ref('')
const results  = ref([])
const loading  = ref(false)
const error    = ref('')
const searched = ref(false)

const STATUS_CLS = {
  new:           'bg-gray-100 text-gray-700',
  matching:      'bg-amber-100 text-amber-800',
  ready:         'bg-blue-100 text-blue-800',
  sent_to_print: 'bg-purple-100 text-purple-800',
  in_production: 'bg-indigo-100 text-indigo-800',
  shipped:       'bg-emerald-100 text-emerald-800',
  delivered:     'bg-emerald-100 text-emerald-800',
  cancelled:     'bg-red-100 text-red-700',
  refunded:      'bg-orange-100 text-orange-700',
}

const STATUS_LABEL = computed(() => ({
  new: t('printCenterActivityLog.statusLabels.new'),
  matching: t('printCenterActivityLog.statusLabels.matching'),
  ready: t('printCenterActivityLog.statusLabels.ready'),
  sent_to_print: t('printCenterActivityLog.statusLabels.sent_to_print'),
  in_production: t('printCenterActivityLog.statusLabels.in_production'),
  shipped: t('printCenterActivityLog.statusLabels.shipped'),
  delivered: t('printCenterActivityLog.statusLabels.delivered'),
  cancelled: t('printCenterActivityLog.statusLabels.cancelled'),
  refunded: t('printCenterActivityLog.statusLabels.refunded'),
}))

const EVENT_STYLES = {
  imported:         { icon: '📥', color: 'text-text-secondary' },
  matched:          { icon: '🔗', color: 'text-blue-600' },
  design_uploaded:  { icon: '🎨', color: 'text-blue-600' },
  design_removed:   { icon: '🗑️', color: 'text-text-muted' },
  ready:            { icon: '✅', color: 'text-emerald-600' },
  sent_to_print:    { icon: '🖨️', color: 'text-purple-600' },
  recalled:         { icon: '↩️', color: 'text-amber-600' },
  label_attempt:    { icon: '⏳', color: 'text-text-secondary' },
  label_confirmed:  { icon: '🏷️', color: 'text-emerald-600' },
  label_failed:     { icon: '⚠️', color: 'text-red-600' },
  in_production:    { icon: '🏭', color: 'text-purple-600' },
  shipped:          { icon: '📦', color: 'text-emerald-600' },
  cancelled:        { icon: '✕', color: 'text-red-600' },
  status_synced:    { icon: '🔄', color: 'text-text-muted' },
  shipstation_notified:      { icon: '📣', color: 'text-emerald-600' },
  shipstation_notify_failed: { icon: '⚠️', color: 'text-red-600' },
  hidden:           { icon: '👁️', color: 'text-text-muted' },
}

// Same green design-thumbnail background used on the Orders page.
const CHECKER_BG = {
  backgroundColor: '#049900',
}

function eventStyle(type) {
  return EVENT_STYLES[type] || { icon: '•', color: 'text-text-secondary' }
}

function formatTime(iso, tz) {
  // Always English regardless of the viewer's OS/browser locale — app UI
  // stays English even though this project's chat/support is Turkish.
  // `tz` pins the result to a specific IANA zone (PC's or the sub-user's own)
  // instead of whatever the viewer's own browser/OS happens to be set to.
  return new Date(iso).toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    ...(tz ? { timeZone: tz } : {}),
  })
}

async function search() {
  const q = query.value.trim()
  if (!q) { results.value = []; searched.value = false; return }
  loading.value = true
  error.value   = ''
  searched.value = true
  try {
    const { data } = await ordersApi.activityLog(q)
    results.value = data
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('printCenterActivityLog.searchFailed')
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <p class="text-sm text-text-muted">
      {{ t('printCenterActivityLog.intro') }}
    </p>

    <div class="card p-4 flex gap-2">
      <input
        v-model="query"
        @keyup.enter="search"
        type="text"
        :placeholder="t('printCenterActivityLog.searchPlaceholder')"
        class="flex-1 rounded-lg border border-card-border px-3 py-2 text-sm"
      />
      <button @click="search" :disabled="loading" class="btn-primary text-sm px-4">
        {{ loading ? t('printCenterActivityLog.searching') : t('printCenterActivityLog.search') }}
      </button>
    </div>

    <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{{ error }}</div>

    <div v-if="searched && !loading && !error && results.length === 0" class="card p-6 text-center text-sm text-text-muted">
      {{ t('printCenterActivityLog.noOrdersFound', { query }) }}
    </div>

    <!-- Each match: the order's own card (same look as an Orders page row) -->
    <!-- at the top, full width; the activity log starts right below it. -->
    <div v-for="order in results" :key="order.id" class="space-y-4">

      <!-- ── Order card — same layout as a real Orders page row ─────────── -->
      <div class="card p-5">
        <div class="flex items-start justify-between gap-4 mb-4 pb-4 border-b border-card-border">
          <div class="min-w-0">
            <div class="text-lg font-bold leading-tight">
              #{{ order.shipstation_order_number || order.external_order_number }}
            </div>
            <div class="text-text-secondary text-sm mt-0.5">{{ order.customer_name }}</div>
          </div>
          <div class="text-right shrink-0 space-y-1.5">
            <div class="flex items-center justify-end gap-3">
              <span class="inline-block text-sm font-semibold px-3 py-1.5 rounded-full capitalize"
                :class="STATUS_CLS[order.status] ?? 'bg-gray-100 text-gray-600'">
                {{ STATUS_LABEL[order.status] ?? order.status.replace('_', ' ') }}
              </span>
              <div class="relative">
                <button @click="toggleCostBreakdown(order)"
                  class="flex items-center gap-1.5 text-sm hover:bg-sidebar-bg rounded-lg px-1.5 py-0.5 -mx-1.5 transition">
                  <span class="text-text-muted font-bold shrink-0">{{ t('printCenterActivityLog.orderCost') }}</span>
                  <span class="font-bold text-blue-600 tabular-nums">${{ orderCostTotal(order).toFixed(2) }}</span>
                  <span class="text-text-muted text-xs shrink-0">▾</span>
                </button>
                <template v-if="costBreakdownOrderId === order.id">
                  <div class="fixed inset-0 z-40" @click="costBreakdownOrderId = null"></div>
                  <div @click.stop
                    class="absolute right-0 top-full mt-1 w-56 z-50 bg-white rounded-xl shadow-2xl border border-card-border p-3 space-y-1.5">
                    <div class="flex items-center justify-between text-xs">
                      <span class="text-text-secondary">{{ t('printCenterActivityLog.itemPrice') }}</span>
                      <span class="font-semibold text-text-primary tabular-nums">${{ Number(order.item_cost || 0).toFixed(2) }}</span>
                    </div>
                    <div class="flex items-center justify-between text-xs">
                      <span class="text-text-secondary">{{ t('printCenterActivityLog.shipping') }}</span>
                      <span class="font-semibold text-text-primary tabular-nums">${{ Number(order.shipping_cost || 0).toFixed(2) }}</span>
                    </div>
                    <div v-if="Number(order.extra_print_area_fee) > 0" class="flex items-center justify-between text-xs">
                      <span class="text-text-secondary">{{ t('printCenterActivityLog.extraPrintArea') }}</span>
                      <span class="font-semibold text-text-primary tabular-nums">${{ Number(order.extra_print_area_fee).toFixed(2) }}</span>
                    </div>
                    <div class="border-t border-card-border pt-1.5 flex items-center justify-between text-xs">
                      <span class="font-bold text-text-primary">{{ t('printCenterActivityLog.total') }}</span>
                      <span class="font-bold text-blue-600 tabular-nums">${{ orderCostTotal(order).toFixed(2) }}</span>
                    </div>
                  </div>
                </template>
              </div>
            </div>
            <div class="flex items-center justify-end gap-4 text-sm text-text-secondary">
              <span class="flex items-center gap-1.5">
                <svg class="w-4 h-4 shrink-0 text-text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M3 9l9-6 9 6v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9z" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                {{ order.store_name }}
              </span>
              <span class="flex items-center gap-1.5">
                <svg class="w-4 h-4 shrink-0 text-text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75M13 7a4 4 0 11-8 0 4 4 0 018 0z" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                {{ order.sub_user_name || '—' }}
              </span>
            </div>
          </div>
        </div>

        <!-- Body: [items + designs column] [ship-to + shipping column] — the
             exact split the Orders page itself uses. -->
        <div class="flex gap-4">
          <div class="flex-1 min-w-0">
            <!-- Negative-price lines (discounts/coupons ShipStation sends as a
                 synthetic "item") are never real products — skip them, same
                 as the Orders page does. -->
            <template v-for="(item, idx) in order.items" :key="item.id">
            <div v-if="Number(item.unit_price) >= 0" class="flex"
              :class="idx > 0 ? 'border-t border-dashed border-card-border' : ''">
              <div class="flex-1 min-w-0 flex gap-4 px-2 pt-2 pb-4">
                <img v-if="item.display_image_url || item.image_url"
                  :src="item.display_image_url || item.image_url" :alt="item.raw_product_name"
                  @click="zoomedImage = item.display_image_url || item.image_url; zoomedImageKind = 'item'"
                  class="w-24 h-24 rounded-lg object-cover border border-card-border shrink-0 cursor-zoom-in" />
                <div v-else class="w-24 h-24 rounded-lg bg-gray-100 border border-card-border shrink-0
                  flex items-center justify-center text-text-muted text-[10px] text-center">{{ t('printCenterActivityLog.noImage') }}</div>
                <div class="min-w-0 flex-1">
                  <div class="font-semibold text-sm leading-snug">{{ item.raw_product_name }}</div>
                  <div class="text-sm text-text-secondary mt-1">{{ t('printCenterActivityLog.qty', { n: item.quantity }) }}</div>
                  <div v-if="item.is_matched" class="text-sm text-text-secondary">
                    {{ [item.pc_variant_size, item.pc_variant_color].filter(Boolean).join(' / ') }}
                  </div>
                </div>
              </div>

              <div v-if="item.designs?.length" class="flex-1 min-w-0 border-l border-card-border py-2 pl-4">
                <div class="flex gap-3 overflow-x-auto pb-0.5" style="scrollbar-width:none">
                  <div v-for="design in item.designs" :key="design.id" class="relative shrink-0 w-40 flex flex-col">
                    <div class="relative w-40 h-40 rounded-lg border border-card-border overflow-hidden" :style="CHECKER_BG">
                      <img :src="design.file" :alt="design.print_area_name"
                        @click="zoomedImage = design.file; zoomedImageKind = 'design'"
                        class="w-full h-full object-contain cursor-zoom-in" />
                    </div>
                    <div class="flex gap-1 mt-1.5">
                      <span class="flex-1 min-w-0 text-center text-xs font-semibold tracking-tight text-text-primary bg-gray-100 rounded px-1 py-0.5 truncate" style="word-spacing:-1px">
                        {{ design.print_area_name }}
                      </span>
                      <span v-if="colorScopeLabel(design)" class="flex-1 min-w-0 text-center text-xs font-semibold tracking-tight text-text-primary bg-gray-100 rounded px-1 py-0.5 truncate" style="word-spacing:-1px">
                        {{ colorScopeLabel(design) }}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              <div v-else-if="item.is_design_free" class="flex-1 min-w-0 border-l border-card-border py-4 px-4 flex items-center">
                <span class="text-xs font-bold text-red-600">{{ t('printCenterActivityLog.noDesignPrintBlank') }}</span>
              </div>
            </div>
            </template>
          </div>

          <!-- Ship to + Shipping -->
          <div class="w-72 shrink-0 space-y-3 pl-4 border-l border-card-border">
            <div>
              <div class="text-xs font-semibold text-text-muted uppercase tracking-wide mb-1.5">{{ t('printCenterActivityLog.shipTo') }}</div>
              <div class="text-sm space-y-0.5">
                <div class="font-bold text-text-primary">{{ order.ship_to_name }}</div>
                <div v-if="order.ship_to_company" class="text-text-secondary">{{ order.ship_to_company }}</div>
                <div class="text-text-secondary leading-snug">{{ order.ship_to_address1 }}</div>
                <div v-if="order.ship_to_address2" class="text-text-secondary leading-snug">{{ order.ship_to_address2 }}</div>
                <div class="text-text-secondary leading-snug">{{ [order.ship_to_city, order.ship_to_state].filter(Boolean).join(', ') }}{{ order.ship_to_postal_code ? ' ' + order.ship_to_postal_code : '' }}</div>
              </div>
            </div>

            <div v-if="order.selected_service_name || order.label_attempts?.length" class="border-t border-card-border pt-3">
              <div class="text-xs font-semibold text-text-muted uppercase tracking-wide mb-1.5">{{ t('printCenterActivityLog.shipping') }}</div>
              <div v-if="order.selected_service_name" class="flex items-center justify-between gap-2 text-sm">
                <span class="flex items-center gap-2 min-w-0">
                  <img v-if="carrierMeta(order.selected_carrier_code)" :src="carrierMeta(order.selected_carrier_code).logo"
                    @error="e => e.target.style.display='none'" class="w-6 h-6 object-contain shrink-0" />
                  <span class="text-text-primary font-semibold text-sm truncate">{{ order.selected_service_name }}</span>
                </span>
                <span v-if="order.shipping_cost" class="text-emerald-600 font-bold text-sm shrink-0">${{ Number(order.shipping_cost).toFixed(2) }}</span>
              </div>

              <!-- Full label history — voided labels (if any) stay visible, struck through -->
              <div v-if="order.label_attempts?.length" class="mt-2 space-y-1">
                <div v-for="a in order.label_attempts" :key="a.id" class="flex items-center gap-2">
                  <a v-if="a.tracking_url" :href="a.tracking_url" target="_blank" rel="noopener" :title="a.tracking_number"
                    class="font-mono text-sm font-bold hover:underline truncate"
                    :class="a.status === 'voided' ? 'line-through text-text-muted' : ''"
                    :style="a.status === 'voided' ? '' : 'color:#124b9f'">
                    {{ a.tracking_number }}
                  </a>
                  <span v-else :title="a.tracking_number"
                    class="font-mono text-sm font-bold truncate"
                    :class="a.status === 'voided' ? 'line-through text-text-muted' : 'text-text-primary'">
                    {{ a.tracking_number }}
                  </span>
                  <span v-if="a.status === 'voided'" class="text-[11px] font-semibold text-red-500 shrink-0">{{ t('printCenterActivityLog.voided') }}</span>
                  <span v-if="a.cost" class="text-xs text-text-muted shrink-0 ml-auto">${{ Number(a.cost).toFixed(2) }}</span>
                </div>
              </div>
              <div v-else-if="order.tracking_number" class="mt-1">
                <a v-if="order.tracking_url" :href="order.tracking_url" target="_blank" rel="noopener"
                  class="font-mono text-sm font-bold hover:underline break-all" style="color:#124b9f">{{ order.tracking_number }}</a>
                <span v-else class="font-mono text-sm font-bold text-text-primary break-all">{{ order.tracking_number }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- ── Activity log — starts right below the order card ───────────── -->
      <div class="card p-5">
        <div v-if="order.events.length === 0" class="text-sm text-text-muted italic">{{ t('printCenterActivityLog.noActivityRecorded') }}</div>
        <ol v-else class="space-y-3">
          <li v-for="ev in order.events" :key="ev.id" class="flex gap-3 text-sm">
            <span class="shrink-0">{{ eventStyle(ev.event_type).icon }}</span>
            <div class="flex-1 min-w-0">
              <div :class="['font-medium', eventStyle(ev.event_type).color]">{{ ev.event_type_display }}</div>
              <div v-if="ev.description" class="text-text-secondary text-xs mt-0.5 break-words">{{ ev.description }}</div>
              <div class="text-text-muted text-xs mt-0.5">
                {{ formatTime(ev.created_at, order.pc_timezone) }} ({{ t('printCenterActivityLog.pc') }})
                <span v-if="order.sub_user_timezone"> · {{ formatTime(ev.created_at, order.sub_user_timezone) }} ({{ t('printCenterActivityLog.user') }})</span>
                <span v-if="ev.actor_name"> · {{ ev.actor_name }}</span>
              </div>
            </div>
          </li>
        </ol>
      </div>
    </div>

    <!-- Image lightbox -->
    <div v-if="zoomedImage" @click="zoomedImage = ''"
      class="fixed inset-0 z-50 bg-black/70 flex items-center justify-center cursor-zoom-out p-8">
      <img :src="zoomedImage" :class="zoomedImageKind === 'design' ? 'max-w-5xl max-h-[90vh]' : 'max-w-full max-h-full'"
        class="rounded-lg shadow-2xl" />
    </div>
  </div>
</template>
