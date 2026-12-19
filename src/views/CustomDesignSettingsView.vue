<script setup>
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { coreApi, customDesignApi } from '@/api/endpoints'
import { showToast } from '@/composables/useToast'
import { confirmDialog } from '@/composables/useConfirm'

const { t } = useI18n()

// A non-DRF error response (a request too large for Django's upload-size
// limit, a proxy error page, ...) comes back as a plain string/HTML body,
// not a {field: [...]} object — Object.values() on a string iterates its
// characters, so a naive fallback chain silently "succeeds" with a single
// blank-looking character instead of falling through to a real message.
function extractApiError(e) {
  const data = e?.response?.data
  if (!data || typeof data !== 'object') return null
  return data.detail ?? Object.values(data)[0]?.[0] ?? null
}

const loading        = ref(true)
const templates      = ref([])
const templateSearch = ref('')

const filteredTemplates = computed(() => {
  const q = templateSearch.value.trim().toLowerCase()
  if (!q) return templates.value
  return templates.value.filter(m =>
    m.skus.some(sku => sku.toLowerCase().includes(q)) || m.label.toLowerCase().includes(q)
  )
})

async function loadTemplates() {
  try {
    const { data } = await customDesignApi.templates()
    templates.value = data
  } catch {
    showToast(t('customDesignSettings.failedToLoadTemplates'), { type: 'error' })
  }
}

// ── Ink colors (shared across every SKU/template — see apps.core.models.InkColor) ──

const inkColors    = ref([])
const inkName      = ref('')
const inkHex       = ref('#000000')
const inkSaving    = ref(false)
const inkError     = ref('')

async function loadInkColors() {
  try {
    const { data } = await coreApi.inkColors()
    inkColors.value = data
  } catch {
    showToast(t('customDesignSettings.failedToLoadInkColors'), { type: 'error' })
  }
}

async function addInkColor() {
  if (!inkName.value.trim()) return
  inkSaving.value = true
  inkError.value = ''
  try {
    const { data } = await coreApi.createInkColor({ name: inkName.value.trim(), hex_code: inkHex.value })
    inkColors.value.push(data)
    inkName.value = ''
    inkHex.value = '#000000'
  } catch (e) {
    inkError.value = e?.response?.data?.name?.[0] ?? e?.response?.data?.hex_code?.[0] ?? t('customDesignSettings.failedToSaveInkColor')
  } finally {
    inkSaving.value = false
  }
}

async function deleteInkColor(color) {
  if (!(await confirmDialog({ title: t('customDesignSettings.deleteInkColorConfirmTitle'), message: color.name, danger: true }))) return
  try {
    await coreApi.deleteInkColor(color.id)
    inkColors.value = inkColors.value.filter(c => c.id !== color.id)
  } catch {
    showToast(t('customDesignSettings.failedToDeleteInkColor'), { type: 'error' })
  }
}

// ── Add/edit form ───────────────────────────────────────────────────────────

const RATIO_PRESETS = [1 / 2, 1 / 3, 1 / 4]

const formOpen      = ref(false)
const formTarget     = ref(null)
const form           = ref({})
const fontFile       = ref(null)
const objectFile     = ref(null)
const headerFile     = ref(null)
const showAdvanced   = ref(false)
const formSaving     = ref(false)
const formError      = ref('')
const historicalBusy = ref(false)

const STYLES = ['sleeve_names', 'title_names', 'title_est']

function defaultForm() {
  return {
    skus: [''], label: '', style: 'sleeve_names',
    object_width_ratio: 1 / 3, recolor_object: true, example_text: '',
    header_width_ratio: 0.6, recolor_header: false,
    canvas_width: 1600, max_font_size: 260, target_width_ratio: 0.8, line_spacing_ratio: 0.25, curve_ratio: 0,
    name_separator: ', ', est_text_template: 'Est. {year}',
  }
}

const isSleeveNames = computed(() => form.value.style === 'sleeve_names')
const isTitleNames  = computed(() => form.value.style === 'title_names')
const isTitleEst    = computed(() => form.value.style === 'title_est')
const hasHeader     = computed(() => form.value.style !== 'sleeve_names')

