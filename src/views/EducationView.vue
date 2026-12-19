<script setup>
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const guides = [
  { title: t('education.guides.gettingStarted'), minutes: 5 },
  { title: t('education.guides.matchingEtsyVariants'), minutes: 8 },
  { title: t('education.guides.designingDarkLight'), minutes: 12 },
  { title: t('education.guides.shippingLabels'), minutes: 7 }
]
</script>

<template>
  <div class="space-y-4">
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <article v-for="g in guides" :key="g.title" class="card p-5 hover:shadow-md transition cursor-pointer">
        <div class="text-xs text-accent-dark">{{ t('education.guideMinutes', { minutes: g.minutes }) }}</div>
        <h3 class="mt-2 font-semibold">{{ g.title }}</h3>
      </article>
    </div>
  </div>
</template>
