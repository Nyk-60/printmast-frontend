import { ref, computed } from 'vue'

export const DATE_PRESETS = [
  { value: 'yesterday',  label: 'Yesterday' },
  { value: 'last7',      label: 'Last 7 Days' },
  { value: 'last30',     label: 'Last 30 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'this_year',  label: 'This Year' },
  { value: 'last_year',  label: 'Last Year' },
  { value: 'all',        label: 'All Time' },
  { value: 'custom',     label: 'Custom' },
]

function fmt(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Shared preset date-range picker (Yesterday / Last 7 Days / … / Custom) for
// any page filtering by order date — currently just Product Stats, but the
// same picker/logic applies wherever else a date-range filter shows up.
export function useDateRangeFilter(defaultPreset = 'all') {
  const preset = ref(defaultPreset)
  const customFrom = ref('')
  const customTo = ref('')

  const range = computed(() => {
    const today = new Date()
    const y = today.getFullYear(), m = today.getMonth(), d = today.getDate()

    switch (preset.value) {
      case 'yesterday': {
        const t = new Date(y, m, d - 1)
        return { from: fmt(t), to: fmt(t) }
      }
      case 'last7':
        return { from: fmt(new Date(y, m, d - 6)), to: fmt(today) }
      case 'last30':
        return { from: fmt(new Date(y, m, d - 29)), to: fmt(today) }
      case 'this_month':
        return { from: fmt(new Date(y, m, 1)), to: fmt(today) }
      case 'last_month':
        return { from: fmt(new Date(y, m - 1, 1)), to: fmt(new Date(y, m, 0)) }
      case 'this_year':
        return { from: fmt(new Date(y, 0, 1)), to: fmt(today) }
      case 'last_year':
        return { from: fmt(new Date(y - 1, 0, 1)), to: fmt(new Date(y - 1, 11, 31)) }
      case 'custom':
        return { from: customFrom.value, to: customTo.value }
      case 'all':
      default:
        return { from: '', to: '' }
    }
  })

  return { preset, customFrom, customTo, range }
}
