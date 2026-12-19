<script setup>
import { ref, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

// Global floating scroll-to-top / scroll-to-bottom buttons — the app scrolls
// the window itself (no inner overflow container), so these just drive
// window.scrollTo and show/hide based on how close the viewport already is
// to either end.
const showUp = ref(false)
const showDown = ref(false)

function checkScroll() {
  const scrollY = window.scrollY
  const scrollable = document.documentElement.scrollHeight - window.innerHeight
  showUp.value = scrollY > 300
  showDown.value = scrollable > 300 && scrollY < scrollable - 300
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function scrollToBottom() {
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' })
}

onMounted(() => {
  window.addEventListener('scroll', checkScroll, { passive: true })
  window.addEventListener('resize', checkScroll)
  checkScroll()
})

onUnmounted(() => {
  window.removeEventListener('scroll', checkScroll)
  window.removeEventListener('resize', checkScroll)
})
</script>

<template>
  <!-- Docked over the sidebar itself (w-60 = 15rem wide), not the page content —
       sitting in the content gutter used to drift onto the leftmost order card. -->
  <div class="fixed bottom-6 left-44 z-40 flex flex-col gap-2">
    <button v-if="showUp" type="button" @click="scrollToTop" :title="t('scrollButtons.scrollToTop')"
      class="w-10 h-10 rounded-full bg-white border border-card-border shadow-lg flex items-center justify-center text-text-secondary hover:text-accent hover:border-accent transition">
      <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path stroke-linecap="round" stroke-linejoin="round" d="M5 11l7-7 7 7M12 4v16" />
      </svg>
    </button>
    <button v-if="showDown" type="button" @click="scrollToBottom" :title="t('scrollButtons.scrollToBottom')"
      class="w-10 h-10 rounded-full bg-white border border-card-border shadow-lg flex items-center justify-center text-text-secondary hover:text-accent hover:border-accent transition">
      <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path stroke-linecap="round" stroke-linejoin="round" d="M19 13l-7 7-7-7M12 20V4" />
      </svg>
    </button>
  </div>
</template>