function openCreateForm() {
  formTarget.value = null
  form.value = defaultForm()
  fontFile.value = null
  objectFile.value = null
  headerFile.value = null
  showAdvanced.value = false
  formError.value = ''
  formOpen.value = true
}

function openEditForm(template) {
  formTarget.value = template
  form.value = {
    skus: template.skus.length ? [...template.skus] : [''], label: template.label, style: template.style,
    object_width_ratio: template.object_width_ratio, recolor_object: template.recolor_object, example_text: template.example_text,
    header_width_ratio: template.header_width_ratio, recolor_header: template.recolor_header,
    canvas_width: template.canvas_width, max_font_size: template.max_font_size,
    target_width_ratio: template.target_width_ratio, line_spacing_ratio: template.line_spacing_ratio,
    curve_ratio: template.curve_ratio,
    name_separator: template.name_separator, est_text_template: template.est_text_template,
  }
  fontFile.value = null
  objectFile.value = null
  headerFile.value = null
  showAdvanced.value = false
  formError.value = ''
  formOpen.value = true
}

function onFontChange(e) {
  fontFile.value = e.target.files?.[0] || null
}

function onObjectChange(e) {
  objectFile.value = e.target.files?.[0] || null
}

function onHeaderChange(e) {
  headerFile.value = e.target.files?.[0] || null
}

function addSkuField() {
  form.value.skus.push('')
}

function removeSkuField(i) {
  form.value.skus.splice(i, 1)
  if (!form.value.skus.length) form.value.skus.push('')
}

function buildFormData() {
  const fd = new FormData()
  for (const [key, value] of Object.entries(form.value)) {
    if (key === 'skus') {
      value.map(s => s.trim()).filter(Boolean).forEach(s => fd.append('skus', s))
      continue
    }
    fd.append(key, value)
  }
  if (fontFile.value) fd.append('font', fontFile.value)
  if (objectFile.value) fd.append('object_image', objectFile.value)
  if (headerFile.value) fd.append('header_image', headerFile.value)
  return fd
}

async function saveForm() {
  if (!formTarget.value && !fontFile.value) {
    formError.value = t('customDesignSettings.fontRequired')
    return
  }
  formSaving.value = true
  formError.value = ''
  try {
    const fd = buildFormData()
    if (formTarget.value) {
      await customDesignApi.updateTemplate(formTarget.value.id, fd)
    } else {
      await customDesignApi.createTemplate(fd)
    }
    formOpen.value = false
    loadTemplates()
  } catch (e) {
    formError.value = extractApiError(e) ?? t('customDesignSettings.failedToSaveTemplate')
  } finally {
    formSaving.value = false
  }
}

async function loadHistoricalExamples() {
  const skus = form.value.skus.map(s => s.trim()).filter(Boolean)
  if (!skus.length) return
  historicalBusy.value = true
  try {
    const { data } = await customDesignApi.historicalExamples(skus)
    if (!data.results.length) {
      showToast(t('customDesignSettings.noHistoricalOrders'), { type: 'info' })
      return
    }
    // Known-bad formats first — seeing them in the example field right away
    // is the point: it surfaces parser edge cases instead of hiding them.
    const failing = data.results.filter(r => !r.ok)
    const passing = data.results.filter(r => r.ok)
    const picked = [...failing.slice(0, 3), ...passing.slice(0, 5)]
    form.value.example_text = picked.map(r => r.text).join('\n\n')
    showToast(
      t('customDesignSettings.historicalLoaded', { ok: data.ok_count, total: data.total }),
      { type: data.ok_count === data.total ? 'success' : 'warning' },
    )
  } catch {
    showToast(t('customDesignSettings.failedToLoadHistorical'), { type: 'error' })
  } finally {
    historicalBusy.value = false
  }
}

async function toggleActive(template) {
  try {
    const fd = new FormData()
    fd.append('is_active', (!template.is_active).toString())
    await customDesignApi.updateTemplate(template.id, fd)
    template.is_active = !template.is_active
  } catch {
    showToast(t('customDesignSettings.failedToSaveTemplate'), { type: 'error' })
  }
}

