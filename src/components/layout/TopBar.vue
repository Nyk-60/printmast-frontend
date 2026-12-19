<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { notificationsApi } from '@/api/endpoints'
import iconBell from '@/assets/icons/nav-bell.png'
import iconSupport from '@/assets/icons/nav-support.png'
import flagUs from '@/assets/icons/flag-us.png'
import flagTr from '@/assets/icons/flag-tr.png'

const router = useRouter()
const route  = useRoute()
const auth   = useAuthStore()
const { t }  = useI18n()

const balance       = computed(() => Number(auth.user?.profile?.balance ?? 0))
const accountSettingsRoute = computed(() => auth.isPrintCenter ? 'pc-account-settings' : 'account-settings')

// Each page's own i18n title key, keyed by route name — lets the page's h1
// live here instead (freeing a row of vertical space in the content area).
// Dashboard (dynamic "Welcome, X" greeting) and pc-analytics (dynamic PC name
// + its own back button) aren't generic enough for this and keep their own
// title in-page.
const PAGE_TITLE_KEYS = {
  orders: 'orders.header.title',
  catalog: 'catalog.title',
  designs: 'designLibrary.title',
  'product-stats': 'productStats.title',
  'shipping-stats': 'shippingStats.title',
  finance: 'financeSettings.title',
  'finance-balance-history': 'financeSettings.title',
  'finance-invoices': 'financeSettings.title',
  'finance-item-reports': 'financeSettings.title',
  'my-templates': 'myTemplates.title',
  'shipping-settings': 'subUserShippingSettings.title',
  'account-settings': 'accountSettings.title',
  'team-members': 'teamMembers.title',
  'pc-orders': 'printCenterOrders.title',
  production: 'production.title',
  'pc-catalog': 'printCenterCatalog.title',
  'pc-product-stats': 'printCenterProductStats.title',
  'pc-shipping-stats': 'printCenterShippingStats.title',
  integrations: 'integrations.title',
  'integrations-shipstation': 'integrations.title',
  'integrations-storage': 'integrations.title',
  'pc-account-settings': 'accountSettings.title',
  'pc-shipping-settings': 'printCenterShippingSettings.title',
  'pc-shipping-ship-from': 'printCenterShippingSettings.title',
  'pc-shipping-pricing': 'printCenterShippingSettings.title',
  'pc-shipping-providers': 'printCenterShippingSettings.title',
  'pc-shipping-options': 'printCenterShippingSettings.title',
  'pc-shipping-box-rules': 'printCenterShippingSettings.title',
  'sub-users': 'subUsers.title',
  'pc-team-members': 'pcTeamMembers.title',
  'pc-finance': 'pcFinanceSettings.title',
  'pc-finance-balance-history': 'pcFinanceSettings.title',
  'pc-finance-invoices': 'pcFinanceSettings.title',
  'pc-finance-item-reports': 'pcFinanceSettings.title',
  'reship-requests': 'reship.list.title',
  support: 'support.title',
  'activity-log': 'printCenterActivityLog.title',
  'pc-announcements': 'printCenterAnnouncements.title',
  'print-centers': 'printCenters.title',
  'platform-catalog': 'platformCatalog.title',
  education: 'education.title',
  analysis: 'analysis.title',
}
const pageTitle = computed(() => {
  const key = PAGE_TITLE_KEYS[route.name]
  return key ? t(key) : ''
})
const lang          = computed(() => auth.user?.language || 'en')
const showProfile   = ref(false)

const LANGUAGES = [
  { value: 'en', label: 'EN', flag: flagUs },
  { value: 'tr', label: 'TR', flag: flagTr },
]
const langOpen     = ref(false)
const currentFlag  = computed(() => LANGUAGES.find(l => l.value === lang.value)?.flag || flagUs)

async function selectLanguage(value) {
  langOpen.value = false
  if (value === lang.value) return
  await auth.setLanguage(value)
}

// ── Notifications ─────────────────────────────────────────────────────────
const unreadCount    = ref(0)
const notifOpen      = ref(false)
const notifications  = ref([])
const notifLoading    = ref(false)
let pollHandle = null

