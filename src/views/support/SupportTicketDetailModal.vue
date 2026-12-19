<script setup>
import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { supportApi } from '@/api/endpoints'
import { showToast } from '@/composables/useToast'
import { usePasteImages } from '@/composables/usePasteImages'
import { confirmDialog } from '@/composables/useConfirm'
import { useAuthStore } from '@/stores/auth'
import ImageLightbox from '@/components/ui/ImageLightbox.vue'

const props = defineProps({
  ticket: { type: Object, default: null },
})
const emit = defineEmits(['close', 'updated', 'deleted'])

const { t } = useI18n()
const auth = useAuthStore()

const replyBody  = ref('')
const replyFiles = ref([])
const sending    = ref(false)
const acting     = ref(false)
const error      = ref('')
const dragOver    = ref(false)
const lightboxUrl = ref(null)

watch(() => props.ticket?.id, () => {
  replyBody.value  = ''
  replyFiles.value = []
  error.value      = ''
})

function addReplyFiles(fileList) {
  replyFiles.value = [...replyFiles.value, ...Array.from(fileList || [])]
}

function handleFiles(e) {
  addReplyFiles(e.target.files)
  e.target.value = ''
}

function removeReplyFile(idx) {
  replyFiles.value.splice(idx, 1)
}

function filePreview(file) {
  return file.type.startsWith('image/') ? URL.createObjectURL(file) : null
}

// Paste a screenshot (Ctrl+V) anywhere in this modal and it's attached to
// the reply, same as picking it from the file dialog.
usePasteImages(computed(() => !!props.ticket), addReplyFiles)

function statusBadgeClass(status) {
  return status === 'resolved' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
}

async function sendReply() {
  if (!replyBody.value.trim() && !replyFiles.value.length) return
  sending.value = true
  error.value = ''
  try {
    const fd = new FormData()
    fd.append('body', replyBody.value.trim())
    replyFiles.value.forEach((f) => fd.append('files', f))
    const { data } = await supportApi.reply(props.ticket.id, fd)
    replyBody.value  = ''
    replyFiles.value = []
    emit('updated', data)
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('support.detail.replyFailed')
  } finally {
    sending.value = false
  }
}

async function toggleStatus() {
  acting.value = true
  error.value = ''
  try {
    const { data } = props.ticket.status === 'resolved'
      ? await supportApi.reopen(props.ticket.id)
      : await supportApi.resolve(props.ticket.id)
    showToast(data.status === 'resolved' ? t('support.status.resolved') : t('support.status.open'))
    emit('updated', data)
  } catch {
    error.value = t('support.detail.resolveFailed')
  } finally {
    acting.value = false
  }
}

const deleting = ref(false)

