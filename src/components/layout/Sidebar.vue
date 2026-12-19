<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { reshipApi, supportApi, productionApi } from '@/api/endpoints'
import iconDashboard from '@/assets/icons/nav-dashboard.png'
import iconCatalog from '@/assets/icons/nav-catalog.png'
import iconFinance from '@/assets/icons/nav-finance.png'
import iconOrders from '@/assets/icons/nav-orders.png'
import iconReship from '@/assets/icons/nav-reship.png'
import iconStats from '@/assets/icons/nav-stats.png'
import iconTeam from '@/assets/icons/nav-team.png'
import iconCustomers from '@/assets/icons/nav-customers.png'
import iconSettingsImg from '@/assets/icons/nav-settings.png'
import iconAnnouncements from '@/assets/icons/nav-announcements.png'
import iconProduction from '@/assets/icons/nav-production.png'
import iconActivityLog from '@/assets/icons/nav-activity-log.png'
import iconIntegrations from '@/assets/icons/nav-integrations.png'

const { t } = useI18n()
const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

// Finds an order no matter which status tab it's actually sitting in — like
// ShipStation's own global search box. The per-tab search box on the Orders
// page itself is unaffected (stays scoped to whatever tab it's typed into).
const globalSearchQ = ref('')
function submitGlobalSearch() {
  const q = globalSearchQ.value.trim()
  if (!q) return
  router.push({
    name: auth.isPrintCenter ? 'pc-orders' : 'orders',
    query: { tab: 'all', search: q },
  })
}
function clearGlobalSearch() {
  globalSearchQ.value = ''
  router.push({ name: auth.isPrintCenter ? 'pc-orders' : 'orders', query: {} })
}
// Whatever took the Orders page out of "all" search mode (clicking a tab,
// its own Clear Filters) — keep this box in sync so it doesn't keep showing
// a stale term for a search that's no longer active.
watch(() => route.query, (q) => {
  if (q.tab !== 'all') globalSearchQ.value = ''
})

const SETTINGS_ICON = 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z'

const pendingReshipCount = ref(0)
const pendingSupportCount = ref(0)
// Spinning gears next to "Production" while a batch is still actually being
// worked on (buying labels / building gang sheets) — a quick glance from
// anywhere in the panel, without having to open Production to check. Once
// that work finishes (READY), the gears stop even before the PC clicks
// Complete — see WORKING_STATUSES below. A batch stuck on a real problem
// (NEEDS_ATTENTION/FAILED) swaps that out for a pulsing warning sign
// instead, plus a repeating chime so it isn't easy to miss.
const hasActiveBatch    = ref(false)
const hasAttentionBatch = ref(false)
let attentionChimeInterval = null

// A short, soft two-note chime (no audio file needed) — deliberately not a
// harsh buzzer: a gentle rising fifth with a quick attack and smooth decay,
// the same shape as a typical "pleasant" UI notification sound.
function playAttentionChime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    // Browsers suspend a freshly created AudioContext until the page has
    // seen a user gesture (click/tap/key) — on a cold reload with none yet,
    // resume() still can't force sound past that policy; in normal use the
    // page has already had one by the time this fires from navigating here.
    if (ctx.state === 'suspended') ctx.resume()
    const notes = [587.33, 880.0] // D5 -> A5
    notes.forEach((freq, i) => {
      const start = ctx.currentTime + i * 0.16
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(0.18, start + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.5)
      osc.connect(gain).connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.55)
    })
    setTimeout(() => ctx.close(), 1200)
  } catch { /* Web Audio unavailable — silently skip the chime */ }
}

// "Active" means the machine is still actually doing the work — buying
// labels or building the gang sheet/slip files — not "not yet marked
// Completed" (that's a separate, manual, PC-driven step with no further
// processing behind it). Once a batch reaches READY, that work is done and
// the gears stop even though the PC hasn't clicked Complete yet.
const WORKING_STATUSES = ['pending', 'labeling', 'processing']
const PROBLEM_STATUSES = ['needs_attention', 'failed']