async function loadUnreadCount() {
  try {
    const { data } = await notificationsApi.unreadCount()
    unreadCount.value = data.count
  } catch {
    // silent — this just controls a badge
  }
}

async function toggleNotifications() {
  notifOpen.value = !notifOpen.value
  if (notifOpen.value) {
    notifLoading.value = true
    try {
      const { data } = await notificationsApi.list({ page_size: 10 })
      notifications.value = data.results ?? data
    } catch {
      notifications.value = []
    } finally {
      notifLoading.value = false
    }
  }
}

async function openNotification(notif) {
  notifOpen.value = false
  if (!notif.is_read) {
    try { await notificationsApi.markRead(notif.id) } catch { /* non-fatal */ }
    loadUnreadCount()
  }
  if (notif.link) router.push(notif.link)
}

onMounted(() => {
  loadUnreadCount()
  pollHandle = setInterval(loadUnreadCount, 30000)
})
onUnmounted(() => {
  if (pollHandle) clearInterval(pollHandle)
})

async function handleLogout() {
  await auth.logout()
  router.push({ name: 'login' })
}

async function handleExitImpersonation() {
  await auth.exitImpersonation()
  router.push({ name: 'print-centers' })
}
</script>

<template>
  <header class="h-16 bg-white shadow-[0_2px_6px_rgba(0,0,0,0.15)] relative z-10 flex items-center justify-end gap-5 px-6">

    <!-- Impersonation banner (shown when super admin is impersonating a PC) -->
    <div v-if="auth.impersonating"
      class="flex-1 flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-lg px-4 py-1.5 mr-4">
      <svg class="w-4 h-4 text-amber-600 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" stroke-linecap="round"/>
        <path d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" stroke-linecap="round"/>
      </svg>
      <span class="text-xs text-amber-800 font-medium">
        {{ t('topBar.viewingAs') }} <strong>{{ auth.impersonatedPc?.company_name }}</strong>
      </span>
      <button @click="handleExitImpersonation"
        class="ml-auto text-xs font-semibold text-amber-700 hover:text-amber-900 border border-amber-300 rounded px-2 py-0.5 hover:bg-amber-100 transition">
        {{ t('topBar.exit') }}
      </button>
    </div>

    <!-- Current page's title — moved here from its own h1 in the content
         area, so that area starts a row higher. -->
    <h1 v-else-if="pageTitle" class="flex-1 min-w-0 truncate text-2xl font-bold text-text-primary">{{ pageTitle }}</h1>

    <!-- Balance (real sub-user only — a Team Member never sees account balance).
         No "Add" button: there's no card top-up flow yet, so it had no function. -->
    <RouterLink v-if="auth.isSubUser && !auth.isTeamMember" :to="{ name: 'finance' }"
      class="shrink-0 flex items-center bg-accent-light text-accent-dark rounded-full px-3 py-1 hover:bg-accent-light/70 transition">
      <span class="text-lg font-bold">${{ balance.toFixed(2) }}</span>
    </RouterLink>

    <!-- Icon group — kept slightly tighter together than the gap separating
         it from the balance pill before it. -->
    <div class="shrink-0 flex items-center gap-3">

      <!-- Support (non-super-admin) — same destination for both PC and sub-user -->
      <RouterLink v-if="!auth.isSuperAdmin" :to="{ name: 'support' }"
        class="p-2 rounded-lg hover:bg-sidebar-bg" :aria-label="t('topBar.support')">
        <img :src="iconSupport" alt="" class="w-8 h-8 object-contain" />
      </RouterLink>

      <!-- Notifications (non-super-admin) -->
      <div v-if="!auth.isSuperAdmin" class="relative">
        <button @click="toggleNotifications"
          class="relative p-2 rounded-lg hover:bg-sidebar-bg" :aria-label="t('topBar.notifications')">
          <img :src="iconBell" alt="" class="w-6 h-6 object-contain" />
          <span v-if="unreadCount" class="absolute -top-0.5 -right-0.5 badge bg-red-500 text-white text-[10px] w-4 h-4 p-0 flex items-center justify-center">{{ unreadCount }}</span>
        </button>

        <div v-if="notifOpen" class="fixed inset-0 z-40" @click="notifOpen = false"></div>

        <div v-if="notifOpen" class="absolute right-0 top-full mt-1 w-80 card shadow-lg py-1 z-50 max-h-96 overflow-y-auto">
          <div class="px-3 py-2 border-b border-card-border text-xs font-semibold text-text-secondary">
            {{ t('topBar.notifications') }}
          </div>
          <div v-if="notifLoading" class="px-3 py-6 text-center text-xs text-text-secondary">{{ t('common.loading') }}</div>
          <div v-else-if="!notifications.length" class="px-3 py-6 text-center text-xs text-text-secondary">
            {{ t('topBar.noNotificationsYet') }}
          </div>
          <button v-for="n in notifications" :key="n.id" @click="openNotification(n)"
            class="w-full text-left px-3 py-2.5 border-b border-card-border last:border-0 hover:bg-sidebar-bg transition"
            :class="!n.is_read ? 'bg-accent-light/30' : ''">
            <div class="flex items-start gap-2">
              <span v-if="!n.is_read" class="w-1.5 h-1.5 rounded-full bg-accent mt-1.5 shrink-0"></span>
              <div class="min-w-0">
                <div class="text-xs font-semibold text-text-primary truncate">{{ n.title }}</div>
                <div v-if="n.body" class="text-xs text-text-secondary mt-0.5 line-clamp-2">{{ n.body }}</div>
                <div class="text-[10px] text-text-muted mt-1">{{ n.created_at?.slice(0, 16).replace('T', ' ') }}</div>
              </div>
            </div>
          </button>
        </div>
      </div>

      <!-- Language (always visible) — persists to the account, see auth.setLanguage -->
      <div class="relative">
        <button type="button" @click="langOpen = !langOpen"
          class="flex items-center gap-1.5 rounded-lg hover:bg-sidebar-bg px-2 py-1" :aria-label="t('topBar.language')">
          <img :src="currentFlag" alt="" class="w-6 h-6 rounded-full object-cover shrink-0" />
          <span class="text-base font-medium uppercase">{{ lang }}</span>
        </button>

        <div v-if="langOpen" class="fixed inset-0 z-40" @click="langOpen = false"></div>

        <div v-if="langOpen" class="absolute right-0 top-full mt-1 w-32 card shadow-lg py-1 z-50">
          <button v-for="l in LANGUAGES" :key="l.value" @click="selectLanguage(l.value)"
            class="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-sidebar-bg"
            :class="l.value === lang ? 'font-semibold text-accent' : ''">
            <img :src="l.flag" alt="" class="w-5 h-5 rounded-full object-cover shrink-0" />
            {{ l.label }}
          </button>
        </div>
      </div>

      <!-- Profile dropdown -->
      <div class="relative group">
        <button class="flex items-center gap-2 p-1 rounded-full hover:bg-sidebar-bg">
          <div class="w-9 h-9 rounded-full bg-accent text-white flex items-center justify-center text-base font-semibold">
            {{ (auth.user?.email || 'U').charAt(0).toUpperCase() }}
          </div>
        </button>
        <div class="hidden group-hover:block absolute right-0 top-full mt-1 w-52 card shadow-lg py-1 z-50">
          <div class="px-3 py-2 border-b border-card-border">
            <div class="text-xs font-semibold text-text-primary truncate">{{ auth.user?.email }}</div>
          </div>
          <RouterLink v-if="!auth.isSuperAdmin" :to="{ name: accountSettingsRoute }"
            class="block px-3 py-2 text-sm hover:bg-sidebar-bg cursor-pointer">{{ t('topBar.accountSettings') }}</RouterLink>
          <div class="border-t border-card-border mt-1 pt-1">
            <button @click="handleLogout" class="w-full text-left px-3 py-2 text-sm text-red-600 hover:bg-red-50">
              {{ t('topBar.signOut') }}
            </button>
          </div>
        </div>
      </div>

    </div>

  </header>
</template>