async function deleteTicket() {
  if (!(await confirmDialog({
    title: t('support.detail.deleteConfirmTitle'),
    message: t('support.detail.deleteConfirmMessage'),
    confirmText: t('support.detail.deleteButton'),
    danger: true,
  }))) return
  deleting.value = true
  error.value = ''
  try {
    await supportApi.remove(props.ticket.id)
    showToast(t('support.detail.deleted'))
    emit('deleted')
  } catch (e) {
    error.value = e?.response?.data?.detail ?? t('support.detail.deleteFailed')
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="ticket" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">

        <div class="px-6 py-4 border-b border-card-border flex items-start justify-between shrink-0">
          <div class="min-w-0">
            <h3 class="font-semibold text-lg truncate">{{ ticket.subject }}</h3>
            <div class="text-xs text-text-secondary mt-0.5">
              <span v-if="ticket.sub_user_name">{{ ticket.sub_user_name }}</span>
              <span v-if="ticket.order_number"> · {{ t('support.detail.orderLabel', { orderNumber: ticket.order_number }) }}</span>
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0 ml-2">
            <span class="badge text-xs" :class="statusBadgeClass(ticket.status)">{{ t(`support.status.${ticket.status}`) }}</span>
            <button @click="$emit('close')" :aria-label="t('common.close')"
              class="w-7 h-7 rounded-full flex items-center justify-center text-text-muted hover:bg-sidebar-bg hover:text-text-primary transition">✕</button>
          </div>
        </div>

        <div v-if="error" class="mx-6 mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{{ error }}</div>

        <!-- Thread -->
        <div class="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          <div v-for="m in ticket.messages" :key="m.id"
            class="max-w-[85%] rounded-xl px-3 py-2 text-sm"
            :class="m.author_is_print_center ? 'bg-accent-light ml-auto' : 'bg-sidebar-bg'">
            <div class="text-[11px] font-semibold text-text-secondary mb-0.5">{{ m.author_name }}</div>
            <div v-if="m.body" class="whitespace-pre-wrap">{{ m.body }}</div>
            <div v-if="m.files?.length" class="mt-1.5 flex flex-wrap gap-1.5">
              <template v-for="f in m.files" :key="f.id">
                <img v-if="/\.(png|jpe?g)$/i.test(f.url)" :src="f.url" @click="lightboxUrl = f.url"
                  class="w-16 h-16 rounded-lg object-cover border border-card-border hover:opacity-80 transition cursor-pointer" />
                <a v-else :href="f.url" target="_blank"
                  class="w-16 h-16 rounded-lg border border-card-border flex items-center justify-center text-[10px] text-text-secondary hover:bg-white transition">
                  {{ t('support.detail.pdfLabel') }}
                </a>
              </template>
            </div>
            <div class="text-[10px] text-text-muted mt-1">{{ m.created_at?.slice(0, 16).replace('T', ' ') }}</div>
          </div>
        </div>

        <!-- Reply box -->
        <div class="px-6 py-4 border-t border-card-border space-y-2 shrink-0"
          @dragover.prevent="dragOver = true" @dragleave.prevent="dragOver = false"
          @drop.prevent="dragOver = false; addReplyFiles($event.dataTransfer.files)"
          :class="dragOver ? 'bg-accent-light/20' : ''">
          <textarea v-model="replyBody" rows="2" :placeholder="t('support.detail.replyPlaceholder')"
            class="w-full rounded-lg border border-card-border px-3 py-2 text-sm resize-none"></textarea>
          <div v-if="replyFiles.length" class="flex flex-wrap gap-2">
            <div v-for="(f, idx) in replyFiles" :key="idx" class="relative">
              <img v-if="filePreview(f)" :src="filePreview(f)" @click="lightboxUrl = filePreview(f)"
                class="w-12 h-12 rounded object-cover border border-card-border cursor-pointer hover:opacity-80 transition" />
              <div v-else class="w-12 h-12 rounded border border-card-border flex items-center justify-center text-[9px] text-text-secondary px-1 text-center">
                {{ f.name }}
              </div>
              <button @click="removeReplyFile(idx)"
                class="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-red-500 text-white text-xs flex items-center justify-center">✕</button>
            </div>
          </div>
          <div class="flex items-center justify-between gap-2">
            <button @click="$refs.replyFileInput.click()" :title="t('support.create.dropzoneText')"
              class="shrink-0 w-11 h-11 rounded-lg border-2 border-dashed border-card-border flex items-center justify-center text-text-secondary hover:border-accent hover:bg-accent-light/20 hover:text-accent transition">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21.44 11.05l-9.19 9.19a5.5 5.5 0 01-7.78-7.78l9.19-9.19a3.5 3.5 0 014.95 4.95l-9.2 9.19a1.5 1.5 0 01-2.12-2.12l8.49-8.48"
                  stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </button>
            <input ref="replyFileInput" type="file" multiple accept="image/png,image/jpeg,.pdf" class="hidden" @change="handleFiles" />
            <div class="flex-1"></div>
            <div class="flex gap-2 shrink-0">
              <button v-if="auth.isPrintCenter && ticket.status === 'resolved'" @click="deleteTicket" :disabled="deleting"
                class="btn-secondary text-xs py-1.5 px-3 text-red-600 hover:bg-red-50 disabled:opacity-50">
                {{ t('support.detail.deleteButton') }}
              </button>
              <button @click="toggleStatus" :disabled="acting" class="btn-secondary text-xs py-1.5 px-3 disabled:opacity-50">
                {{ ticket.status === 'resolved' ? t('support.detail.reopenButton') : t('support.detail.resolveButton') }}
              </button>
              <button @click="sendReply" :disabled="sending || (!replyBody.trim() && !replyFiles.length)"
                class="btn-primary text-xs py-1.5 px-3 disabled:opacity-50">
                {{ sending ? t('support.detail.sending') : t('support.detail.sendButton') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <ImageLightbox :url="lightboxUrl" @close="lightboxUrl = null" />
</template>