// Polled (not just checked once at load) so a batch that turns to a problem
// state while the panel is already open gets caught live — chime starts
// the moment it's first seen, repeats every 5s as a standing reminder, and
// stops on its own once a later poll finds it resolved.
let productionPollInterval = null
async function checkProductionBatches() {
  try {
    const { data } = await productionApi.batches()
    const nowAttention = data.some((b) => PROBLEM_STATUSES.includes(b.status))
    hasActiveBatch.value = data.some((b) => WORKING_STATUSES.includes(b.status))
    if (nowAttention && !hasAttentionBatch.value) {
      playAttentionChime()
      if (attentionChimeInterval) clearInterval(attentionChimeInterval)
      attentionChimeInterval = setInterval(playAttentionChime, 5000)
    } else if (!nowAttention && attentionChimeInterval) {
      clearInterval(attentionChimeInterval)
      attentionChimeInterval = null
    }
    hasAttentionBatch.value = nowAttention
  } catch { /* indicator just stays as it was */ }
}

onMounted(async () => {
  if (auth.isPrintCenter || auth.isSubUser) {
    try {
      const { data } = await reshipApi.list({ status: 'pending', page_size: 1 })
      pendingReshipCount.value = data.count ?? 0
    } catch { /* badge just stays 0 */ }
    try {
      const { data } = await supportApi.list({ status: 'open', page_size: 1 })
      pendingSupportCount.value = data.count ?? 0
    } catch { /* badge just stays 0 */ }
  }
  if (auth.isPrintCenter || auth.isPcTeamMember) {
    await checkProductionBatches()
    productionPollInterval = setInterval(checkProductionBatches, 10000)
  }
})

onUnmounted(() => {
  if (attentionChimeInterval) clearInterval(attentionChimeInterval)
  if (productionPollInterval) clearInterval(productionPollInterval)
})

const STATS_ICON = 'M3 3v18h18M7 15l4-4 3 3 5-6'

const subUserNav = computed(() => [
  { name: 'dashboard',  label: t('sidebar.dashboard'),     icon: 'M3 12l9-9 9 9M5 10v10h14V10', iconImg: iconDashboard },
  { name: 'orders',     label: t('sidebar.orders'),         icon: 'M9 5h6l1 2h3v12H5V7h3z', iconImg: iconOrders },
  { name: 'catalog',    label: t('sidebar.catalog'),        icon: 'M4 6h16M4 12h16M4 18h16', iconImg: iconCatalog },
  { name: 'finance',      label: t('sidebar.finance'),        icon: 'M3 7h18v10H3zM3 11h18', iconImg: iconFinance },
  {
    label: t('sidebar.support'),
    icon: 'M4 4v6h6M20 20v-6h-6M4.5 15a8 8 0 0014.3 3.4M19.5 9A8 8 0 005.2 5.6',
    iconImg: iconReship,
    children: [
      { name: 'reship-requests', label: t('sidebar.reshipRequests') },
      { name: 'support', label: t('sidebar.support') },
    ],
  },
  {
    label: t('sidebar.stats'),
    icon: STATS_ICON,
    iconImg: iconStats,
    children: [
      { name: 'product-stats', label: t('sidebar.productStats') },
      { name: 'shipping-stats', label: t('sidebar.shippingStats') },
    ],
  },
  {
    label: t('sidebar.settings'),
    icon: SETTINGS_ICON,
    iconImg: iconSettingsImg,
    children: [
      { name: 'account-settings', label: t('sidebar.accountSettings') },
      { name: 'my-templates', label: t('sidebar.matchingSettings') },
      { name: 'designs', label: t('sidebar.designSettings') },
      { name: 'shipping-settings', label: t('sidebar.shippingSettings') },
      // Canva integration: hidden for now, re-enable when ready (nav entry only — route/view untouched)
      // { name: 'canva-settings', label: t('sidebar.canvaSettings') },
      { name: 'custom-design-settings', label: t('sidebar.customDesignSettings') },
    ],
  },
  { name: 'team-members', label: t('sidebar.teamMembers'), icon: 'M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87M15 7a4 4 0 11-8 0 4 4 0 018 0zm6 4a3 3 0 11-6 0 3 3 0 016 0zM3 11a3 3 0 116 0 3 3 0 01-6 0z', iconImg: iconTeam },
  { name: 'education',    label: t('sidebar.education'),      icon: 'M12 14l9-5-9-5-9 5 9 5z' },
])

