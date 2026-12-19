import { onMounted, onUnmounted } from 'vue'

/**
 * Lets the user paste a screenshot straight from the clipboard (Ctrl+V) into
 * an open modal and have it treated as an attached file — the same thing a
 * native <input type="file"> change event gives, so callers hand it to
 * whatever addFiles()/handleFiles() logic they already use for the file
 * picker or a drag-and-drop zone.
 *
 * `isActive` is a ref/computed, not a plain boolean — these modals stay
 * mounted the whole time their host view is open (visibility toggled by a
 * prop), so the window-level listener itself is attached once for the
 * component's lifetime and just no-ops while `isActive.value` is false,
 * rather than a paste on some other open modal misfiring into this one.
 */
export function usePasteImages(isActive, onFiles) {
  function handlePaste(e) {
    if (!isActive.value) return
    const items = e.clipboardData?.items
    if (!items) return
    const files = []
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) files.push(file)
      }
    }
    if (files.length) onFiles(files)
  }

  onMounted(() => window.addEventListener('paste', handlePaste))
  onUnmounted(() => window.removeEventListener('paste', handlePaste))
}
