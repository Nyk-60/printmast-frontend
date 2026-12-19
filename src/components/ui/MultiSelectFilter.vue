<script setup>
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

// Toolbar filter button that opens a checkbox-list popover — multiple values
// can be picked at once, with Select All/Clear for quick bulk changes. Each
// checkbox applies immediately (no separate Apply step), matching how these
// toolbar filters already behaved as single-select <select> elements.
const props = defineProps({
  options:   { type: Array,  default: () => [] }, // [{ value, label }]
  modelValue:{ type: Array,  default: () => [] },  // selected values (same type as option.value)
  allLabel:  { type: String, default: '' },      // shown when nothing is selected — falls back to a translated default below if the caller doesn't pass one
  searchable:{ type: Boolean, default: true },
})
const emit = defineEmits(['update:modelValue'])

// defineProps() is hoisted out of setup() by the compiler, so its own
// `default` can't call t() — resolve the real fallback here instead, where
// useI18n()'s t is actually in scope.
const effectiveAllLabel = computed(() => props.allLabel || t('multiSelectFilter.all'))

const open = ref(false)
const search = ref('')
const menuStyle = ref({})

const filteredOptions = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return props.options
  return props.options.filter(o => o.label.toLowerCase().includes(q))
})

const buttonLabel = computed(() => {
  const n = props.modelValue.length
  if (n === 0) return effectiveAllLabel.value
  if (n === 1) {
    const match = props.options.find(o => o.value === props.modelValue[0])
    return match ? match.label : effectiveAllLabel.value
  }
  return t('multiSelectFilter.nSelected', { n })
})

function dropdownTop(rect, estimatedHeight) {
  return window.innerHeight - rect.bottom >= estimatedHeight + 8
    ? `${rect.bottom + 4}px`
    : `${Math.max(4, rect.top - estimatedHeight - 4)}px`
}

function toggleMenu(event) {
  if (open.value) { open.value = false; return }
  const rect = event.currentTarget.getBoundingClientRect()
  menuStyle.value = {
    top:  dropdownTop(rect, 320),
    left: `${rect.left}px`,
    width: `${Math.max(rect.width, 220)}px`,
  }
  search.value = ''
  open.value = true
}

function isChecked(value) {
  return props.modelValue.includes(value)
}

function toggleValue(value) {
  const next = isChecked(value)
    ? props.modelValue.filter(v => v !== value)
    : [...props.modelValue, value]
  emit('update:modelValue', next)
}

function selectAll() {
  emit('update:modelValue', filteredOptions.value.map(o => o.value))
}

function clearAll() {
  emit('update:modelValue', [])
}
</script>

<template>
  <span class="relative inline-block">
    <button type="button" @click="toggleMenu"
      class="rounded-lg border px-3 py-2 text-sm font-medium flex items-center gap-1.5 whitespace-nowrap"
      :class="modelValue.length ? 'border-accent bg-accent/5 text-accent font-semibold' : 'border-card-border bg-white text-text-primary'">
      {{ buttonLabel }} <span class="text-text-muted text-xs">▾</span>
    </button>

    <div v-if="open" class="fixed inset-0 z-40" @click="open = false"></div>

    <div v-if="open"
      class="fixed z-50 bg-white rounded-xl shadow-2xl border border-card-border p-2"
      :style="menuStyle">
      <input v-if="searchable" v-model="search" type="text" :placeholder="t('multiSelectFilter.searchPlaceholder')"
        class="w-full rounded border border-card-border px-2 py-1 text-xs mb-2" />
      <div class="flex gap-3 mb-1.5 text-[11px] px-0.5">
        <button type="button" @click="selectAll" class="text-accent hover:underline font-semibold">{{ t('multiSelectFilter.selectAll') }}</button>
        <button type="button" @click="clearAll" class="text-text-secondary hover:underline font-semibold">{{ t('multiSelectFilter.clear') }}</button>
      </div>
      <div class="max-h-60 overflow-y-auto space-y-0.5">
        <label v-for="o in filteredOptions" :key="o.value"
          class="flex items-center gap-2 text-sm py-1 px-1 rounded hover:bg-sidebar-bg cursor-pointer">
          <input type="checkbox" class="accent-accent shrink-0" :checked="isChecked(o.value)" @change="toggleValue(o.value)" />
          <span class="truncate">{{ o.label }}</span>
        </label>
        <div v-if="!filteredOptions.length" class="text-xs text-text-muted py-3 text-center">{{ t('multiSelectFilter.noOptions') }}</div>
      </div>
    </div>
  </span>
</template>