async function deleteTemplate(template) {
  if (!(await confirmDialog({
    title: t('customDesignSettings.deleteConfirmTitle'),
    message: template.skus.join(', '),
    danger: true,
  }))) return
  try {
    await customDesignApi.deleteTemplate(template.id)
    templates.value = templates.value.filter(m => m.id !== template.id)
  } catch {
    showToast(t('customDesignSettings.failedToDeleteTemplate'), { type: 'error' })
  }
}

// ── Preview modal ────────────────────────────────────────────────────────────

const previewOpen    = ref(false)
const previewTarget  = ref(null)
const previewText    = ref('')
const previewBusy    = ref(false)
const previewError   = ref('')
const previewPng     = ref('')

// Several examples are stored in one field, separated by a blank line —
// no new model/column, just a convention the Preview window below splits
// back out into quick-pick buttons.
const previewExamples = computed(() => {
  return (previewTarget.value?.example_text || '')
    .split(/\n\s*\n/)
    .map(block => block.trim())
    .filter(Boolean)
})

function openPreview(template) {
  previewTarget.value = template
  previewText.value = previewExamples.value[0] ?? (template.example_text || '')
  previewPng.value = ''
  previewError.value = ''
  previewOpen.value = true
}

async function runPreview() {
  previewBusy.value = true
  previewError.value = ''
  previewPng.value = ''
  try {
    const { data } = await customDesignApi.previewTemplate(previewTarget.value.id, previewText.value)
    previewPng.value = `data:image/png;base64,${data.png_base64}`
  } catch (e) {
    previewError.value = e?.response?.data?.detail ?? t('customDesignSettings.failedToPreview')
  } finally {
    previewBusy.value = false
  }
}

onMounted(async () => {
  loading.value = true
  await Promise.all([loadTemplates(), loadInkColors()])
  loading.value = false
})
</script>

