<script setup>
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { supportApi } from '@/api/endpoints'
import { usePasteImages } from '@/composables/usePasteImages'
import ImageLightbox from '@/components/ui/ImageLightbox.vue'

const props = defineProps({
  open: { type: Boolean, default: false },
})
const emit = defineEmits(['close', 'created'])

const { t } = useI18n()

const subject = ref('')
const body    = ref('')
const files   = ref([])
const saving  = ref(false)
const error   = ref('')
const dragOver   = ref(false)
const lightboxUrl = ref(null)

function reset() {
  subject.value = ''
  body.value    = ''
  files.value   = []
  error.value   = ''
}

function addFiles(fileList) {
  files.value = [...files.value, ...Array.from(fileList || [])]
}

function handleFiles(e) {
  addFiles(e.target.files)
  e.target.value = ''
}

function removeFile(idx) {
  files.value.splice(idx, 1)
}

function filePreview(file) {
  return file.type.startsWith('image/') ? URL.createObjectURL(file) : null
}

// Paste a screenshot (Ctrl+V) anywhere in this modal and it's attached,
// same as picking it from the file dialog.
usePasteImages(computed(() => props.open), addFiles)

function close() {
  reset()
  emit('close')
}

async function submit() {
  if (!subject.value.trim() || !body.value.trim()) return
  saving.value = true
  error.value  = ''
  try {
    const fd = new FormData()
    fd.append('subject', subject.value.trim())
    fd.append('body', body.value.trim())
    files.value.forEach((f) => fd.append('files', f))
    const { data } = await supportApi.create(fd)
    emit('created', data)
    close()
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('support.create.createFailed')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4 relative">
        <button @click="close" :aria-label="t('common.close')"
          class="absolute top-4 right-4 w-7 h-7 rounded-full flex items-center justify-center text-text-muted hover:bg-sidebar-bg hover:text-text-primary transition">✕</button>
        <h3 class="font-semibold text-lg pr-8">{{ t('support.create.title') }}</h3>

        <div v-if="error" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ error }}</div>

        <div class="space-y-3">
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('support.create.subjectLabel') }}</label>
            <input v-model="subject" type="text" :placeholder="t('support.create.subjectPlaceholder')"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('support.create.messageLabel') }}</label>
            <textarea v-model="body" rows="5" :placeholder="t('support.create.messagePlaceholder')"
              class="w-full rounded-lg border border-card-border px-3 py-2 text-sm resize-none"></textarea>
          </div>
          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('support.create.attachmentsLabel') }}</label>
            <div @dragover.prevent="dragOver = true" @dragleave.prevent="dragOver = false"
              @drop.prevent="dragOver = false; addFiles($event.dataTransfer.files)"
              class="border-2 border-dashed rounded-lg p-4 text-center text-xs text-text-secondary cursor-pointer transition"
              :class="dragOver ? 'border-accent bg-accent-light/20' : 'border-card-border hover:border-accent/50'"
              @click="$refs.fileInput.click()">
              {{ t('support.create.dropzoneText') }}
              <input ref="fileInput" type="file" multiple accept="image/png,image/jpeg,.pdf" class="hidden" @change="handleFiles" />
            </div>
            <div v-if="files.length" class="flex flex-wrap gap-2 mt-2">
              <div v-for="(f, idx) in files" :key="idx" class="relative">
                <img v-if="filePreview(f)" :src="filePreview(f)" @click="lightboxUrl = filePreview(f)"
                  class="w-14 h-14 rounded object-cover border border-card-border cursor-pointer hover:opacity-80 transition" />
                <div v-else class="w-14 h-14 rounded border border-card-border flex items-center justify-center text-[10px] text-text-secondary px-1 text-center">
                  {{ f.name }}
                </div>
                <button @click="removeFile(idx)"
                  class="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-red-500 text-white text-xs flex items-center justify-center">✕</button>
              </div>
            </div>
          </div>
        </div>

        <div class="flex gap-3 pt-1">
          <button @click="close" class="btn-secondary flex-1 text-sm">{{ t('common.cancel') }}</button>
          <button @click="submit" :disabled="saving || !subject.trim() || !body.trim()"
            class="btn-primary flex-1 text-sm disabled:opacity-50">
            {{ saving ? t('support.create.submitting') : t('support.create.submitButton') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <ImageLightbox :url="lightboxUrl" @close="lightboxUrl = null" />
</template>