const superAdminNav = computed(() => [
  { name: 'dashboard',        label: t('sidebar.dashboard'),        icon: 'M3 12l9-9 9 9M5 10v10h14V10', iconImg: iconDashboard },
  { name: 'print-centers',    label: t('sidebar.printCenters'),    icon: 'M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87M15 7a4 4 0 11-8 0 4 4 0 018 0zm6 4a3 3 0 11-6 0 3 3 0 016 0zM3 11a3 3 0 116 0 3 3 0 01-6 0z', iconImg: iconTeam },
  { name: 'platform-catalog', label: t('sidebar.platformCatalog'), icon: 'M4 6h16M4 12h16M4 18h16', iconImg: iconCatalog },
])

const printCenterNav = computed(() => [
  { name: 'dashboard',        label: t('sidebar.dashboard'),    icon: 'M3 12l9-9 9 9M5 10v10h14V10', iconImg: iconDashboard },
  { name: 'pc-orders',        label: t('sidebar.orders'),       icon: 'M9 5h6l1 2h3v12H5V7h3z', iconImg: iconOrders },
  { name: 'production',       label: t('sidebar.production'),   icon: 'M9 3H5a2 2 0 00-2 2v4m6-6h10a2 2 0 012 2v4M9 3v18m0 0h10a2 2 0 002-2V9M9 21H5a2 2 0 01-2-2V9m0 0h18', iconImg: iconProduction },
  { name: 'pc-catalog',       label: t('sidebar.catalog'),      icon: 'M4 6h16M4 12h16M4 18h16', iconImg: iconCatalog },
  {
    label: t('sidebar.stats'),
    icon: STATS_ICON,
    iconImg: iconStats,
    children: [
      { name: 'pc-product-stats', label: t('sidebar.productStats') },
      { name: 'pc-shipping-stats', label: t('sidebar.shippingStats') },
    ],
  },
  { name: 'sub-users',        label: t('sidebar.customers'),    icon: 'M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87M15 7a4 4 0 11-8 0 4 4 0 018 0zm6 4a3 3 0 11-6 0 3 3 0 016 0zM3 11a3 3 0 116 0 3 3 0 01-6 0z', iconImg: iconCustomers },
  { name: 'pc-finance',       label: t('sidebar.finance'),      icon: 'M3 7h18v10H3zM3 11h18', iconImg: iconFinance },
  { name: 'pc-team-members',  label: t('sidebar.teamMembers'), icon: 'M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87M15 7a4 4 0 11-8 0 4 4 0 018 0zm6 4a3 3 0 11-6 0 3 3 0 016 0zM3 11a3 3 0 116 0 3 3 0 01-6 0z', iconImg: iconTeam },
  { name: 'integrations',     label: t('sidebar.integrations'), icon: 'M13 16V6a1 1 0 00-1-1H4a1 1 0 00-1 1v10M3 16l2 2m-2-2h14m0 0l2-2m-2 2v-4a1 1 0 00-1-1h-1', iconImg: iconIntegrations },
  {
    label: t('sidebar.settings'),
    icon: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z',
    iconImg: iconSettingsImg,
    children: [
      { name: 'pc-account-settings', label: t('sidebar.accountSettings') },
      { name: 'pc-shipping-settings', label: t('sidebar.shippingSettings') },
    ],
  },
  {
    label: t('sidebar.support'),
    icon: 'M4 4v6h6M20 20v-6h-6M4.5 15a8 8 0 0014.3 3.4M19.5 9A8 8 0 005.2 5.6',
    iconImg: iconReship,
    children: [
      { name: 'reship-requests', label: t('sidebar.reshipRequests') },
      { name: 'support', label: t('sidebar.support') },
    ],
  },
  { name: 'pc-announcements', label: t('sidebar.announcements'), icon: 'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z', iconImg: iconAnnouncements },
  { name: 'activity-log',     label: t('sidebar.activityLog'), icon: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z', iconImg: iconActivityLog },
])

const navItems = computed(() => {
  if (auth.isSuperAdmin)   return superAdminNav.value
  // A PC team member gets the same panel as the owner except managing the
  // PC's own team itself — Finance stays in nav (Balance History is open to
  // them; Invoices/Item Reports are blocked at the tab level and the route
  // guard, not hidden from nav entirely, since Balance History still lives
  // under that same link).
  if (auth.isPcTeamMember) return printCenterNav.value.filter((item) => item.name !== 'pc-team-members')
  if (auth.isPrintCenter)  return printCenterNav.value
  // A team member gets the same panel as the sub-user except managing the
  // team itself and account-level finance (balance/debt/invoices) — only
  // the real sub-user sees those.
  if (auth.isTeamMember)   return subUserNav.value.filter((item) => item.name !== 'team-members' && item.name !== 'finance')
  return subUserNav.value
})

// Open only a group whose child is the current page; stays as the user left
// it (manually expanded/collapsed) otherwise, same as Etsy's own settings menu.
const openGroups = ref({})
for (const item of navItems.value) {
  if (item.children) openGroups.value[item.label] = item.children.some((c) => c.name === route.name)
}

// Logo: PC users → own logo, sub-users → their PC's logo
const logoUrl = computed(() => {
  if (auth.isPrintCenter) return auth.user?.profile?.logo_url || null
  if (auth.isSubUser)     return auth.user?.profile?.print_center_logo_url || null
  return null
})

const brandInitial = computed(() => {
  if (auth.isPrintCenter) return (auth.user?.profile?.company_name || '?').charAt(0).toUpperCase()
  if (auth.isSubUser)     return (auth.user?.profile?.print_center_name || '?').charAt(0).toUpperCase()
  return '?'
})

// Per-child nav badges (pending reship requests / open support tickets) —
// also summed for the collapsed group's own header, so a count isn't missed
// just because "Support" hasn't been expanded yet.
function childBadgeCount(name) {
  if (name === 'reship-requests') return pendingReshipCount.value
  if (name === 'support') return pendingSupportCount.value
  return 0
}
function groupBadgeCount(item) {
  if (!item.children) return 0
  return item.children.reduce((sum, c) => sum + childBadgeCount(c.name), 0)
}
</script>

<template>
  <aside class="w-60 shrink-0 bg-sidebar-bg flex flex-col">

    <!-- Brand / Logo area — fixed to the same height as TopBar so the
         dividing line below it lines up with TopBar's own bottom edge. -->
    <div class="h-16 px-5 shadow-[0_2px_6px_rgba(0,0,0,0.15)] relative z-10 flex items-center">

      <!-- Print center or sub-user: show PC logo -->
      <template v-if="auth.isPrintCenter || auth.isSubUser">
        <div class="w-full flex items-center justify-center">
          <img v-if="logoUrl" :src="logoUrl" alt=""
            class="max-h-12 max-w-full object-contain" />
          <div v-else
            class="w-10 h-10 rounded-xl bg-accent/20 flex items-center justify-center text-accent font-bold text-lg">
            {{ brandInitial }}
          </div>
        </div>
      </template>

      <!-- Super admin: platform branding -->
      <template v-else-if="auth.isSuperAdmin">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-lg bg-accent flex items-center justify-center shrink-0">
            <svg class="w-5 h-5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <div>
            <div class="text-sm font-bold text-accent-dark">{{ t('sidebar.adminPanel') }}</div>
            <div class="text-[10px] text-text-muted mt-0.5">{{ t('sidebar.platformManagement') }}</div>
          </div>
        </div>
      </template>

      <!-- User name: only for SA (PC/sub-user logo already identifies the brand) -->
      <div v-if="auth.isSuperAdmin && auth.user" class="mt-2 text-xs text-text-muted truncate">
        {{ auth.user.full_name || auth.user.email }}
      </div>
    </div>

    <!-- Search: finds an order by number/customer across every status, not
         just whatever tab you're currently on (see submitGlobalSearch). -->
    <div v-if="auth.isPrintCenter || auth.isSubUser" class="p-4">
      <div class="relative">
        <input
          type="text"
          autocomplete="off"
          name="order-search"
          v-model="globalSearchQ"
          @keyup.enter="submitGlobalSearch"
          :placeholder="t('sidebar.searchOrdersPlaceholder')"
          class="w-full rounded-lg border border-sidebar-active/50 bg-white/60 pl-3 pr-16 py-2 text-sm placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
        <button v-if="globalSearchQ" @click="clearGlobalSearch"
          :title="t('sidebar.clear')"
          class="absolute right-9 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center text-text-muted hover:text-text-primary transition">
          <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <path d="M6 6l12 12M18 6L6 18" stroke-linecap="round" />
          </svg>
        </button>
        <button @click="submitGlobalSearch" :title="t('sidebar.search')"
          class="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-md text-text-secondary hover:bg-sidebar-active/40 hover:text-text-primary transition">
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </div>

    <!-- Nav -->
    <nav class="flex-1 px-3 space-y-1 overflow-y-auto">
      <template v-for="item in navItems" :key="item.name || item.label">
        <RouterLink
          v-if="!item.children"
          :to="{ name: item.name }"
          class="group flex items-center gap-3 px-3 py-2 rounded-lg text-base font-medium text-text-primary hover:bg-sidebar-hover transition"
          active-class="bg-sidebar-active text-accent-dark"
        >
          <img v-if="item.iconImg" :src="item.iconImg" alt="" class="w-5 h-5 shrink-0 object-contain" />
          <svg v-else class="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path :d="item.icon" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span class="flex-1">{{ item.label }}</span>
          <svg v-if="item.name === 'production' && hasAttentionBatch" :title="t('sidebar.batchNeedsAttention')"
            class="w-5 h-5 shrink-0 text-red-600 blink-hard" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" stroke-width="2">
            <path d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126Z"
              stroke-linecap="round" stroke-linejoin="round" />
            <path d="M12 15.75h.007v.008H12v-.008Z" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span v-else-if="item.name === 'production' && hasActiveBatch" :title="t('sidebar.batchStillOpen')"
            class="relative inline-block w-6 h-6 shrink-0 text-black">
            <svg class="absolute bottom-0 left-0 w-4 h-4" style="animation: spin 2.4s linear infinite"
              viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                stroke-linecap="round" stroke-linejoin="round" />
              <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <svg class="absolute top-0 right-0 w-3 h-3" style="animation: spin 1.2s linear infinite reverse"
              viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                stroke-linecap="round" stroke-linejoin="round" />
              <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
        </RouterLink>

        <!-- Collapsible group (e.g. Settings) — Etsy-style expandable sub-menu -->
        <div v-else>
          <button
            type="button"
            @click="openGroups[item.label] = !openGroups[item.label]"
            class="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-base font-medium text-text-primary hover:bg-sidebar-hover transition"
          >
            <img v-if="item.iconImg" :src="item.iconImg" alt="" class="w-5 h-5 shrink-0 object-contain" />
            <svg v-else class="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path :d="item.icon" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span class="flex-1 text-left">{{ item.label }}</span>
            <span v-if="!openGroups[item.label] && groupBadgeCount(item)"
              class="badge bg-red-500 text-white text-[10px] w-4 h-4 p-0 flex items-center justify-center rounded-full">
              {{ groupBadgeCount(item) }}
            </span>
            <svg
              class="w-3.5 h-3.5 shrink-0 transition-transform duration-150"
              :class="{ '-rotate-180': openGroups[item.label] }"
              viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
            >
              <path d="M6 9l6 6 6-6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <div v-show="openGroups[item.label]" class="mt-1 ml-4 pl-3 space-y-1 border-l border-sidebar-active/40">
            <RouterLink
              v-for="child in item.children"
              :key="child.name"
              :to="{ name: child.name }"
              class="flex items-center gap-2 px-3 py-1.5 rounded-lg text-base font-medium text-text-primary hover:bg-sidebar-hover transition"
              active-class="bg-sidebar-active text-accent-dark"
            >
              <span class="flex-1">{{ child.label }}</span>
              <span v-if="childBadgeCount(child.name)"
                class="badge bg-red-500 text-white text-[10px] w-4 h-4 p-0 flex items-center justify-center rounded-full">
                {{ childBadgeCount(child.name) }}
              </span>
            </RouterLink>
          </div>
        </div>
      </template>
    </nav>

    <!-- Sign out -->
    <div class="p-4 border-t border-sidebar-active/40">
      <button @click="auth.logout()"
        class="w-full text-left text-xs text-text-muted hover:text-red-500 transition flex items-center gap-2">
        <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
            stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        {{ t('sidebar.signOut') }}
      </button>
    </div>
  </aside>
</template>

<style scoped>
/* A real on/off blink (Tailwind's animate-pulse only fades to 50% opacity,
   too subtle to read as "blinking" at this icon size) for the needs-
   attention warning sign. */
@keyframes hard-blink {
  0%, 49% { opacity: 1; }
  50%, 100% { opacity: 0; }
}
.blink-hard {
  animation: hard-blink 1s step-start infinite;
}
</style>