<template>
  <div class="space-y-6 max-w-3xl">

    <div class="card p-5 space-y-3">
      <h2 class="font-semibold">{{ t('customDesignSettings.title') }}</h2>
      <p class="text-sm text-text-secondary">{{ t('customDesignSettings.explainer') }}</p>
    </div>

    <div class="card p-5 space-y-3">
      <h2 class="font-semibold">{{ t('customDesignSettings.inkColorsHeading') }}</h2>
      <p class="text-sm text-text-secondary">{{ t('customDesignSettings.inkColorsExplainer') }}</p>

      <div v-if="inkColors.length" class="flex flex-wrap gap-2">
        <div v-for="c in inkColors" :key="c.id" class="flex items-center gap-1.5 rounded-lg border border-card-border pl-1.5 pr-1 py-1">
          <span class="w-4 h-4 rounded-full border border-card-border shrink-0" :style="{ backgroundColor: c.hex_code }"></span>
          <span class="text-xs">{{ c.name }}</span>
          <button @click="deleteInkColor(c)" class="text-text-muted hover:text-red-500 text-xs px-1">✕</button>
        </div>
      </div>

      <div v-if="inkError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ inkError }}</div>

      <div class="flex items-center gap-2">
        <input v-model="inkName" :placeholder="t('customDesignSettings.inkColorNamePlaceholder')"
          class="flex-1 rounded-lg border border-card-border px-3 py-2 text-sm" @keyup.enter="addInkColor" />
        <input v-model="inkHex" type="color" class="w-10 h-10 shrink-0 rounded-lg border border-card-border p-1" />
        <input v-model="inkHex" type="text" maxlength="7" placeholder="#000000"
          class="w-24 shrink-0 rounded-lg border border-card-border px-2 py-2 text-sm font-mono uppercase" />
        <button @click="addInkColor" :disabled="inkSaving || !inkName.trim()" class="btn-primary text-sm disabled:opacity-50">
          {{ t('customDesignSettings.addInkColorButton') }}
        </button>
      </div>
    </div>

    <div class="card p-5 space-y-3">
      <div class="flex items-center justify-between">
        <h2 class="font-semibold">{{ t('customDesignSettings.templatesHeading') }}</h2>
        <button @click="openCreateForm" class="btn-primary text-sm">{{ t('customDesignSettings.addTemplate') }}</button>
      </div>

      <input v-if="templates.length" v-model="templateSearch" type="text"
        :placeholder="t('customDesignSettings.skuSearchPlaceholder')"
        class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />

      <div v-if="!loading && !templates.length" class="text-sm text-text-muted py-4 text-center">
        {{ t('customDesignSettings.templatesEmpty') }}
      </div>
      <div v-else-if="!filteredTemplates.length" class="text-sm text-text-muted py-4 text-center">
        {{ t('customDesignSettings.skuSearchEmpty') }}
      </div>
      <table v-else class="w-full text-sm">
        <thead class="text-xs text-text-secondary">
          <tr class="border-b border-card-border">
            <th class="text-left py-2 font-medium">{{ t('customDesignSettings.skuField') }}</th>
            <th class="text-left py-2 font-medium">{{ t('customDesignSettings.labelField') }}</th>
            <th class="text-left py-2 font-medium">{{ t('customDesignSettings.objectRatioField') }}</th>
            <th class="w-36"></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-card-border">
          <tr v-for="m in filteredTemplates" :key="m.id" :class="!m.is_active ? 'opacity-50' : ''">
            <td class="py-2 font-mono text-xs">{{ m.skus.join(', ') }}</td>
            <td class="py-2 text-text-secondary">{{ m.label }}</td>
            <td class="py-2 text-text-secondary">
              {{ m.object_image ? `1/${Math.round(1 / m.object_width_ratio)}` : t('customDesignSettings.noObject') }}
            </td>
            <td class="py-2 text-right whitespace-nowrap">
              <button @click="toggleActive(m)" class="text-text-muted hover:text-text-primary px-1" :title="t('customDesignSettings.activeLabel')">
                {{ m.is_active ? '●' : '○' }}
              </button>
              <button @click="openPreview(m)" class="text-accent hover:underline px-1">{{ t('customDesignSettings.previewButton') }}</button>
              <button @click="openEditForm(m)" class="text-accent hover:underline px-1">{{ t('printCenterCatalog.edit') }}</button>
              <button @click="deleteTemplate(m)" class="text-red-500 hover:underline px-1">✕</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Add/edit modal -->
    <Teleport to="body">
      <div v-if="formOpen" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 overflow-y-auto">
        <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4 my-8">
          <h3 class="font-semibold text-lg">{{ formTarget ? t('customDesignSettings.editTemplate') : t('customDesignSettings.addTemplate') }}</h3>
          <div v-if="formError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ formError }}</div>

          <div class="space-y-3">
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.skuField') }}</label>
              <p class="text-xs text-text-muted mb-1">{{ t('customDesignSettings.skuMultiHint') }}</p>
              <div v-for="(_, i) in form.skus" :key="i" class="flex items-center gap-2 mb-1.5">
                <input v-model="form.skus[i]" type="text" autocomplete="off"
                  :placeholder="t('customDesignSettings.skuPlaceholder')"
                  class="flex-1 rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
                <button type="button" @click="removeSkuField(i)" v-if="form.skus.length > 1"
                  class="text-text-muted hover:text-red-500 text-xs px-1">✕</button>
              </div>
              <button type="button" @click="addSkuField" class="text-xs text-accent hover:underline">
                {{ t('customDesignSettings.addSkuButton') }}
              </button>
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.labelField') }}</label>
              <input v-model="form.label" type="text" autocomplete="off"
                :placeholder="t('customDesignSettings.labelPlaceholder')"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm" />
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.styleField') }}</label>
              <select v-model="form.style" class="w-full rounded-lg border border-card-border px-3 py-2 text-sm">
                <option v-for="s in STYLES" :key="s" :value="s">{{ t(`customDesignSettings.style_${s}`) }}</option>
              </select>
              <p class="text-xs text-text-muted mt-1">{{ t(`customDesignSettings.style_${form.style}_hint`) }}</p>
            </div>
            <div>
              <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.fontField') }}</label>
              <input type="file" accept=".ttf,.otf,font/ttf,font/otf" @change="onFontChange"
                class="w-full text-sm" />
              <p class="text-xs text-text-muted mt-1">{{ formTarget ? t('customDesignSettings.fontKeepHint') : t('customDesignSettings.fontHint') }}</p>
            </div>
            <div v-if="hasHeader">
              <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.headerField') }}</label>
              <input type="file" accept="image/png" @change="onHeaderChange"
                class="w-full text-sm" />
              <p class="text-xs text-text-muted mt-1">{{ formTarget ? t('customDesignSettings.headerKeepHint') : t('customDesignSettings.headerHint') }}</p>
              <div class="flex items-center gap-2 mt-2">
                <button type="button" @click="form.recolor_header = true"
                  class="px-2 py-1 rounded-lg border text-xs"
                  :class="form.recolor_header ? 'border-accent text-accent bg-accent/5' : 'border-card-border text-text-secondary'">
                  {{ t('customDesignSettings.recolorObjectOn') }}
                </button>
                <button type="button" @click="form.recolor_header = false"
                  class="px-2 py-1 rounded-lg border text-xs"
                  :class="!form.recolor_header ? 'border-accent text-accent bg-accent/5' : 'border-card-border text-text-secondary'">
                  {{ t('customDesignSettings.recolorObjectOff') }}
                </button>
              </div>
              <div class="flex items-center gap-2 mt-2">
                <label class="text-xs text-text-secondary">{{ t('customDesignSettings.headerRatioField') }}</label>
                <input v-model.number="form.header_width_ratio" type="number" step="0.01" min="0.05" max="1.5"
                  class="w-24 rounded-lg border border-card-border px-2 py-1 text-xs" />
              </div>
            </div>
            <div v-if="isTitleNames">
              <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.nameSeparatorField') }}</label>
              <input v-model="form.name_separator" type="text" autocomplete="off"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
              <p class="text-xs text-text-muted mt-1">{{ t('customDesignSettings.nameSeparatorHint') }}</p>
            </div>
            <div v-if="isTitleEst">
              <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.estTemplateField') }}</label>
              <input v-model="form.est_text_template" type="text" autocomplete="off"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono" />
              <p class="text-xs text-text-muted mt-1">{{ t('customDesignSettings.estTemplateHint') }}</p>
            </div>
            <div v-if="isSleeveNames">
              <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.objectField') }}</label>
              <input type="file" accept="image/png" @change="onObjectChange"
                class="w-full text-sm" />
              <p class="text-xs text-text-muted mt-1">{{ formTarget ? t('customDesignSettings.objectKeepHint') : t('customDesignSettings.objectHint') }}</p>
              <div class="flex items-center gap-2 mt-2">
                <button type="button" @click="form.recolor_object = true"
                  class="px-2 py-1 rounded-lg border text-xs"
                  :class="form.recolor_object ? 'border-accent text-accent bg-accent/5' : 'border-card-border text-text-secondary'">
                  {{ t('customDesignSettings.recolorObjectOn') }}
                </button>
                <button type="button" @click="form.recolor_object = false"
                  class="px-2 py-1 rounded-lg border text-xs"
                  :class="!form.recolor_object ? 'border-accent text-accent bg-accent/5' : 'border-card-border text-text-secondary'">
                  {{ t('customDesignSettings.recolorObjectOff') }}
                </button>
              </div>
            </div>
            <div v-if="isSleeveNames">
              <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.objectRatioField') }}</label>
              <div class="flex items-center gap-2">
                <button v-for="r in RATIO_PRESETS" :key="r" type="button" @click="form.object_width_ratio = r"
                  class="px-2 py-1 rounded-lg border text-xs"
                  :class="form.object_width_ratio === r ? 'border-accent text-accent bg-accent/5' : 'border-card-border text-text-secondary'">
                  1/{{ Math.round(1 / r) }}
                </button>
                <input v-model.number="form.object_width_ratio" type="number" step="0.01" min="0.05" max="1.5"
                  class="w-24 rounded-lg border border-card-border px-2 py-1 text-xs" />
              </div>
              <p class="text-xs text-text-muted mt-1">{{ t('customDesignSettings.objectRatioHint') }}</p>
            </div>
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-xs text-text-secondary">{{ t('customDesignSettings.exampleTextField') }}</label>
                <button type="button" @click="loadHistoricalExamples" :disabled="!form.skus.some(s => s.trim()) || historicalBusy"
                  class="text-xs text-accent hover:underline disabled:opacity-50 disabled:no-underline">
                  {{ historicalBusy ? t('customDesignSettings.generating') : t('customDesignSettings.loadHistoricalButton') }}
                </button>
              </div>
              <textarea v-model="form.example_text" rows="3" :placeholder="t('customDesignSettings.exampleTextPlaceholder')"
                class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono"></textarea>
              <p class="text-xs text-text-muted mt-1">{{ t('customDesignSettings.exampleTextHint') }}</p>
            </div>

            <button type="button" @click="showAdvanced = !showAdvanced" class="text-xs text-accent hover:underline">
              {{ showAdvanced ? '▾' : '▸' }} {{ t('customDesignSettings.advancedToggle') }}
            </button>
            <div v-if="showAdvanced" class="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.canvasWidthField') }}</label>
                <input v-model.number="form.canvas_width" type="number" class="w-full rounded-lg border border-card-border px-2 py-1 text-xs" />
              </div>
              <div>
                <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.maxFontSizeField') }}</label>
                <input v-model.number="form.max_font_size" type="number" class="w-full rounded-lg border border-card-border px-2 py-1 text-xs" />
              </div>
              <div>
                <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.targetWidthRatioField') }}</label>
                <input v-model.number="form.target_width_ratio" type="number" step="0.05" min="0.1" max="1" class="w-full rounded-lg border border-card-border px-2 py-1 text-xs" />
              </div>
              <div v-if="isSleeveNames">
                <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.lineSpacingRatioField') }}</label>
                <input v-model.number="form.line_spacing_ratio" type="number" step="0.05" min="-1" max="1" class="w-full rounded-lg border border-card-border px-2 py-1 text-xs" />
              </div>
              <div v-if="!isSleeveNames" class="col-span-2">
                <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.curveRatioField') }}</label>
                <input v-model.number="form.curve_ratio" type="number" step="0.01" min="-0.5" max="0.5" class="w-full rounded-lg border border-card-border px-2 py-1 text-xs" />
                <p class="text-xs text-text-muted mt-1">{{ t('customDesignSettings.curveRatioHint') }}</p>
              </div>
            </div>
          </div>

          <div class="flex gap-3 pt-1">
            <button @click="formOpen = false" class="btn-secondary flex-1 text-sm">{{ t('customDesignSettings.cancelButton') }}</button>
            <button @click="saveForm" :disabled="formSaving || !form.skus.some(s => s.trim())"
              class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ t('customDesignSettings.saveButton') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Preview modal -->
    <Teleport to="body">
      <div v-if="previewOpen" class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
        <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
          <h3 class="font-semibold text-lg">{{ t('customDesignSettings.previewTitle') }} — {{ previewTarget?.skus?.join(', ') }}</h3>
          <div v-if="previewError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ previewError }}</div>

          <div v-if="previewExamples.length > 1">
            <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.examplesPickerLabel') }}</label>
            <div class="flex flex-wrap gap-1.5">
              <button v-for="(example, i) in previewExamples" :key="i" type="button" @click="previewText = example"
                class="px-2 py-1 rounded-lg border text-xs"
                :class="previewText === example ? 'border-accent text-accent bg-accent/5' : 'border-card-border text-text-secondary'">
                {{ t('customDesignSettings.examplesPickerLabel') }} {{ i + 1 }}
              </button>
            </div>
          </div>

          <div>
            <label class="text-xs text-text-secondary block mb-1">{{ t('customDesignSettings.previewTextField') }}</label>
            <textarea v-model="previewText" rows="3" class="w-full rounded-lg border border-card-border px-3 py-2 text-sm font-mono"></textarea>
          </div>

          <div v-if="previewPng" class="rounded-lg p-3 flex items-center justify-center"
            style="background-image: linear-gradient(45deg, #ddd 25%, transparent 25%), linear-gradient(-45deg, #ddd 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #ddd 75%), linear-gradient(-45deg, transparent 75%, #ddd 75%); background-size: 16px 16px; background-position: 0 0, 0 8px, 8px -8px, -8px 0;">
            <img :src="previewPng" class="max-h-64 max-w-full" />
          </div>

          <div class="flex gap-3 pt-1">
            <button @click="previewOpen = false" class="btn-secondary flex-1 text-sm">{{ t('customDesignSettings.cancelButton') }}</button>
            <button @click="runPreview" :disabled="previewBusy || !previewText"
              class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ previewBusy ? t('customDesignSettings.generating') : t('customDesignSettings.generateButton') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
