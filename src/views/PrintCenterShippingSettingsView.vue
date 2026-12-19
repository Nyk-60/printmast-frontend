<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const TABS = computed(() => [
  { name: 'pc-shipping-ship-from', label: t('printCenterShippingSettings.shipFromAddress') },
  { name: 'pc-shipping-pricing',   label: t('printCenterShippingSettings.pricing') },
  { name: 'pc-shipping-providers', label: t('printCenterShippingSettings.shippingProviders') },
  { name: 'pc-shipping-options',   label: t('printCenterShippingSettings.shippingOptions') },
  { name: 'pc-shipping-box-rules', label: t('printCenterShippingSettings.boxRules') },
])
</script>

<template>
  <div class="space-y-6">
    <div class="flex border-b border-card-border">
      <RouterLink v-for="tab in TABS" :key="tab.name" :to="{ name: tab.name }"
        class="px-5 py-2.5 text-sm font-semibold border-b-2 transition border-transparent text-text-secondary hover:text-text-primary"
        active-class="!border-accent !text-accent">
        {{ tab.label }}
      </RouterLink>
    </div>

    <RouterView />
  </div>
</template>
