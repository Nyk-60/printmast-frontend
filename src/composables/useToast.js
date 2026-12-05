import { ref } from 'vue'

const toasts = ref([])
let nextId = 1

export function useToastState() {
  return { toasts }
}

/**
 * Small auto-dismissing popup for a transient confirmation (e.g. "Default
 * updated.") — unlike an inline banner, it never shifts the page's layout
 * or scroll position. Usage: showToast('Saved.') or showToast('Failed.', { type: 'error' }).
 */
export function showToast(message, opts = {}) {
  const id = nextId++
  const duration = opts.duration ?? 2500
  toasts.value.push({ id, message, type: opts.type || 'success' })
  setTimeout(() => dismissToast(id), duration)
  return id
}

export function dismissToast(id) {
  toasts.value = toasts.value.filter(t => t.id !== id)
}
