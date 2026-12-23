<script setup>
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { shippingApi } from '@/api/endpoints'
import { carrierMeta } from '@/utils/carriers'

const { t } = useI18n()

const props = defineProps({
  params: { type: Object, required: true },
})

const loading = ref(false)
const buckets = ref([])
const summary = ref(null)

const STAGGER_STEP = 55
const STAGGER_CAP = 40

async function load() {
  loading.value = true
  try {
    const { data } = await shippingApi.stats(props.params)
    buckets.value = data.results ?? []
    summary.value = data.summary ?? null
  } catch {
    buckets.value = []
    summary.value = null
  } finally {
    loading.value = false
  }
}

watch(() => ({ ...props.params }), load, { immediate: true, deep: true })

function revealDelay(i) {
  return Math.min(i, STAGGER_CAP) * STAGGER_STEP + 'ms'
}

function carrierLabel(code) {
  return carrierMeta(code)?.name || code
}
</script>

<template>
  <div>
    <!-- PC-only: a real cost-vs-charged sanity gauge, reading Order.label_cost
         and the BalanceTransaction ledger directly rather than the per-bucket
         cards' markup-based figures below — see backend ShippingStatsView. -->
    <div v-if="summary" class="rounded-xl border border-card-border bg-white p-4 mb-4">
      <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));">
        <div>
          <div class="text-xs text-text-muted">{{ t('shippingStatsPanel.labelsPaid') }}</div>
          <div class="text-xl font-bold text-text-primary">${{ Number(summary.labels_paid_total).toFixed(2) }}</div>
        </div>
        <div>
          <div class="text-xs text-text-muted">{{ t('shippingStatsPanel.shippingChargedToCustomers') }}</div>
          <div class="text-xl font-bold text-text-primary">${{ Number(summary.shipping_charged_total).toFixed(2) }}</div>
        </div>
        <div>
          <div class="text-xs text-text-muted">{{ t('shippingStatsPanel.shippingMargin') }}</div>
          <div class="text-xl font-bold" :class="summary.margin >= 0 ? 'text-emerald-600' : 'text-red-600'">
            ${{ Number(summary.margin).toFixed(2) }}
          </div>
        </div>
        <div>
          <div class="text-xs text-text-muted">{{ t('shippingStatsPanel.purchasedLabelOrders') }}</div>
          <div class="text-xl font-bold text-text-primary">{{ summary.purchased_count }}</div>
        </div>
        <div>
          <div class="text-xs text-text-muted">{{ t('shippingStatsPanel.uploadedLabelOrders') }}</div>
          <div class="text-xl font-bold text-text-primary">{{ summary.uploaded_count }}</div>
        </div>
      </div>
    </div>

    <div v-if="loading" class="text-sm text-text-secondary text-center py-10">{{ t('common.loading') }}</div>
    <div v-else-if="!buckets.length" class="text-sm text-text-secondary text-center py-10">
      {{ t('shippingStatsPanel.noShipmentsInPeriod') }}
    </div>
    <div v-else class="grid gap-4" style="grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));">
      <div v-for="(b, i) in buckets" :key="b.carrier_code + '|' + b.service_label"
        class="stat-reveal rounded-xl border border-card-border bg-white p-4"
        :style="{ animationDelay: revealDelay(i) }">
        <div class="flex items-center gap-2">
          <img v-if="carrierMeta(b.carrier_code)" :src="carrierMeta(b.carrier_code).logo" :alt="carrierLabel(b.carrier_code)"
            class="w-6 h-6 object-contain shrink-0" />
          <div class="min-w-0">
            <div class="text-base font-semibold text-text-primary leading-tight truncate">{{ carrierLabel(b.carrier_code) }}</div>
            <div class="text-sm text-text-muted leading-tight truncate">{{ b.service_label }}</div>
          </div>
        </div>
        <div class="flex items-end justify-between mt-3 pt-3 border-t border-card-border">
          <div>
            <div class="text-4xl font-bold text-text-primary">{{ b.shipped }}</div>
            <div class="text-sm text-text-muted">{{ t('shippingStatsPanel.shippedCost', { cost: Number(b.shipped_cost).toFixed(2) }) }}</div>
          </div>
          <div class="text-right">
            <div class="text-2xl font-bold text-red-500">{{ b.voided }}</div>
            <div class="text-sm text-text-muted">{{ t('shippingStatsPanel.voidedCost', { cost: Number(b.voided_cost).toFixed(2) }) }}</div>
          </div>
        </div>
        <!-- PC-only: wholesale cost + margin — the backend never sends these
             keys to a sub-user, so this section simply doesn't render there. -->
        <div v-if="b.shipped_real_cost !== undefined" class="mt-3 pt-3 border-t border-card-border space-y-1 text-sm">
          <div class="flex justify-between text-text-muted">
            <span>{{ t('shippingStatsPanel.realCost') }}</span>
            <span>${{ Number(b.shipped_real_cost).toFixed(2) }}<span v-if="b.voided_real_cost > 0"> {{ t('shippingStatsPanel.plusVoided', { amount: Number(b.voided_real_cost).toFixed(2) }) }}</span></span>
          </div>
          <div class="flex justify-between font-semibold" :class="b.shipped_margin >= 0 ? 'text-emerald-600' : 'text-red-600'">
            <span>{{ t('shippingStatsPanel.margin') }}</span>
            <span>${{ Number(b.shipped_margin).toFixed(2) }}<span v-if="b.voided_margin != 0"> {{ t('shippingStatsPanel.plusVoided', { amount: Number(b.voided_margin).toFixed(2) }) }}</span></span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
@keyframes statReveal {
  from { opacity: 0; transform: scale(0.82); }
  to   { opacity: 1; transform: scale(1); }
}
.stat-reveal {
  opacity: 0;
  animation: statReveal 0.32s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
</style>
