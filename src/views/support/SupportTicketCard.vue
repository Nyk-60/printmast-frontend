<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'

const props = defineProps({
  ticket: { type: Object, required: true },
  now: { type: Number, required: true },
})
defineEmits(['click'])

const { t } = useI18n()
const auth = useAuthStore()

function statusBadgeClass(status) {
  return status === 'resolved' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
}

const elapsed = computed(() => {
  const ts = new Date(props.ticket.last_message_at).getTime()
  const mins = Math.max(0, Math.round((props.now - ts) / 60000))
  if (mins < 60) return t('support.card.elapsedMinutes', { mins })
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  if (hours < 24) return t('support.card.elapsedHours', { hours, mins: remMins })
  const days = Math.floor(hours / 24)
  return t('support.card.elapsedDays', { days, hours: hours % 24 })
})
</script>

<template>
  <button type="button" @click="$emit('click')"
    class="card p-3 text-left w-full transition hover:shadow-md hover:-translate-y-0.5 text-xs">
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <div class="font-bold text-sm truncate">{{ ticket.subject }}</div>
        <div v-if="auth.isPrintCenter" class="font-semibold text-sm text-text-secondary truncate">{{ ticket.sub_user_name }}</div>
        <div v-if="ticket.order_number" class="text-text-muted truncate">{{ t('support.detail.orderLabel', { orderNumber: ticket.order_number }) }}</div>
      </div>
      <span class="badge shrink-0" :class="statusBadgeClass(ticket.status)">{{ t(`support.status.${ticket.status}`) }}</span>
    </div>

    <div v-if="ticket.last_message_preview" class="mt-2 text-text-secondary line-clamp-2">{{ ticket.last_message_preview }}</div>

    <div class="mt-2 flex items-center justify-between text-text-muted">
      <span>{{ t('support.messagesCount', { count: ticket.message_count }) }}</span>
      <span>{{ elapsed }}</span>
    </div>
  </button>
</template>
