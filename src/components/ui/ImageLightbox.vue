<script setup>
defineProps({
  url: { type: String, default: null },
})
defineEmits(['close'])
</script>

<template>
  <Teleport to="body">
    <div v-if="url" class="fixed inset-0 bg-black/80 flex items-center justify-center z-[60] p-6" @click="$emit('close')">
      <img :src="url" class="max-w-full max-h-full rounded-lg shadow-2xl" @click.stop />
      <button @click="$emit('close')"
        class="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-xl transition">✕</button>
    </div>
  </Teleport>
</template>
