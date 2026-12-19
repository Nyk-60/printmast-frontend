import { createI18n } from 'vue-i18n'
import en from './locales/en'
import tr from './locales/tr'

// No user is loaded yet at app bootstrap (fetchMe() runs after this module
// is created) — fall back to whatever locale was last confirmed from the
// backend, to avoid a flash of the wrong language before fetchMe() resolves.
// authStore syncs this to the account's real language once it loads, and on
// every login/impersonate/logout.
const initialLocale = localStorage.getItem('pm_locale') || 'en'

export const i18n = createI18n({
  legacy: false,
  locale: initialLocale,
  fallbackLocale: 'en',
  messages: { en, tr },
})

export function setActiveLocale(lang) {
  if (lang !== 'en' && lang !== 'tr') return
  i18n.global.locale.value = lang
  localStorage.setItem('pm_locale', lang)
}
