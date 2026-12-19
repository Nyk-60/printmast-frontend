<script setup>
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { announcementsApi } from '@/api/endpoints'

const { t } = useI18n()
const auth = useAuthStore()
const queue = ref([])
const dismissing = ref(false)

const current = computed(() => queue.value[0] || null)

onMounted(async () => {
  if (!(auth.isSubUser || auth.isTeamMember)) return
  try {
    const { data } = await announcementsApi.myPending()
    queue.value = data.results ?? data
  } catch {
    // popup just doesn't show — not worth blocking login over
  }
})

async function dismiss() {
  if (!current.value) return
  dismissing.value = true
  try {
    await announcementsApi.dismiss(current.value.id)
  } catch {
    // advance locally regardless — a failed dismiss shouldn't trap the user behind the popup
  } finally {
    queue.value = queue.value.slice(1)
    dismissing.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="current" class="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div class="px-6 py-5 bg-gradient-to-br from-accent/10 to-transparent">
          <div class="text-3xl mb-2">📢</div>
          <h3 class="font-semibold text-lg text-text-primary">{{ current.title }}</h3>
        </div>
        <div class="px-6 py-4 text-sm text-text-secondary whitespace-pre-wrap max-h-[50vh] overflow-y-auto">
          {{ current.body }}
        </div>
        <div class="px-6 py-4 border-t border-card-border flex items-center">
          <span v-if="queue.length > 1" class="text-xs text-text-muted">{{ t('announcementPopup.moreAfterThis', { count: queue.length - 1 }) }}</span>
          <button @click="dismiss" :disabled="dismissing" class="btn-primary text-sm ml-auto">
            {{ dismissing ? '…' : t('announcementPopup.gotIt') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
