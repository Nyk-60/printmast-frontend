<script setup>
// Digit-rolling "odometer" number. Two looks:
// - boxed (default): each digit in its own dark, bordered mechanical window
//   — used for small inline counters sitting next to plain text ("671 orders").
// - plain (:boxed="false"): no chrome at all, digits just roll in place and
//   inherit the surrounding element's font-size/weight/color — used for big
//   standalone stat numbers (text-3xl etc.) where a dark box would clash.
//
// Either way: only digit characters roll; anything else in `value` (a
// separator the caller passes in) renders as plain text. On mount it reveals
// from an all-zeros state so the very first render also rolls into place;
// after that, every time `value` changes the digits animate from their old
// position to the new one automatically (css transition on `transform`, no
// extra JS needed per update).
import { ref, computed, onMounted } from 'vue'

const props = defineProps({
  value: { type: [String, Number], required: true },
  boxed: { type: Boolean, default: true },
})

// Fixed pixel sizing for the boxed look (not "em") so the wheel's own height
// and the reel's per-digit translate distance always agree, regardless of
// the surrounding text's font-size.
const CELL_W = 18
const CELL_H = 23

const revealed = ref(false)
onMounted(() => {
  requestAnimationFrame(() => { revealed.value = true })
})

const displayValue = computed(() => {
  const str = String(props.value)
  return revealed.value ? str : str.replace(/[0-9]/g, '0')
})
const chars = computed(() => displayValue.value.split(''))

function isDigit(ch) {
  return /[0-9]/.test(ch)
}
</script>

<template>
  <span v-if="boxed" class="inline-flex items-stretch rounded border border-emerald-900 overflow-hidden align-middle shadow-[inset_0_1px_3px_rgba(0,0,0,0.5)]">
    <span v-for="(ch, i) in chars" :key="i"
      class="relative overflow-hidden bg-gradient-to-b from-emerald-600 to-emerald-800"
      :class="i > 0 ? 'border-l border-emerald-900' : ''"
      :style="{ width: CELL_W + 'px', height: CELL_H + 'px' }">
      <span v-if="isDigit(ch)"
        class="flex flex-col transition-transform duration-500 ease-out"
        :style="{ transform: `translateY(-${Number(ch) * CELL_H}px)` }">
        <span v-for="d in 10" :key="d"
          class="flex items-center justify-center text-sm font-mono font-bold text-white tabular-nums"
          :style="{ width: CELL_W + 'px', height: CELL_H + 'px' }">
          {{ d - 1 }}
        </span>
      </span>
      <span v-else class="flex items-center justify-center text-sm font-mono font-bold text-white"
        :style="{ width: CELL_W + 'px', height: CELL_H + 'px' }">
        {{ ch }}
      </span>
    </span>
  </span>

  <span v-else class="inline-flex tabular-nums">
    <span v-for="(ch, i) in chars" :key="i" class="relative inline-block h-[1em] overflow-hidden align-bottom">
      <span v-if="isDigit(ch)" class="flex flex-col transition-transform duration-1000 ease-out"
        :style="{ transform: `translateY(-${ch}em)` }">
        <span v-for="d in 10" :key="d" class="h-[1em] leading-[1em] block">{{ d - 1 }}</span>
      </span>
      <span v-else class="inline-block">{{ ch === ' ' ? ' ' : ch }}</span>
    </span>
  </span>
</template>
