import { ref } from 'vue'
import { i18n } from '@/i18n'

const isOpen = ref(false)
const options = ref({ title: '', message: '', confirmText: '', cancelText: '', danger: false })
let resolver = null

export function useConfirmState() {
  return { isOpen, options }
}

/**
 * Promise-based replacement for window.confirm() — styled like the app's own
 * modals instead of the browser's native dialog. Usage:
 *   if (!(await confirmDialog({ title: '...', message: '...', danger: true }))) return
 * A plain string is treated as { message: string }.
 *
 * This is a plain singleton module, not a component, so it has no component
 * instance to call useI18n() from — its own defaults resolve through the
 * global i18n composer (i18n.global.t) instead, evaluated at call time (not
 * module load) so they always reflect whichever locale is active right now.
 */
export function confirmDialog(opts) {
  if (typeof opts === 'string') opts = { message: opts }
  const t = i18n.global.t
  options.value = {
    title: opts.title || t('common.pleaseConfirm'),
    message: opts.message || '',
    confirmText: opts.confirmText || (opts.danger ? t('common.delete') : t('common.confirm')),
    cancelText: opts.cancelText || t('common.cancel'),
    danger: opts.danger ?? false,
  }
  isOpen.value = true
  return new Promise((resolve) => {
    resolver = resolve
  })
}

export function _resolveConfirm(result) {
  isOpen.value = false
  if (resolver) {
    resolver(result)
    resolver = null
  }
}
