<script setup>
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const cards = [
  { label: t('analysis.revenue'), value: '$4,820.40' },
  { label: t('analysis.avgOrderValue'), value: '$18.32' },
  { label: t('analysis.fulfillmentAvg'), value: t('analysis.fulfillmentAvgValue') },
  { label: t('analysis.returnRate'), value: '0.6%' }
]
</script>

<template>
  <div class="space-y-4">
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
      <div v-for="c in cards" :key="c.label" class="card p-5">
        <div class="text-sm text-text-secondary">{{ c.label }}</div>
        <div class="text-2xl font-bold mt-2">{{ c.value }}</div>
      </div>
    </div>
    <div class="card p-5 h-80 flex items-center justify-center text-text-muted">
      {{ t('analysis.chartPlaceholder') }}
    </div>
  </div>
</template>
