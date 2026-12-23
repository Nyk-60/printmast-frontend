<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { superAdminApi, catalogApi } from '@/api/endpoints'
import { confirmDialog } from '@/composables/useConfirm'

const { t } = useI18n()

const SIZE_ORDER = ['XS','S','SM','M','ML','L','XL','1XL','2XL','XXL','3XL','XXXL','4XL','5XL','6XL']
function sizeRank(s) {
  const norm = (s||'').toUpperCase().trim()
  const i = SIZE_ORDER.indexOf(norm)
  if (i !== -1) return i
  const m = norm.match(/-?\d+(?:[.,]\d+)?/)
  return m ? 1000 + parseFloat(m[0].replace(',', '.')) : 9999
}
const varSearch = ref('')
const sortedVariants = computed(() => {
  const q = varSearch.value.trim().toLowerCase()
  let list = localVariants.value
  if (q) {
    list = list.filter(v =>
      (v.size || '').toLowerCase().includes(q) ||
      (v.color || '').toLowerCase().includes(q)
    )
  }
  return [...list].sort((a,b) => {
    const sd = sizeRank(a.size) - sizeRank(b.size)
    return sd !== 0 ? sd : (a.color||'').localeCompare(b.color||'')
  })
})

const props = defineProps({
  mode:    { type: String, default: 'create' }, // 'create' | 'edit'
  role:    { type: String, default: 'superadmin' }, // 'superadmin' | 'print_center'
  product: { type: Object, default: null },
})
const emit = defineEmits(['saved', 'close'])

// ── Navigation ─────────────────────────────────────────────────────────────────

const step    = ref(1)         // create: 1=info 2=variant-setup 3=price-table
const editTab = ref('info')    // edit: 'info' | 'variants'

// ── Categories & Brands ────────────────────────────────────────────────────────

const cats        = ref([])
const brands      = ref([])
const catsLoading = ref(false)

const catModal    = ref(false); const catName    = ref(''); const catSaving   = ref(false)
const catEditId   = ref(null);  const catEditName = ref(''); const catSavingEdit = ref(false)
const catDeleting = ref(null);  const catError   = ref('')

const brandModal    = ref(false); const brandName    = ref(''); const brandSaving   = ref(false)
const brandEditId   = ref(null);  const brandEditName = ref(''); const brandSavingEdit = ref(false)
const brandDeleting = ref(null);  const brandError   = ref('')

async function loadCatsBrands() {
  catsLoading.value = true
  try {
    const [cr, br] = await Promise.all([catalogApi.categories(), catalogApi.brands()])
    cats.value   = cr.data.results ?? cr.data
    brands.value = br.data.results ?? br.data
  } finally {
    catsLoading.value = false
  }
}

const catParent = ref('') // optional — leave blank for a top-level category

async function saveCategory() {
  catSaving.value = true; catError.value = ''
  try {
    const { data } = await superAdminApi.createCategory({
      name: catName.value, parent: catParent.value || null,
    })
    cats.value.push(data)
    form.category   = data.id
    catName.value   = ''
    catParent.value = ''
  } catch (e) {
    catError.value = e?.response?.data?.name?.[0] ?? e?.response?.data?.detail ?? t('productFormModal.category.createFailed')
  } finally {
    catSaving.value = false
  }
}

function startEditCat(cat) { catEditId.value = cat.id; catEditName.value = cat.name; catError.value = '' }
function cancelEditCat()    { catEditId.value = null; catEditName.value = '' }

async function saveEditCat(cat) {
  catSavingEdit.value = true; catError.value = ''
  try {
    await superAdminApi.updateCategory(cat.id, { name: catEditName.value })
    const idx = cats.value.findIndex(c => c.id === cat.id)
    if (idx !== -1) cats.value[idx] = { ...cats.value[idx], name: catEditName.value }
    catEditId.value = null
  } catch (e) {
    catError.value = e?.response?.data?.name?.[0] ?? t('productFormModal.category.renameFailed')
  } finally { catSavingEdit.value = false }
}

async function deleteCat(cat) {
  if (!(await confirmDialog({ title: t('productFormModal.category.deleteConfirmTitle', { name: cat.name }), danger: true }))) return
  catDeleting.value = cat.id; catError.value = ''
  try {
    await superAdminApi.deleteCategory(cat.id)
    cats.value = cats.value.filter(c => c.id !== cat.id)
    if (form.category === cat.id) form.category = ''
  } catch (e) {
    catError.value = e?.response?.data?.detail ?? t('productFormModal.category.deleteFailed')
  } finally { catDeleting.value = null }
}

async function saveBrand() {
  brandSaving.value = true; brandError.value = ''
  try {
    const { data } = await superAdminApi.createBrand({ name: brandName.value })
    brands.value.push(data)
    form.brand      = data.id
    brandName.value = ''
  } catch (e) {
    brandError.value = e?.response?.data?.name?.[0] ?? e?.response?.data?.detail ?? t('productFormModal.brand.createFailed')
  } finally {
    brandSaving.value = false
  }
}

function startEditBrand(b)  { brandEditId.value = b.id; brandEditName.value = b.name; brandError.value = '' }
function cancelEditBrand()  { brandEditId.value = null; brandEditName.value = '' }

async function saveEditBrand(b) {
  brandSavingEdit.value = true; brandError.value = ''
  try {
    await superAdminApi.updateBrand(b.id, { name: brandEditName.value })
    const idx = brands.value.findIndex(br => br.id === b.id)
    if (idx !== -1) brands.value[idx] = { ...brands.value[idx], name: brandEditName.value }
    brandEditId.value = null
  } catch (e) {
    brandError.value = e?.response?.data?.name?.[0] ?? t('productFormModal.brand.renameFailed')
  } finally { brandSavingEdit.value = false }
}

async function deleteBrand(b) {
  if (!(await confirmDialog({ title: t('productFormModal.brand.deleteConfirmTitle', { name: b.name }), danger: true }))) return
  brandDeleting.value = b.id; brandError.value = ''
  try {
    await superAdminApi.deleteBrand(b.id)
    brands.value = brands.value.filter(br => br.id !== b.id)
    if (form.brand === b.id) form.brand = ''
  } catch (e) {
    brandError.value = e?.response?.data?.detail ?? t('productFormModal.brand.deleteFailed')
  } finally { brandDeleting.value = null }
}

// ── Step 1 / Edit Info: Product fields ────────────────────────────────────────

const form = reactive({
  name: '', sku: '', description: '',
  brand: '', category: '', age: '', subcategory: '', base_price: '',
  badge: '', is_active: true, is_stackable: true, is_media_mail_eligible: false,
})

const imageFile    = ref(null)
const imagePreview = ref('')
const imageCleared = ref(false)  // user explicitly clicked ✕
const saving       = ref(false)
const saveErr      = ref('')

function loadProduct(p) {
  if (!p) {
    Object.assign(form, { name:'', sku:'', description:'', brand:'', category:'', age:'', subcategory:'',
      base_price:'', badge:'', is_active:true, is_stackable:true, is_media_mail_eligible:false })
    imageFile.value    = null
    imagePreview.value = ''
    imageCleared.value = false
    dims.value[0].label = t('productFormModal.defaultSizeLabel')
    dims.value[1].label = t('productFormModal.defaultColorLabel')
    return
  }
  Object.assign(form, {
    name:        p.name ?? '',
    sku:         p.sku  ?? '',
    description: p.description ?? '',
    brand:       p.brand?.id  ?? p.brand  ?? '',
    category:    p.category?.id ?? p.category ?? '',
    age:         p.age ?? '',
    subcategory: p.subcategory ?? '',
    base_price:  p.base_price ?? '',
    badge:       p.badge ?? '',
    is_active:   p.is_active ?? true,
    is_stackable: p.is_stackable ?? true,
    is_media_mail_eligible: p.is_media_mail_eligible ?? false,
  })
  imageFile.value    = null
  imagePreview.value = p.primary_image ?? ''
  imageCleared.value = false
  dims.value[0].label = p.variant1_label ?? t('productFormModal.defaultSizeLabel')
  dims.value[1].label = p.variant2_label ?? t('productFormModal.defaultColorLabel')
}

function onImageChange(e) {
  const f = e.target.files[0]
  if (!f) return
  imageFile.value    = f
  imagePreview.value = URL.createObjectURL(f)
  imageCleared.value = false
}
function removeImage() {
  imageFile.value    = null
  imagePreview.value = ''
  imageCleared.value = true
}

// ── Step 2: Variant dimensions ─────────────────────────────────────────────────

const numDims = ref(2)
const dims    = ref([
  { label: t('productFormModal.defaultSizeLabel'),  options: [], input: '' },
  { label: t('productFormModal.defaultColorLabel'), options: [], input: '' },
])

function addOption(di) {
  const d   = dims.value[di]
  const set = new Set(d.options)
  d.input.split(',').map(s => s.trim()).filter(Boolean).forEach(v => {
    if (!set.has(v) && d.options.length < 50) { d.options.push(v); set.add(v) }
  })
  d.input = ''
}
function removeOption(di, i) { dims.value[di].options.splice(i, 1) }

const comboCount = computed(() => {
  if (numDims.value === 0) return 1
  const n1 = dims.value[0].options.length || 1
  const n2 = numDims.value >= 2 ? (dims.value[1].options.length || 1) : 1
  return n1 * n2
})

// ── Step 3: Combination table ──────────────────────────────────────────────────

const rows = ref([])

function buildRows() {
  const prev = {}
  rows.value.forEach(r => { prev[`${r.opt1}|${r.opt2}`] = r })

  let combos = []
  if (numDims.value === 0) {
    combos = [{ opt1: '', opt2: '' }]
  } else if (numDims.value === 1) {
    const opts = dims.value[0].options.length ? dims.value[0].options : ['']
    combos = opts.map(o => ({ opt1: o, opt2: '' }))
  } else {
    const o1s = dims.value[0].options.length ? dims.value[0].options : ['']
    const o2s = dims.value[1].options.length ? dims.value[1].options : ['']
    o1s.forEach(o1 => o2s.forEach(o2 => combos.push({ opt1: o1, opt2: o2 })))
  }

  const defaultPrice = form.base_price || ''
  rows.value = combos.map(c => {
    const p = prev[`${c.opt1}|${c.opt2}`]
    return { ...c, price: p?.price ?? defaultPrice, weight: p?.weight ?? '', is_dark: p?.is_dark ?? false, selected: p?.selected ?? true }
  })
}

const bulkPrice  = ref('')
const bulkWeight = ref('')

function applyBulk() {
  rows.value.forEach(r => {
    if (!r.selected) return
    if (bulkPrice.value  !== '') r.price  = bulkPrice.value
    if (bulkWeight.value !== '') r.weight = bulkWeight.value
  })
  bulkPrice.value = ''; bulkWeight.value = ''
}

// Global package dimensions for create mode (applied to all new variants)
const globalDims = reactive({ l: '', w: '', h: '', h_per: '', h_step: 1, stackable: true })

const allSelected = computed(() => rows.value.length > 0 && rows.value.every(r => r.selected))
function toggleAll() { const v = !allSelected.value; rows.value.forEach(r => r.selected = v) }

function goStep3() { buildRows(); step.value = 3 }

// ── Edit: Existing variants ────────────────────────────────────────────────────

const existingVariants = ref([])   // server-committed state
const localVariants    = ref([])   // working draft — all edits go here
const varLoad          = ref(false)
const varErr           = ref('')
const editVid          = ref(null)
const editVData        = reactive({ price: '', weight: '', is_dark: false })
const addingV    = ref(false)
const addVMode   = ref(null)
const newVData   = ref(null)
const showAddMenu = ref(false)

// Per-size package dimensions (one entry per product size, shared across colors)
const sizeDimsList = ref([])   // [{id, size, dim_length_in, ...}] as loaded/edited
const sizeDimsErr  = ref('')
const sizeDimsSaving = ref(false)
const sizeDimsEditRow = ref(null) // size string currently showing its qty-rule editor
const dimRulesMap  = ref({})       // keyed by PrintCenterSizeDims id
const newRuleForm  = ref(null)
const savingRule   = ref(false)

const varSel       = ref({})

const allVarsSelected = computed(() =>
  sortedVariants.value.length > 0 && sortedVariants.value.every(v => varSel.value[v.id])
)
function toggleAllVars() {
  const val = !allVarsSelected.value
  const map = { ...varSel.value }
  sortedVariants.value.forEach(v => { map[v.id] = val })
  varSel.value = map
}

const selectedCount  = computed(() => Object.values(varSel.value).filter(Boolean).length)
const bulkEditPrice  = ref('')
const bulkEditWeight = ref('')

function cloneVariants(list) { return list.map(v => ({ ...v })) }

// IDs of localVariants that differ from their server state
const changedVariantIds = computed(() => {
  const orig = {}
  existingVariants.value.forEach(v => { orig[v.id] = v })
  return localVariants.value
    .filter(lv => {
      const o = orig[lv.id]; if (!o) return false
      return (
        lv.is_active !== o.is_active        ||
        +lv.cost     !== +o.cost             ||
        +lv.price    !== +o.price            ||
        +lv.weight_oz !== +o.weight_oz       ||
        lv.is_dark   !== o.is_dark
      )
    })
    .map(v => v.id)
})

const hasUnsavedVariants = computed(() => changedVariantIds.value.length > 0)
const savingAllVariants  = ref(false)

async function saveAllVariants() {
  if (!props.product) return
  savingAllVariants.value = true; varErr.value = ''
  try {
    for (const v of localVariants.value.filter(v => changedVariantIds.value.includes(v.id))) {
      const payload = props.role === 'superadmin'
        ? { price: v.price, weight_oz: v.weight_oz, is_dark: v.is_dark }
        : { cost: v.cost, weight_oz: v.weight_oz, is_dark: v.is_dark, is_active: v.is_active }
      if (props.role === 'superadmin') await superAdminApi.updateVariant(props.product.id, v.id, payload)
      else                             await catalogApi.updateVariant(props.product.id, v.id, payload)
    }
    existingVariants.value = cloneVariants(localVariants.value)
  } catch { varErr.value = t('productFormModal.errors.failedToSaveChanges') }
  finally { savingAllVariants.value = false }
}

function discardVariantChanges() {
  localVariants.value = cloneVariants(existingVariants.value)
  editVid.value = null; cancelAddV()
}

// ── All mutations below are LOCAL only — no API until saveAllVariants() ─────────

function applyBulkPrice() {
  if (!bulkEditPrice.value) return
  const patch = props.role === 'superadmin' ? { price: +bulkEditPrice.value } : { cost: +bulkEditPrice.value }
  localVariants.value.filter(v => varSel.value[v.id]).forEach(v => Object.assign(v, patch))
  bulkEditPrice.value = ''
}

function applyBulkWeight() {
  if (!bulkEditWeight.value) return
  localVariants.value.filter(v => varSel.value[v.id]).forEach(v => { v.weight_oz = +bulkEditWeight.value })
  bulkEditWeight.value = ''
}

function applyBulkActive(val) {
  if (props.role === 'superadmin') return
  localVariants.value.filter(v => varSel.value[v.id]).forEach(v => { v.is_active = val })
}

// Dark/Light is governed per color, not per size — toggling one color applies
// it to every size-variant sharing that color name in one go.
const uniqueColors = computed(() => {
  const map = new Map()
  for (const v of localVariants.value) {
    if (!v.color) continue
    if (!map.has(v.color)) map.set(v.color, { name: v.color, hex: v.color_hex || '', count: 0, darkCount: 0 })
    const entry = map.get(v.color)
    entry.count++
    if (v.is_dark) entry.darkCount++
  }
  return [...map.values()]
    .map(c => ({ ...c, is_dark: c.darkCount === c.count }))
    .sort((a, b) => a.name.localeCompare(b.name))
})

function setColorDark(colorName, value) {
  localVariants.value.filter(v => v.color === colorName).forEach(v => { v.is_dark = value })
}

async function loadVariants() {
  if (!props.product) return
  varLoad.value = true; varErr.value = ''
  try {
    if (props.role === 'superadmin') {
      const { data } = await superAdminApi.productVariants(props.product.id)
      existingVariants.value = data.results ?? data
    } else {
      const [prodRes, dimsRes, sizeDimsRes] = await Promise.all([
        catalogApi.myCatalogProduct(props.product.id),
        catalogApi.printAreaDims(props.product.id),
        catalogApi.sizeDims(props.product.id),
      ])
      existingVariants.value = prodRes.data.variants ?? []
      printAreas.value       = prodRes.data.print_areas ?? []
      sizeDimsList.value      = sizeDimsRes.data ?? []
      dimsRes.data.forEach(s => {
        const k = `${s.print_area}_${s.size}`
        dimSpecs[k]          = String(Number(s.max_dim_in) || '')
        dimSpecs[k + '_w']   = String(Number(s.max_width_in) || '')
        dimSpecs[k + '_h']   = String(Number(s.max_height_in) || '')
      })
      syncSizeDimsRows()
    }
    localVariants.value = cloneVariants(existingVariants.value)
  } catch { varErr.value = t('productFormModal.errors.failedToLoadVariants') }
  finally { varLoad.value = false }
}

function startEditV(v) {
  editVid.value          = v.id
  editVData.price        = props.role === 'superadmin' ? (v.price ?? v.cost) : v.cost
  editVData.weight       = v.weight_oz ?? ''
  editVData.is_dark      = v.is_dark ?? false
}
function cancelEditV() { editVid.value = null }

function saveEditV(v) {
  const patch = props.role === 'superadmin'
    ? { price: editVData.price, weight_oz: editVData.weight, is_dark: editVData.is_dark }
    : { cost:  editVData.price, weight_oz: editVData.weight, is_dark: editVData.is_dark }
  const idx = localVariants.value.findIndex(e => e.id === v.id)
  if (idx !== -1) Object.assign(localVariants.value[idx], patch)
  editVid.value = null
}

// ── Per-size package dimensions ───────────────────────────────────────────────

// Keeps one row per current product size — adds a blank row for any size
// that doesn't have dims yet, so the grid always shows every size.
function syncSizeDimsRows() {
  const bySize = {}
  sizeDimsList.value.forEach(sd => { bySize[sd.size] = sd })
  sizeDimsList.value = productSizes.value.map(size => bySize[size] || {
    id: null, size,
    dim_length_in: '', dim_width_in: '', dim_height_base_in: '',
    dim_height_per_unit_in: '', dim_height_step: 1,
  })
}

async function saveSizeDimsRow(row) {
  if (!props.product) return
  sizeDimsSaving.value = true; sizeDimsErr.value = ''
  const payload = {
    size: row.size,
    dim_length_in:          row.dim_length_in || 0,
    dim_width_in:           row.dim_width_in || 0,
    dim_height_base_in:     row.dim_height_base_in || 0,
    dim_height_per_unit_in: row.dim_height_per_unit_in || 0,
    dim_height_step:        row.dim_height_step || 1,
  }
  try {
    if (row.id) {
      await catalogApi.updateSizeDims(props.product.id, row.id, payload)
    } else {
      const { data } = await catalogApi.createSizeDims(props.product.id, payload)
      row.id = data.id
    }
  } catch (e) {
    sizeDimsErr.value = e?.response?.data?.detail ?? t('productFormModal.errors.failedToSaveDimensions')
  } finally { sizeDimsSaving.value = false }
}

async function saveAllSizeDims() {
  for (const row of sizeDimsList.value) await saveSizeDimsRow(row)
}

function toggleSizeDimsRules(row) {
  sizeDimsEditRow.value = sizeDimsEditRow.value === row.size ? null : row.size
  newRuleForm.value = null
  if (row.id && dimRulesMap.value[row.id] === undefined) loadDimRules(row.id)
}

async function loadDimRules(sizeDimsId) {
  if (!props.product) return
  try {
    const { data } = await catalogApi.dimRules(props.product.id, sizeDimsId)
    dimRulesMap.value = { ...dimRulesMap.value, [sizeDimsId]: data }
  } catch { dimRulesMap.value = { ...dimRulesMap.value, [sizeDimsId]: [] } }
}

async function addDimRule(row) {
  if (!newRuleForm.value || !props.product) return
  if (!row.id) await saveSizeDimsRow(row)   // a rule needs a saved size-dims row to attach to
  if (!row.id) return
  savingRule.value = true
  try {
    const payload = {
      qty_min:   newRuleForm.value.qty_min   || 1,
      qty_max:   newRuleForm.value.qty_max   || null,
      length_in: newRuleForm.value.length_in || 0,
      width_in:  newRuleForm.value.width_in  || 0,
      height_in: newRuleForm.value.height_in || 0,
    }
    const { data } = await catalogApi.createDimRule(props.product.id, row.id, payload)
    dimRulesMap.value = {
      ...dimRulesMap.value,
      [row.id]: [...(dimRulesMap.value[row.id] || []), data],
    }
    newRuleForm.value = null
  } catch { sizeDimsErr.value = t('productFormModal.errors.failedToAddRule') }
  finally { savingRule.value = false }
}

async function deleteDimRule(sizeDimsId, ruleId) {
  if (!props.product) return
  try {
    await catalogApi.deleteDimRule(props.product.id, sizeDimsId, ruleId)
    dimRulesMap.value = {
      ...dimRulesMap.value,
      [sizeDimsId]: (dimRulesMap.value[sizeDimsId] || []).filter(r => r.id !== ruleId),
    }
  } catch { sizeDimsErr.value = t('productFormModal.errors.failedToDeleteRule') }
}

async function deleteV(v) {
  varErr.value = ''
  try {
    if (props.role === 'superadmin') await superAdminApi.deleteVariant(props.product.id, v.id)
    else                             await catalogApi.deleteVariant(props.product.id, v.id)
    existingVariants.value = existingVariants.value.filter(e => e.id !== v.id)
    localVariants.value    = localVariants.value.filter(e => e.id !== v.id)
  } catch { varErr.value = t('productFormModal.errors.failedToDelete') }
}

function startAddV() { showAddMenu.value = true }

function selectAddMode(mode) {
  addVMode.value    = mode
  showAddMenu.value = false
  newVData.value    = { value: '', price: '', weight: '', is_dark: false }
}

function cancelAddV() {
  addVMode.value    = null
  newVData.value    = null
  showAddMenu.value = false
}

function toggleActive(v) {
  if (props.role === 'superadmin') return
  const found = localVariants.value.find(e => e.id === v.id)
  if (found) found.is_active = !found.is_active
}

async function submitNewV() {
  if (!newVData.value || !addVMode.value) return
  addingV.value = true; varErr.value = ''
  try {
    // addVMode 'v2' = adding a new Color → create one variant per existing unique Size
    // addVMode 'v1' = adding a new Size  → create one variant per existing unique Color
    const { value: newVal, ...rest } = newVData.value
    let payloads
    if (addVMode.value === 'v2') {
      const v1s = [...new Set(existingVariants.value.map(v => v.size))]
      if (!v1s.length) v1s.push('')
      payloads = v1s.map(s => buildVPayload({ ...rest, opt1: s, opt2: newVal }))
    } else {
      const v2s = [...new Set(existingVariants.value.map(v => v.color))]
      if (!v2s.length) v2s.push('')
      payloads = v2s.map(c => buildVPayload({ ...rest, opt1: newVal, opt2: c }))
    }
    const apiCreate = props.role === 'superadmin' ? superAdminApi.createVariant : catalogApi.createVariant
    const created = []
    for (const payload of payloads) {
      const { data } = await apiCreate(props.product.id, payload)
      created.push(data)
    }
    existingVariants.value.push(...cloneVariants(created))
    localVariants.value.push(...cloneVariants(created))
    if (props.role !== 'superadmin') syncSizeDimsRows()
    cancelAddV()
  } catch (e) {
    const d = e?.response?.data
    varErr.value = d?.detail ?? (typeof d === 'object' ? JSON.stringify(d) : t('productFormModal.errors.failed'))
  } finally { addingV.value = false }
}

// ── Saving ─────────────────────────────────────────────────────────────────────

function buildVPayload(row) {
  const base = {
    size: row.opt1 ?? '', color: row.opt2 ?? '',
    weight_oz: row.weight || 0, is_dark: row.is_dark || false,
  }
  return props.role === 'superadmin'
    ? { ...base, price: row.price || 0, cost: 0 }
    : { ...base, cost: row.price || 0 }
}

function buildFd() {
  const fd = new FormData()
  fd.append('name', form.name)
  if (form.sku)         fd.append('sku', form.sku)
  if (form.description) fd.append('description', form.description)
  if (form.brand)       fd.append('brand', form.brand)
  if (form.category)    fd.append('category', form.category)
  if (form.age)         fd.append('age', form.age)
  if (form.subcategory) fd.append('subcategory', form.subcategory)
  if (form.badge)       fd.append('badge', form.badge)
  fd.append('is_active', form.is_active ? 'true' : 'false')
  if (props.role !== 'superadmin') {
    fd.append('is_stackable', form.is_stackable ? 'true' : 'false')
    fd.append('is_media_mail_eligible', form.is_media_mail_eligible ? 'true' : 'false')
  }
  if (props.role === 'superadmin' && form.base_price) fd.append('base_price', form.base_price)
  fd.append('variant1_label', dims.value[0].label || t('productFormModal.defaultSizeLabel'))
  fd.append('variant2_label', dims.value[1].label || t('productFormModal.defaultColorLabel'))
  if (imageFile.value) fd.append('primary_image', imageFile.value)
  // Empty string is NOT appended — Django rejects it as "not a file".
  // Explicit clears are handled separately with a JSON PATCH after the multipart save.
  return fd
}

async function saveInfo() {
  saving.value = true; saveErr.value = ''
  try {
    const fd = buildFd()
    if (props.role === 'superadmin') await superAdminApi.updateProduct(props.product.id, fd)
    else                             await catalogApi.updateProduct(props.product.id, fd)

    // If image was explicitly removed, send a separate JSON PATCH to null it
    if (imageCleared.value) {
      if (props.role === 'superadmin') await superAdminApi.updateProduct(props.product.id, { primary_image: null })
      else                             await catalogApi.updateProduct(props.product.id, { primary_image: null })
    }
    emit('saved')
  } catch (e) {
    saveErr.value = e?.response?.data
      ? Object.entries(e.response.data).map(([k, v]) => `${k}: ${v}`).join(' | ')
      : t('productFormModal.errors.saveFailed')
  } finally { saving.value = false }
}

async function saveCreate() {
  saving.value = true; saveErr.value = ''
  try {
    const fd = buildFd()
    let productId
    if (props.role === 'superadmin') {
      const { data } = await superAdminApi.createProduct(fd)
      productId = data.id
    } else {
      const { data } = await catalogApi.createProduct(fd)
      productId = data.id
    }

    const selected = rows.value.filter(r => r.selected)
    if (selected.length) {
      const payloads = selected.map(buildVPayload)
      if (props.role === 'superadmin') await superAdminApi.createVariant(productId, payloads)
      else                             await catalogApi.createVariant(productId, payloads)
    }

    // Package dims are per size (opt1), shared across colors — the Step 3
    // bar sets one starting value for every size, refine per size later.
    if (props.role !== 'superadmin') {
      await catalogApi.updateProduct(productId, { is_stackable: globalDims.stackable })
      const sizesUsed = [...new Set(selected.map(r => r.opt1 ?? ''))]
      for (const size of sizesUsed.length ? sizesUsed : ['']) {
        await catalogApi.createSizeDims(productId, {
          size,
          dim_length_in:          globalDims.l     || 0,
          dim_width_in:           globalDims.w     || 0,
          dim_height_base_in:     globalDims.h     || 0,
          dim_height_per_unit_in: globalDims.h_per || 0,
          dim_height_step:        globalDims.h_step || 1,
        })
      }
    }
    emit('saved')
  } catch (e) {
    saveErr.value = e?.response?.data
      ? Object.entries(e.response.data).map(([k, v]) => `${k}: ${v}`).join(' | ')
      : t('productFormModal.errors.saveFailed')
  } finally { saving.value = false }
}

// ── Print areas (PC, edit mode only) ──────────────────────────────────────────

const printAreas   = ref([])
const printAreaErr = ref('')
const newAreaForm  = ref(null)
const savingArea   = ref(false)

// Size × print area dimension grid
const dimSpecs    = reactive({})   // key: `${areaId}_${size}` (+ `_w` / `_h` for box areas), value: string (inches)
const dimsSaving  = ref(false)
const dimsErr     = ref('')

const productSizes = computed(() => {
  const seen = new Set()
  const out  = []
  for (const v of existingVariants.value) {
    if (v.size && !seen.has(v.size)) { seen.add(v.size); out.push(v.size) }
  }
  return out.sort((a, b) => sizeRank(a) - sizeRank(b))
})

async function saveDimSpecs() {
  if (!props.product) return
  dimsSaving.value = true; dimsErr.value = ''
  try {
    const items = []
    for (const area of gridAreas.value) {
      for (const size of productSizes.value) {
        items.push({
          print_area: area.id,
          size,
          max_dim_in:    dimSpecs[`${area.id}_${size}`] || 0,
          max_width_in:  dimSpecs[`${area.id}_${size}_w`] || 0,
          max_height_in: dimSpecs[`${area.id}_${size}_h`] || 0,
        })
      }
    }
    await catalogApi.savePrintAreaDims(props.product.id, items)
  } catch (e) {
    dimsErr.value = e?.response?.data?.detail ?? t('common.failedToSave')
  } finally { dimsSaving.value = false }
}

const isBox = area => area.size_mode === 'box'

// Areas that take their sizes from another one (right sleeve) have no column of their own.
const gridAreas   = computed(() => printAreas.value.filter(a => !a.size_from))
const followersOf = area => printAreas.value.filter(a => a.size_from === area.id)
const areaById    = id => printAreas.value.find(a => a.id === id)
const groupLabel  = area => [area.name, ...followersOf(area).map(a => a.name)].join(' + ')

async function reloadAreas() {
  const { data } = await catalogApi.myCatalogProduct(props.product.id)
  printAreas.value = data.print_areas ?? []
}

async function toggleSizeMode(area) {
  if (!props.product) return
  printAreaErr.value = ''
  const next = isBox(area) ? 'longest' : 'box'
  try {
    await catalogApi.updatePrintArea(props.product.id, area.id, { size_mode: next })
    area.size_mode = next
    followersOf(area).forEach(a => { a.size_mode = next })
  } catch (e) {
    printAreaErr.value = e?.response?.data?.detail ?? t('productFormModal.errors.failedToChangeSizeType')
  }
}

async function detachSizes(area) {
  if (!props.product) return
  printAreaErr.value = ''
  try {
    await catalogApi.updatePrintArea(props.product.id, area.id, { size_from: null })
    area.size_from = null
  } catch (e) {
    printAreaErr.value = e?.response?.data?.detail ?? t('productFormModal.errors.failedToChangeSizes')
  }
}

async function addPrintArea() {
  if (!newAreaForm.value || !props.product) return
  savingArea.value = true; printAreaErr.value = ''
  try {
    await catalogApi.createPrintArea(props.product.id, {
      name: newAreaForm.value.name,
      ...(newAreaForm.value.size_from ? { size_from: newAreaForm.value.size_from } : {}),
    })
    await reloadAreas()          // a left/right twin may have been linked to this one
    newAreaForm.value = null
  } catch (e) {
    printAreaErr.value = e?.response?.data?.detail ?? e?.response?.data?.name?.[0] ?? t('productFormModal.errors.failedToAdd')
  } finally { savingArea.value = false }
}

async function removePrintArea(area) {
  if (!props.product) return
  if (!(await confirmDialog({
    title: t('productFormModal.printAreas.removeConfirmTitle', { name: area.name }),
    message: t('productFormModal.printAreas.removeConfirmMessage'),
    danger: true,
  }))) return
  printAreaErr.value = ''
  try {
    await catalogApi.deletePrintArea(props.product.id, area.id)
    printAreas.value = printAreas.value.filter(a => a.id !== area.id)
  } catch (e) {
    printAreaErr.value = e?.response?.data?.detail ?? t('productFormModal.errors.failedToDelete')
  }
}

async function uploadPrintAreaIcon(area, file) {
  if (!file || !props.product) return
  const fd = new FormData()
  fd.append('icon', file)
  try {
    const { data } = await catalogApi.updatePrintArea(props.product.id, area.id, fd)
    area.icon = data.icon
  } catch (e) {
    printAreaErr.value = e?.response?.data?.detail ?? t('productFormModal.errors.iconUploadFailed')
  }
}

// ── Lifecycle ──────────────────────────────────────────────────────────────────

onMounted(() => {
  loadCatsBrands()
  loadProduct(props.product)
  if (props.mode === 'edit') loadVariants()
})

// Label for "price" column — SA calls it price, PC calls the field cost but we show "Price"
const priceLabel = computed(() => t('productFormModal.step3.priceLabel'))
const v1Label    = computed(() => dims.value[0].label || t('productFormModal.defaultVar1Label'))
const v2Label    = computed(() => dims.value[1].label || t('productFormModal.defaultVar2Label'))
// variant2_label is a free-form relabel (e.g. DTF's "Transfer Size") stored in English
// regardless of UI language, so compare against the literal default, not the translated placeholder.
const isColorAxis = computed(() => (dims.value[1]?.label || '').trim().toLowerCase() === 'color')
</script>

<template>
  <!-- Category manage modal -->
  <Teleport to="body">
    <div v-if="catModal" class="fixed inset-0 bg-black/60 flex items-center justify-center z-[70] p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-sm flex flex-col max-h-[80vh] overflow-hidden">
        <div class="px-5 py-4 border-b border-card-border flex items-center justify-between shrink-0">
          <h3 class="font-semibold">{{ t('productFormModal.category.manage') }}</h3>
          <button @click="catModal = false; catEditId = null; catError = ''"
            class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
        </div>

        <!-- Existing list -->
        <div class="flex-1 overflow-y-auto p-4 space-y-1">
          <div v-if="catError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 mb-2">{{ catError }}</div>

          <div v-for="cat in cats" :key="cat.id"
            class="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-sidebar-bg group"
            :class="{ 'ml-4': cat.parent }">
            <!-- View mode -->
            <template v-if="catEditId !== cat.id">
              <span class="flex-1 text-sm truncate">{{ cat.parent ? '— ' : '' }}{{ cat.name }}</span>
              <button @click="startEditCat(cat)"
                class="text-xs text-accent opacity-0 group-hover:opacity-100 hover:underline shrink-0">{{ t('productFormModal.rename') }}</button>
              <button v-if="role === 'superadmin' || role === 'print_center'" @click="deleteCat(cat)"
                :disabled="catDeleting === cat.id"
                class="text-xs text-red-400 opacity-0 group-hover:opacity-100 hover:text-red-600 shrink-0 disabled:opacity-30">✕</button>
            </template>
            <!-- Edit mode -->
            <template v-else>
              <input v-model="catEditName" type="text" @keyup.enter="saveEditCat(cat)" @keyup.escape="cancelEditCat"
                class="flex-1 rounded border border-accent px-2 py-1 text-sm" autofocus />
              <button @click="saveEditCat(cat)" :disabled="catSavingEdit || !catEditName"
                class="text-xs text-emerald-600 hover:underline shrink-0 disabled:opacity-40">{{ t('common.save') }}</button>
              <button @click="cancelEditCat" class="text-xs text-text-muted hover:text-text-primary shrink-0">✕</button>
            </template>
          </div>

          <div v-if="!cats.length" class="text-xs text-text-muted text-center py-3">{{ t('productFormModal.category.noneYet') }}</div>
        </div>

        <!-- Add new -->
        <div class="px-4 py-3 border-t border-card-border shrink-0 space-y-2">
          <div class="text-xs font-medium text-text-secondary">{{ t('productFormModal.category.addNew') }}</div>
          <select v-model="catParent" class="w-full rounded-lg border border-card-border px-3 py-1.5 text-sm">
            <option value="">{{ t('productFormModal.category.topLevel') }}</option>
            <option v-for="c in cats.filter(c => !c.parent)" :key="c.id" :value="c.id">
              {{ t('productFormModal.category.subcategoryOf', { name: c.name }) }}
            </option>
          </select>
          <div class="flex gap-2">
            <input v-model="catName" type="text" :placeholder="t('productFormModal.category.namePlaceholder')" @keyup.enter="saveCategory"
              class="flex-1 rounded-lg border border-card-border px-3 py-1.5 text-sm" />
            <button @click="saveCategory" :disabled="catSaving || !catName"
              class="btn-primary text-sm px-4 disabled:opacity-50">{{ catSaving ? '…' : t('common.add') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Brand manage modal -->
  <Teleport to="body">
    <div v-if="brandModal" class="fixed inset-0 bg-black/60 flex items-center justify-center z-[70] p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-sm flex flex-col max-h-[80vh] overflow-hidden">
        <div class="px-5 py-4 border-b border-card-border flex items-center justify-between shrink-0">
          <h3 class="font-semibold">{{ t('productFormModal.brand.manage') }}</h3>
          <button @click="brandModal = false; brandEditId = null; brandError = ''"
            class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
        </div>

        <!-- Existing list -->
        <div class="flex-1 overflow-y-auto p-4 space-y-1">
          <div v-if="brandError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 mb-2">{{ brandError }}</div>

          <div v-for="b in brands" :key="b.id"
            class="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-sidebar-bg group">
            <!-- View mode -->
            <template v-if="brandEditId !== b.id">
              <span class="flex-1 text-sm truncate">{{ b.name }}</span>
              <button @click="startEditBrand(b)"
                class="text-xs text-accent opacity-0 group-hover:opacity-100 hover:underline shrink-0">{{ t('productFormModal.rename') }}</button>
              <button v-if="role === 'superadmin'" @click="deleteBrand(b)"
                :disabled="brandDeleting === b.id"
                class="text-xs text-red-400 opacity-0 group-hover:opacity-100 hover:text-red-600 shrink-0 disabled:opacity-30">✕</button>
            </template>
            <!-- Edit mode -->
            <template v-else>
              <input v-model="brandEditName" type="text" @keyup.enter="saveEditBrand(b)" @keyup.escape="cancelEditBrand"
                class="flex-1 rounded border border-accent px-2 py-1 text-sm" autofocus />
              <button @click="saveEditBrand(b)" :disabled="brandSavingEdit || !brandEditName"
                class="text-xs text-emerald-600 hover:underline shrink-0 disabled:opacity-40">{{ t('common.save') }}</button>
              <button @click="cancelEditBrand" class="text-xs text-text-muted hover:text-text-primary shrink-0">✕</button>
            </template>
          </div>

          <div v-if="!brands.length" class="text-xs text-text-muted text-center py-3">{{ t('productFormModal.brand.noneYet') }}</div>
        </div>

        <!-- Add new -->
        <div class="px-4 py-3 border-t border-card-border shrink-0 space-y-2">
          <div class="text-xs font-medium text-text-secondary">{{ t('productFormModal.brand.addNew') }}</div>
          <div class="flex gap-2">
            <input v-model="brandName" type="text" :placeholder="t('productFormModal.brand.namePlaceholder')" @keyup.enter="saveBrand"
              class="flex-1 rounded-lg border border-card-border px-3 py-1.5 text-sm" />
            <button @click="saveBrand" :disabled="brandSaving || !brandName"
              class="btn-primary text-sm px-4 disabled:opacity-50">{{ brandSaving ? '…' : t('common.add') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Main modal -->
  <Teleport to="body">
    <div class="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">

        <!-- Header -->
        <div class="px-6 py-4 border-b border-card-border shrink-0">
          <div class="flex items-center justify-between">
            <h3 class="font-semibold text-lg">
              {{ mode === 'create' ? t('productFormModal.title.new') : t('productFormModal.title.edit') }}
            </h3>
            <button @click="emit('close')" class="text-text-muted hover:text-text-primary text-xl leading-none">✕</button>
          </div>

          <!-- Step indicator (create) -->
          <div v-if="mode === 'create'" class="flex items-center gap-1 mt-3">
            <template v-for="(label, i) in [t('productFormModal.steps.productInfo'), t('productFormModal.steps.variantOptions'), t('productFormModal.steps.setPrices')]" :key="i">
              <div class="flex items-center gap-1.5">
                <div class="w-6 h-6 rounded-full text-xs flex items-center justify-center font-semibold shrink-0"
                  :class="step === i+1 ? 'bg-accent text-white'
                        : step > i+1  ? 'bg-emerald-500 text-white'
                        :               'bg-gray-100 text-text-muted'">
                  {{ step > i+1 ? '✓' : i+1 }}
                </div>
                <span class="text-sm hidden sm:inline"
                  :class="step === i+1 ? 'font-medium text-text-primary' : 'text-text-muted'">
                  {{ label }}
                </span>
              </div>
              <div v-if="i < 2" class="flex-1 h-px bg-gray-200 mx-1 max-w-8" />
            </template>
          </div>

          <!-- Tab switcher (edit) -->
          <div v-else class="flex gap-1 mt-3">
            <button v-for="tabItem in [
              { key: 'info',        label: t('productFormModal.tabs.info') },
              { key: 'variants',    label: t('productFormModal.tabs.variants', { count: localVariants.length }) },
              ...(role !== 'superadmin' ? [{ key: 'print_areas', label: t('productFormModal.tabs.printAreas', { count: printAreas.length }) }] : []),
            ]" :key="tabItem.key"
              @click="editTab = tabItem.key"
              class="px-3 py-1.5 text-base rounded-lg transition"
              :class="editTab === tabItem.key
                ? 'bg-accent-light text-accent-dark font-medium'
                : 'text-text-secondary hover:text-text-primary hover:bg-sidebar-bg'">
              {{ tabItem.label }}
            </button>
          </div>
        </div>

        <!-- Scrollable body -->
        <div class="flex-1 overflow-y-auto">

          <!-- ── CREATE: Step 1 ─────────────────────────────────────────────── -->
          <div v-if="mode === 'create' && step === 1" class="p-6 space-y-4">
            <div v-if="saveErr" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ saveErr }}</div>

            <div class="grid grid-cols-2 gap-4">
              <div class="col-span-2">
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.productName') }}</label>
                <input v-model="form.name" type="text" class="input" />
              </div>

              <div>
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.productCode') }}</label>
                <input v-model="form.sku" type="text" :placeholder="t('productFormModal.fields.productCodePlaceholder')" class="input font-mono" />
              </div>

              <div>
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.badge') }}</label>
                <select v-model="form.badge" class="input">
                  <option value="">{{ t('productFormModal.fields.badgeNone') }}</option>
                  <option value="popular">{{ t('productFormModal.fields.badgePopular') }}</option>
                  <option value="new">{{ t('productFormModal.fields.badgeNew') }}</option>
                  <option value="bestseller">{{ t('productFormModal.fields.badgeBestseller') }}</option>
                </select>
              </div>

              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-sm text-text-secondary">{{ t('productFormModal.fields.category') }}</label>
                  <button @click="catModal = true" class="text-xs text-accent hover:underline">{{ t('productFormModal.manage') }}</button>
                </div>
                <select v-model="form.category" class="input">
                  <option value="">{{ t('productFormModal.fields.noneOption') }}</option>
                  <option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }}</option>
                </select>
              </div>

              <div>
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.subcategory') }}</label>
                <input v-model="form.subcategory" type="text" :placeholder="t('productFormModal.fields.subcategoryPlaceholder')" class="input" />
              </div>

              <div>
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.age') }}</label>
                <input v-model="form.age" type="text" :placeholder="t('productFormModal.fields.agePlaceholder')" class="input" />
              </div>

              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-sm text-text-secondary">{{ t('productFormModal.fields.brand') }}</label>
                  <button @click="brandModal = true" class="text-xs text-accent hover:underline">{{ t('productFormModal.manage') }}</button>
                </div>
                <select v-model="form.brand" class="input">
                  <option value="">{{ t('productFormModal.fields.noneOption') }}</option>
                  <option v-for="b in brands" :key="b.id" :value="b.id">{{ b.name }}</option>
                </select>
              </div>

              <div v-if="role === 'superadmin'">
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.basePrice') }}</label>
                <input v-model="form.base_price" type="number" step="0.01" min="0" class="input" />
              </div>

              <div class="col-span-2">
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.description') }}</label>
                <textarea v-model="form.description" rows="2" class="input resize-none" />
              </div>

              <div class="col-span-2">
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.productImage') }}</label>
                <div v-if="imagePreview" class="relative inline-block mb-2">
                  <img :src="imagePreview" alt="preview" class="h-24 w-24 object-cover rounded-lg border border-card-border" />
                  <button @click="removeImage"
                    class="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white text-xs flex items-center justify-center hover:bg-red-600">✕</button>
                </div>
                <label class="flex cursor-pointer">
                  <div class="flex-1 rounded-lg border border-dashed border-card-border px-3 py-2.5 text-sm text-text-muted hover:border-accent hover:text-accent transition text-center">
                    {{ imageFile ? imageFile.name : (imagePreview ? t('productFormModal.fields.changeImage') : t('productFormModal.fields.clickToUpload')) }}
                  </div>
                  <input type="file" accept="image/*" class="hidden" @change="onImageChange" />
                </label>
              </div>

              <div class="col-span-2">
                <label class="flex items-center gap-2 text-sm cursor-pointer select-none">
                  <input type="checkbox" v-model="form.is_active" class="accent-accent" />
                  {{ t('productFormModal.fields.active') }}
                </label>
              </div>
            </div>
          </div>

          <!-- ── CREATE: Step 2 — Variant dimensions ────────────────────────── -->
          <div v-if="mode === 'create' && step === 2" class="p-6 space-y-5">

            <div>
              <label class="text-sm text-text-secondary block mb-2">{{ t('productFormModal.step2.numVariationTypes') }}</label>
              <div class="flex flex-wrap gap-4">
                <label v-for="n in [0, 1, 2]" :key="n" class="flex items-center gap-2 cursor-pointer">
                  <input type="radio" v-model="numDims" :value="n" class="accent-accent" />
                  <span class="text-sm">
                    {{ n === 0 ? t('productFormModal.step2.optionNone') : n === 1 ? t('productFormModal.step2.option1') : t('productFormModal.step2.option2') }}
                  </span>
                </label>
              </div>
            </div>

            <!-- Dimension 1 -->
            <div v-if="numDims >= 1" class="p-4 rounded-xl border border-card-border space-y-3">
              <div class="flex items-center gap-3">
                <span class="text-xs text-text-secondary w-28 shrink-0">{{ t('productFormModal.step2.variation1Name') }}</span>
                <input v-model="dims[0].label" type="text" :placeholder="t('productFormModal.step2.sizePlaceholder')"
                  class="w-40 rounded-lg border border-card-border px-3 py-1.5 text-sm" />
              </div>
              <div class="flex items-center gap-2">
                <span class="text-xs text-text-secondary w-28 shrink-0">{{ t('productFormModal.step2.addOptions') }}</span>
                <input v-model="dims[0].input" type="text" :placeholder="t('productFormModal.step2.sizeOptionsPlaceholder')"
                  @keydown.enter.prevent="addOption(0)"
                  class="flex-1 rounded-lg border border-card-border px-3 py-1.5 text-sm" />
                <button @click="addOption(0)" class="btn-secondary text-xs py-1.5 px-3">{{ t('common.add') }}</button>
              </div>
              <div class="flex flex-wrap gap-1.5 min-h-[28px]">
                <span v-for="(opt, i) in dims[0].options" :key="i"
                  class="flex items-center gap-1 bg-accent-light text-accent-dark text-xs rounded-full px-2.5 py-1 font-medium">
                  {{ opt }}
                  <button @click="removeOption(0, i)" class="hover:text-red-600 ml-0.5 leading-none">×</button>
                </span>
                <span v-if="!dims[0].options.length" class="text-xs text-text-muted self-center">{{ t('productFormModal.step2.noOptionsYet') }}</span>
              </div>
              <div class="text-xs text-text-muted">{{ dims[0].options.length }} / 50</div>
            </div>

            <!-- Dimension 2 -->
            <div v-if="numDims >= 2" class="p-4 rounded-xl border border-card-border space-y-3">
              <div class="flex items-center gap-3">
                <span class="text-xs text-text-secondary w-28 shrink-0">{{ t('productFormModal.step2.variation2Name') }}</span>
                <input v-model="dims[1].label" type="text" :placeholder="t('productFormModal.step2.colorPlaceholder')"
                  class="w-40 rounded-lg border border-card-border px-3 py-1.5 text-sm" />
              </div>
              <div class="flex items-center gap-2">
                <span class="text-xs text-text-secondary w-28 shrink-0">{{ t('productFormModal.step2.addOptions') }}</span>
                <input v-model="dims[1].input" type="text" :placeholder="t('productFormModal.step2.colorOptionsPlaceholder')"
                  @keydown.enter.prevent="addOption(1)"
                  class="flex-1 rounded-lg border border-card-border px-3 py-1.5 text-sm" />
                <button @click="addOption(1)" class="btn-secondary text-xs py-1.5 px-3">{{ t('common.add') }}</button>
              </div>
              <div class="flex flex-wrap gap-1.5 min-h-[28px]">
                <span v-for="(opt, i) in dims[1].options" :key="i"
                  class="flex items-center gap-1 bg-accent-light text-accent-dark text-xs rounded-full px-2.5 py-1 font-medium">
                  {{ opt }}
                  <button @click="removeOption(1, i)" class="hover:text-red-600 ml-0.5 leading-none">×</button>
                </span>
                <span v-if="!dims[1].options.length" class="text-xs text-text-muted self-center">{{ t('productFormModal.step2.noOptionsYet') }}</span>
              </div>
              <div class="text-xs text-text-muted">{{ dims[1].options.length }} / 50</div>
            </div>

            <div class="text-sm text-center text-text-secondary">
              <span class="font-semibold text-text-primary">{{ comboCount }}</span>
              {{ comboCount !== 1 ? t('productFormModal.step2.variantsWillBeGenerated') : t('productFormModal.step2.variantWillBeGenerated') }}
            </div>
          </div>

          <!-- ── CREATE: Step 3 — Price table ───────────────────────────────── -->
          <div v-if="mode === 'create' && step === 3" class="p-6 space-y-4">
            <div v-if="saveErr" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ saveErr }}</div>

            <!-- Package Dimensions (PC role only) -->
            <div v-if="role !== 'superadmin'"
              class="flex flex-wrap items-center gap-3 px-4 py-3 bg-blue-50 rounded-xl border border-blue-100">
              <span class="text-xs font-medium text-text-secondary shrink-0">{{ t('productFormModal.step3.packageDims') }}</span>
              <div class="flex items-center gap-1">
                <span class="text-[11px] text-text-muted">L</span>
                <input v-model="globalDims.l" type="number" step="0.1" min="0" placeholder="12"
                  class="w-14 rounded-lg border border-card-border px-2 py-1 text-sm" />
              </div>
              <div class="flex items-center gap-1">
                <span class="text-[11px] text-text-muted">W</span>
                <input v-model="globalDims.w" type="number" step="0.1" min="0" placeholder="10"
                  class="w-14 rounded-lg border border-card-border px-2 py-1 text-sm" />
              </div>
              <div class="flex items-center gap-1">
                <span class="text-[11px] text-text-muted">H</span>
                <input v-model="globalDims.h" type="number" step="0.1" min="0" placeholder="2"
                  class="w-14 rounded-lg border border-card-border px-2 py-1 text-sm" />
              </div>
              <div class="flex items-center gap-1">
                <span class="text-[11px] text-text-muted">+H"</span>
                <input v-model="globalDims.h_per" type="number" step="0.1" min="0" placeholder="0"
                  class="w-14 rounded-lg border border-card-border px-2 py-1 text-sm" />
              </div>
              <div class="flex items-center gap-1">
                <span class="text-[11px] text-text-muted">{{ t('productFormModal.step3.per') }}</span>
                <input v-model.number="globalDims.h_step" type="number" step="1" min="1" placeholder="1"
                  class="w-12 rounded-lg border border-card-border px-2 py-1 text-sm" />
                <span class="text-[11px] text-text-muted">{{ t('productFormModal.step3.items') }}</span>
              </div>
              <label class="flex items-center gap-1.5 text-xs text-text-secondary cursor-pointer">
                <input type="checkbox" v-model="globalDims.stackable" class="accent-accent" />
                {{ t('productFormModal.fields.stackable') }}
              </label>
              <span class="text-[11px] text-text-muted ml-auto">{{ t('productFormModal.step3.appliedToAllVariants') }}</span>
            </div>

            <!-- Bulk bar -->
            <div class="flex flex-wrap items-center gap-3 px-4 py-3 bg-sidebar-bg rounded-xl border border-card-border">
              <span class="text-xs font-medium text-text-secondary shrink-0">{{ t('productFormModal.step3.bulkSetSelected') }}</span>
              <div class="flex items-center gap-1.5">
                <span class="text-xs text-text-muted">{{ t('productFormModal.step3.priceDollar') }}</span>
                <input v-model="bulkPrice" type="number" step="0.01" min="0" placeholder="0.00"
                  class="w-24 rounded-lg border border-card-border px-2 py-1 text-sm" />
              </div>
              <div class="flex items-center gap-1.5">
                <span class="text-xs text-text-muted">{{ t('productFormModal.step3.weightOz') }}</span>
                <input v-model="bulkWeight" type="number" step="0.01" min="0" placeholder="0"
                  class="w-20 rounded-lg border border-card-border px-2 py-1 text-sm" />
              </div>
              <button @click="applyBulk" class="btn-primary text-xs py-1.5 px-3 shrink-0">{{ t('productFormModal.step3.apply') }}</button>
            </div>

            <!-- Table -->
            <div class="rounded-xl border border-card-border overflow-hidden">
              <table class="w-full text-sm">
                <thead class="bg-sidebar-bg text-xs text-text-secondary">
                  <tr>
                    <th class="px-3 py-2 w-8">
                      <input type="checkbox" :checked="allSelected" @change="toggleAll" class="accent-accent" />
                    </th>
                    <th v-if="numDims >= 1" class="text-left px-3 py-2">{{ v1Label }}</th>
                    <th v-if="numDims >= 2" class="text-left px-3 py-2">{{ v2Label }}</th>
                    <th class="text-left px-3 py-2">{{ priceLabel }} *</th>
                    <th class="text-left px-3 py-2">{{ t('productFormModal.step3.weightOzHeader') }}</th>
                    <th v-if="isColorAxis" class="text-center px-3 py-2">{{ t('productFormModal.step3.darkQuestion') }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-card-border">
                  <tr v-for="(row, i) in rows" :key="i"
                    class="transition"
                    :class="row.selected ? 'hover:bg-sidebar-bg/40' : 'opacity-40'">
                    <td class="px-3 py-1.5">
                      <input type="checkbox" v-model="row.selected" class="accent-accent" />
                    </td>
                    <td v-if="numDims >= 1" class="px-3 py-1.5 font-medium">{{ row.opt1 || '—' }}</td>
                    <td v-if="numDims >= 2" class="px-3 py-1.5">{{ row.opt2 || '—' }}</td>
                    <td class="px-2 py-1.5">
                      <input v-model="row.price" type="number" step="0.01" min="0" placeholder="0.00"
                        class="w-24 rounded-lg border border-card-border px-2 py-1 text-sm" />
                    </td>
                    <td class="px-2 py-1.5">
                      <input v-model="row.weight" type="number" step="0.01" min="0" placeholder="0"
                        class="w-20 rounded-lg border border-card-border px-2 py-1 text-sm" />
                    </td>
                    <td v-if="isColorAxis" class="px-3 py-1.5 text-center">
                      <input type="checkbox" v-model="row.is_dark" class="accent-accent" />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="text-xs text-text-muted text-right">
              {{ t('productFormModal.step3.variantsSelectedCount', { selected: rows.filter(r => r.selected).length, total: rows.length }) }}
            </div>
          </div>

          <!-- ── EDIT: Info tab ──────────────────────────────────────────────── -->
          <div v-if="mode === 'edit' && editTab === 'info'" class="p-6 space-y-4">
            <div v-if="saveErr" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ saveErr }}</div>

            <div class="grid grid-cols-2 gap-4">
              <div class="col-span-2">
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.productName') }}</label>
                <input v-model="form.name" type="text" class="input" />
              </div>
              <div>
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.productCode') }}</label>
                <input v-model="form.sku" type="text" :placeholder="t('productFormModal.fields.productCodePlaceholder')" class="input font-mono" />
              </div>
              <div>
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.badge') }}</label>
                <select v-model="form.badge" class="input">
                  <option value="">{{ t('productFormModal.fields.badgeNone') }}</option>
                  <option value="popular">{{ t('productFormModal.fields.badgePopular') }}</option>
                  <option value="new">{{ t('productFormModal.fields.badgeNew') }}</option>
                  <option value="bestseller">{{ t('productFormModal.fields.badgeBestseller') }}</option>
                </select>
              </div>
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-sm text-text-secondary">{{ t('productFormModal.fields.category') }}</label>
                  <button @click="catModal = true" class="text-xs text-accent hover:underline">{{ t('productFormModal.manage') }}</button>
                </div>
                <select v-model="form.category" class="input">
                  <option value="">{{ t('productFormModal.fields.noneOption') }}</option>
                  <option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }}</option>
                </select>
              </div>
              <div>
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.subcategory') }}</label>
                <input v-model="form.subcategory" type="text" :placeholder="t('productFormModal.fields.subcategoryPlaceholder')" class="input" />
              </div>
              <div>
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.age') }}</label>
                <input v-model="form.age" type="text" :placeholder="t('productFormModal.fields.agePlaceholder')" class="input" />
              </div>
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-sm text-text-secondary">{{ t('productFormModal.fields.brand') }}</label>
                  <button @click="brandModal = true" class="text-xs text-accent hover:underline">{{ t('productFormModal.manage') }}</button>
                </div>
                <select v-model="form.brand" class="input">
                  <option value="">{{ t('productFormModal.fields.noneOption') }}</option>
                  <option v-for="b in brands" :key="b.id" :value="b.id">{{ b.name }}</option>
                </select>
              </div>
              <div v-if="role === 'superadmin'">
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.basePrice') }}</label>
                <input v-model="form.base_price" type="number" step="0.01" min="0" class="input" />
              </div>
              <div class="col-span-2">
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.variantTypeLabels') }}</label>
                <div class="flex gap-3">
                  <input v-model="dims[0].label" type="text" :placeholder="t('productFormModal.fields.variant1Placeholder')"
                    class="flex-1 rounded-lg border border-card-border px-3 py-2 text-sm" />
                  <input v-model="dims[1].label" type="text" :placeholder="t('productFormModal.fields.variant2Placeholder')"
                    class="flex-1 rounded-lg border border-card-border px-3 py-2 text-sm" />
                </div>
              </div>
              <div class="col-span-2">
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.description') }}</label>
                <textarea v-model="form.description" rows="2" class="input resize-none" />
              </div>
              <div class="col-span-2">
                <label class="text-sm text-text-secondary block mb-1">{{ t('productFormModal.fields.productImage') }}</label>
                <div v-if="imagePreview" class="relative inline-block mb-2">
                  <img :src="imagePreview" alt="preview" class="h-24 w-24 object-cover rounded-lg border border-card-border" />
                  <button @click="removeImage"
                    class="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white text-xs flex items-center justify-center hover:bg-red-600">✕</button>
                </div>
                <label class="flex cursor-pointer">
                  <div class="flex-1 rounded-lg border border-dashed border-card-border px-3 py-2.5 text-sm text-text-muted hover:border-accent hover:text-accent transition text-center">
                    {{ imageFile ? imageFile.name : (imagePreview ? t('productFormModal.fields.changeImage') : t('productFormModal.fields.clickToUpload')) }}
                  </div>
                  <input type="file" accept="image/*" class="hidden" @change="onImageChange" />
                </label>
              </div>
              <div class="col-span-2 flex gap-6">
                <label class="flex items-center gap-2 text-sm cursor-pointer select-none">
                  <input type="checkbox" v-model="form.is_active" class="accent-accent" />
                  {{ t('productFormModal.fields.active') }}
                </label>
                <label v-if="role !== 'superadmin'" class="flex items-center gap-2 text-sm cursor-pointer select-none"
                  :title="t('productFormModal.fields.stackableTooltip')">
                  <input type="checkbox" v-model="form.is_stackable" class="accent-accent" />
                  {{ t('productFormModal.fields.stackable') }}
                </label>
                <label v-if="role !== 'superadmin'" class="flex items-center gap-2 text-sm cursor-pointer select-none"
                  :title="t('productFormModal.fields.mediaMailTooltip')">
                  <input type="checkbox" v-model="form.is_media_mail_eligible" class="accent-accent" />
                  {{ t('productFormModal.fields.mediaMailEligible') }}
                </label>
              </div>
            </div>
          </div>

          <!-- ── EDIT: Variants tab ──────────────────────────────────────────── -->
          <div v-if="mode === 'edit' && editTab === 'variants'" class="p-6 space-y-4">
            <div v-if="varErr" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ varErr }}</div>

            <!-- Bulk action bar (PC only) — appears when rows are selected -->
            <template v-if="role !== 'superadmin' && selectedCount > 0">
              <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 bg-sidebar-bg rounded-xl border border-card-border">
                <span class="text-xs font-medium text-text-secondary shrink-0">{{ t('productFormModal.variantsTab.selectedCount', { count: selectedCount }) }}</span>

                <div class="flex items-center gap-1.5">
                  <span class="text-xs text-text-muted">{{ t('productFormModal.step3.priceDollar') }}</span>
                  <input v-model="bulkEditPrice" type="number" step="0.01" min="0" placeholder="0.00"
                    class="w-20 rounded-lg border border-card-border px-2 py-1 text-sm bg-white" />
                  <button @click="applyBulkPrice" :disabled="!bulkEditPrice"
                    class="text-xs text-accent hover:underline disabled:opacity-40">{{ t('productFormModal.variantsTab.set') }}</button>
                </div>

                <div class="flex items-center gap-1.5">
                  <span class="text-xs text-text-muted">{{ t('productFormModal.step3.weightOz') }}</span>
                  <input v-model="bulkEditWeight" type="number" step="0.01" min="0" placeholder="0"
                    class="w-16 rounded-lg border border-card-border px-2 py-1 text-sm bg-white" />
                  <button @click="applyBulkWeight" :disabled="!bulkEditWeight"
                    class="text-xs text-accent hover:underline disabled:opacity-40">{{ t('productFormModal.variantsTab.set') }}</button>
                </div>

                <div class="flex items-center gap-1.5">
                  <span class="text-xs text-text-muted">{{ t('productFormModal.variantsTab.visibility') }}</span>
                  <button @click="applyBulkActive(true)"
                    class="text-xs px-2 py-0.5 rounded-lg border border-emerald-200 text-emerald-600 hover:bg-emerald-50 transition">{{ t('productFormModal.variantsTab.show') }}</button>
                  <button @click="applyBulkActive(false)"
                    class="text-xs px-2 py-0.5 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 transition">{{ t('productFormModal.variantsTab.hide') }}</button>
                </div>
              </div>
            </template>

            <!-- Color Settings — two-card layout: Dark | Light.
                 Clicking a color chip moves it to the other card. -->
            <div v-if="isColorAxis && uniqueColors.length" class="rounded-xl border border-card-border overflow-hidden">
              <div class="px-4 py-2 bg-sidebar-bg border-b border-card-border flex items-center justify-between">
                <span class="text-xs font-semibold text-text-muted uppercase tracking-wide">{{ t('productFormModal.variantsTab.colorSettingsHeader') }}</span>
                <span class="text-xs text-text-muted">{{ t('productFormModal.variantsTab.clickToMove') }}</span>
              </div>
              <div class="grid grid-cols-2 divide-x divide-card-border">

                <!-- Dark Colors card -->
                <div class="p-3 space-y-2">
                  <div class="flex items-center gap-2">
                    <span class="w-3 h-3 rounded-full bg-gray-800 border border-gray-600 shrink-0"></span>
                    <span class="text-xs font-semibold text-text-secondary">{{ t('productFormModal.variantsTab.darkColors') }}</span>
                    <span class="ml-auto text-xs text-text-muted tabular-nums">{{ uniqueColors.filter(c => c.is_dark).length }}</span>
                  </div>
                  <div class="flex flex-wrap gap-1.5 min-h-[32px]">
                    <button v-for="c in uniqueColors.filter(c => c.is_dark)" :key="c.name"
                      type="button"
                      @click="setColorDark(c.name, false)"
                      :title="t('productFormModal.variantsTab.moveToLight')"
                      class="group flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full border border-card-border bg-white hover:border-orange-300 hover:bg-orange-50 transition-colors text-xs cursor-pointer">
                      <span class="w-3 h-3 rounded-full border border-gray-300 shrink-0"
                        :style="c.hex ? `background-color:${c.hex}` : 'background:#9ca3af'"></span>
                      <span class="text-text-primary">{{ c.name }}</span>
                      <span class="text-gray-300 group-hover:text-orange-400 transition-colors text-[9px] leading-none">→</span>
                    </button>
                    <span v-if="!uniqueColors.filter(c => c.is_dark).length"
                      class="text-xs text-text-muted italic self-center">{{ t('productFormModal.variantsTab.noneAssigned') }}</span>
                  </div>
                </div>

                <!-- Light Colors card -->
                <div class="p-3 space-y-2">
                  <div class="flex items-center gap-2">
                    <span class="w-3 h-3 rounded-full bg-white border border-gray-300 shrink-0"></span>
                    <span class="text-xs font-semibold text-text-secondary">{{ t('productFormModal.variantsTab.lightColors') }}</span>
                    <span class="ml-auto text-xs text-text-muted tabular-nums">{{ uniqueColors.filter(c => !c.is_dark).length }}</span>
                  </div>
                  <div class="flex flex-wrap gap-1.5 min-h-[32px]">
                    <button v-for="c in uniqueColors.filter(c => !c.is_dark)" :key="c.name"
                      type="button"
                      @click="setColorDark(c.name, true)"
                      :title="t('productFormModal.variantsTab.moveToDark')"
                      class="group flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-full border border-card-border bg-white hover:border-blue-300 hover:bg-blue-50 transition-colors text-xs cursor-pointer">
                      <span class="text-gray-300 group-hover:text-blue-400 transition-colors text-[9px] leading-none">←</span>
                      <span class="w-3 h-3 rounded-full border border-gray-300 shrink-0"
                        :style="c.hex ? `background-color:${c.hex}` : 'background:#9ca3af'"></span>
                      <span class="text-text-primary">{{ c.name }}</span>
                    </button>
                    <span v-if="!uniqueColors.filter(c => !c.is_dark).length"
                      class="text-xs text-text-muted italic self-center">{{ t('productFormModal.variantsTab.noneAssigned') }}</span>
                  </div>
                </div>

              </div>
            </div>

            <!-- Package Dimensions — per size, shared across colors -->
            <div v-if="role !== 'superadmin' && sizeDimsList.length" class="rounded-xl border border-card-border overflow-hidden">
              <div class="px-4 py-2 bg-sidebar-bg border-b border-card-border flex items-center justify-between">
                <span class="text-xs font-semibold text-text-muted uppercase tracking-wide">{{ t('productFormModal.variantsTab.packageDimensionsHeader', { label: v1Label }) }}</span>
                <button @click="saveAllSizeDims" :disabled="sizeDimsSaving"
                  class="btn-primary text-xs py-1 px-3 disabled:opacity-50">
                  {{ sizeDimsSaving ? t('common.saving') : t('common.save') }}
                </button>
              </div>
              <div v-if="sizeDimsErr" class="px-4 py-2 text-xs text-red-600">{{ sizeDimsErr }}</div>
              <table class="w-full text-sm">
                <thead class="bg-sidebar-bg text-xs text-text-secondary">
                  <tr>
                    <th class="text-left px-3 py-2">{{ v1Label }}</th>
                    <th class="text-center px-2 py-2">L"</th>
                    <th class="text-center px-2 py-2">W"</th>
                    <th class="text-center px-2 py-2">{{ t('productFormModal.variantsTab.heightHeader') }}</th>
                    <th class="text-center px-2 py-2">+H"</th>
                    <th class="text-center px-2 py-2">{{ t('productFormModal.variantsTab.perItemsHeader') }}</th>
                    <th class="px-3 py-2"></th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-card-border">
                  <template v-for="row in sizeDimsList" :key="row.size">
                    <tr class="hover:bg-sidebar-bg/40">
                      <td class="px-3 py-1.5 font-medium">{{ row.size || '—' }}</td>
                      <td class="px-1.5 py-1">
                        <input v-model="row.dim_length_in" type="number" step="0.1" min="0" placeholder="12"
                          class="w-16 rounded border border-card-border px-2 py-1 text-sm text-center" />
                      </td>
                      <td class="px-1.5 py-1">
                        <input v-model="row.dim_width_in" type="number" step="0.1" min="0" placeholder="10"
                          class="w-16 rounded border border-card-border px-2 py-1 text-sm text-center" />
                      </td>
                      <td class="px-1.5 py-1">
                        <input v-model="row.dim_height_base_in" type="number" step="0.1" min="0" placeholder="2"
                          class="w-16 rounded border border-card-border px-2 py-1 text-sm text-center" />
                      </td>
                      <td class="px-1.5 py-1">
                        <input v-model="row.dim_height_per_unit_in" type="number" step="0.05" min="0" placeholder="0"
                          class="w-16 rounded border border-card-border px-2 py-1 text-sm text-center" />
                      </td>
                      <td class="px-1.5 py-1">
                        <input v-model.number="row.dim_height_step" type="number" step="1" min="1" placeholder="1"
                          class="w-14 rounded border border-card-border px-2 py-1 text-sm text-center" />
                      </td>
                      <td class="px-3 py-1.5 text-right">
                        <button @click="toggleSizeDimsRules(row)" class="text-xs text-accent hover:underline">
                          {{ sizeDimsEditRow === row.size ? t('productFormModal.variantsTab.hideRules') : t('productFormModal.variantsTab.qtyRules') }}
                        </button>
                      </td>
                    </tr>
                    <!-- Quantity-based rules -->
                    <tr v-if="sizeDimsEditRow === row.size" class="bg-blue-50/60">
                      <td colspan="7" class="px-4 py-3 space-y-2">
                        <div class="flex items-center justify-between">
                          <span class="text-xs font-medium text-text-secondary">{{ t('productFormModal.variantsTab.qtyRulesHeader', { size: row.size }) }}</span>
                          <button
                            @click="newRuleForm = newRuleForm ? null : { qty_min: 1, qty_max: '', length_in: '', width_in: '', height_in: '' }"
                            class="text-xs text-accent hover:underline">
                            {{ newRuleForm ? t('common.cancel') : t('productFormModal.variantsTab.addRule') }}
                          </button>
                        </div>

                        <div v-if="row.id && dimRulesMap[row.id]?.length" class="flex flex-wrap gap-1.5">
                          <div v-for="rule in dimRulesMap[row.id]" :key="rule.id"
                            class="flex items-center gap-2 text-xs bg-white rounded-lg border border-blue-100 px-2.5 py-1">
                            <span class="text-text-muted">{{ t('productFormModal.variantsTab.qtyRange', { min: rule.qty_min, max: rule.qty_max ?? '∞' }) }}</span>
                            <span class="font-medium">{{ rule.length_in }}×{{ rule.width_in }}×{{ rule.height_in }}"</span>
                            <button @click="deleteDimRule(row.id, rule.id)" class="text-red-400 hover:text-red-600 leading-none">✕</button>
                          </div>
                        </div>
                        <div v-else-if="!row.id || dimRulesMap[row.id] !== undefined"
                          class="text-xs text-text-muted">{{ t('productFormModal.variantsTab.noQtyRules') }}</div>
                        <div v-else class="text-xs text-text-muted animate-pulse">{{ t('common.loading') }}</div>

                        <div v-if="newRuleForm" class="flex flex-wrap gap-2 items-end p-2 bg-white rounded-lg border border-card-border">
                          <div>
                            <label class="text-[10px] text-text-muted block mb-0.5">{{ t('productFormModal.variantsTab.qtyMin') }}</label>
                            <input v-model.number="newRuleForm.qty_min" type="number" min="1"
                              class="w-14 rounded border border-card-border px-2 py-1 text-sm" />
                          </div>
                          <div>
                            <label class="text-[10px] text-text-muted block mb-0.5">{{ t('productFormModal.variantsTab.qtyMaxPlaceholder') }}</label>
                            <input v-model.number="newRuleForm.qty_max" type="number" min="1" placeholder="∞"
                              class="w-20 rounded border border-card-border px-2 py-1 text-sm" />
                          </div>
                          <div>
                            <label class="text-[10px] text-text-muted block mb-0.5">L"</label>
                            <input v-model="newRuleForm.length_in" type="number" step="0.1" min="0"
                              class="w-14 rounded border border-card-border px-2 py-1 text-sm" />
                          </div>
                          <div>
                            <label class="text-[10px] text-text-muted block mb-0.5">W"</label>
                            <input v-model="newRuleForm.width_in" type="number" step="0.1" min="0"
                              class="w-14 rounded border border-card-border px-2 py-1 text-sm" />
                          </div>
                          <div>
                            <label class="text-[10px] text-text-muted block mb-0.5">H"</label>
                            <input v-model="newRuleForm.height_in" type="number" step="0.1" min="0"
                              class="w-14 rounded border border-card-border px-2 py-1 text-sm" />
                          </div>
                          <button @click="addDimRule(row)" :disabled="savingRule"
                            class="btn-primary text-xs py-1 px-3 disabled:opacity-50">
                            {{ savingRule ? '…' : t('common.add') }}
                          </button>
                        </div>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>

            <!-- Search / filter -->
            <div class="flex items-center gap-2">
              <div class="relative flex-1">
                <svg class="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-text-muted pointer-events-none"
                  viewBox="0 0 20 20" fill="currentColor">
                  <path fill-rule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clip-rule="evenodd"/>
                </svg>
                <input v-model="varSearch" type="text" :placeholder="t('productFormModal.variantsTab.filterPlaceholder')"
                  class="w-full rounded-lg border border-card-border pl-8 pr-3 py-1.5 text-sm" />
              </div>
              <button v-if="varSearch" @click="varSearch = ''"
                class="text-xs text-text-muted hover:text-text-primary px-2 py-1.5 rounded-lg border border-card-border">
                {{ t('productFormModal.variantsTab.clear') }}
              </button>
              <span v-if="varSearch" class="text-xs text-text-muted shrink-0">
                {{ sortedVariants.length }} / {{ existingVariants.length }}
              </span>
            </div>

            <div v-if="varLoad" class="space-y-2">
              <div v-for="i in 5" :key="i" class="h-10 rounded-lg animate-pulse bg-gray-100" />
            </div>

            <div v-else>
              <!-- Existing variants table -->
              <div v-if="localVariants.length" class="rounded-xl border border-card-border overflow-hidden">
                <table class="w-full text-sm">
                  <thead class="bg-sidebar-bg text-xs text-text-secondary">
                    <tr>
                      <th v-if="role !== 'superadmin'" class="px-3 py-2 w-8">
                        <input type="checkbox" :checked="allVarsSelected" @change="toggleAllVars" class="accent-accent" />
                      </th>
                      <th class="text-left px-3 py-2">{{ v1Label }}</th>
                      <th class="text-left px-3 py-2">{{ v2Label }}</th>
                      <th class="text-right px-3 py-2">{{ t('productFormModal.variantsTab.priceHeader') }}</th>
                      <th class="text-right px-3 py-2">{{ t('productFormModal.variantsTab.weightHeader') }}</th>
                      <th v-if="isColorAxis" class="text-center px-3 py-2">{{ t('productFormModal.variantsTab.darkHeader') }}</th>
                      <th class="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-card-border">
                    <template v-for="v in sortedVariants" :key="v.id">
                      <!-- View row -->
                      <tr v-if="editVid !== v.id"
                        :class="[
                          'hover:bg-sidebar-bg/40',
                          !v.is_active && role !== 'superadmin' ? 'opacity-50' : '',
                        ]">
                        <td v-if="role !== 'superadmin'" class="px-3 py-2">
                          <input type="checkbox" :checked="varSel[v.id]"
                            @change="varSel = { ...varSel, [v.id]: !varSel[v.id] }" class="accent-accent" />
                        </td>
                        <td class="px-3 py-2 font-medium">{{ v.size || '—' }}</td>
                        <td class="px-3 py-2 text-text-secondary">{{ v.color || '—' }}</td>
                        <td class="px-3 py-2 text-right">${{ Number(role === 'superadmin' ? (v.price ?? v.cost) : v.cost).toFixed(2) }}</td>
                        <td class="px-3 py-2 text-right text-text-secondary">
                          {{ v.weight_oz ? v.weight_oz + ' oz' : '—' }}
                        </td>
                        <td v-if="isColorAxis" class="px-3 py-2 text-center text-xs" :class="v.color ? (v.is_dark ? 'text-text-primary' : 'text-text-muted') : 'text-text-muted'">{{ v.color ? (v.is_dark ? t('productFormModal.variantsTab.darkHeader') : t('productFormModal.variantsTab.light')) : '—' }}</td>
                        <td class="px-3 py-2">
                          <div class="flex gap-2 justify-end items-center">
                            <button v-if="role !== 'superadmin'" @click="toggleActive(v)"
                              class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none"
                              :class="v.is_active ? 'bg-emerald-500' : 'bg-gray-200'">
                              <span class="pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transition duration-200 ease-in-out"
                                :class="v.is_active ? 'translate-x-4' : 'translate-x-0'" />
                            </button>
                            <button @click="startEditV(v)" class="text-xs text-accent hover:underline">{{ t('common.edit') }}</button>
                            <button @click="deleteV(v)" class="text-xs text-red-500 hover:text-red-700">{{ t('common.remove') }}</button>
                          </div>
                        </td>
                      </tr>
                      <!-- Inline edit row -->
                      <tr v-else class="bg-accent-light/20">
                        <td v-if="role !== 'superadmin'" class="px-3 py-1.5"></td>
                        <td class="px-3 py-1.5 font-medium text-text-muted">{{ v.size || '—' }}</td>
                        <td class="px-3 py-1.5 text-text-muted">{{ v.color || '—' }}</td>
                        <td class="px-2 py-1.5">
                          <input v-model="editVData.price" type="number" step="0.01" min="0"
                            class="w-24 rounded border border-card-border px-2 py-1 text-sm" />
                        </td>
                        <td class="px-2 py-1.5">
                          <input v-model="editVData.weight" type="number" step="0.01" min="0"
                            class="w-20 rounded border border-card-border px-2 py-1 text-sm" />
                        </td>
                        <td v-if="isColorAxis" class="px-3 py-1.5 text-center text-xs" :class="v.color ? (v.is_dark ? 'text-text-primary' : 'text-text-muted') : 'text-text-muted'">
                          {{ v.color ? (v.is_dark ? t('productFormModal.variantsTab.darkHeader') : t('productFormModal.variantsTab.light')) : '—' }}
                        </td>
                        <td class="px-3 py-1.5">
                          <div class="flex gap-2 justify-end">
                            <button @click="saveEditV(v)"
                              class="text-xs text-emerald-600 hover:underline">{{ t('common.save') }}</button>
                            <button @click="cancelEditV" class="text-xs text-text-muted hover:text-text-primary">{{ t('common.cancel') }}</button>
                          </div>
                        </td>
                      </tr>
                    </template>
                  </tbody>
                </table>
              </div>
              <div v-else-if="!varLoad" class="text-sm text-center text-text-muted py-8">{{ t('productFormModal.variantsTab.noVariantsYet') }}</div>

              <!-- Add variant section -->
              <div class="mt-3 space-y-2">
                <!-- Step 1: mode menu -->
                <template v-if="!addVMode">
                  <div v-if="showAddMenu" class="p-3 rounded-xl border border-card-border space-y-2">
                    <div class="text-xs text-text-muted">
                      {{ t('productFormModal.variantsTab.addingHelpText', { v1: v1Label, v2: v2Label }) }}
                    </div>
                    <div class="flex gap-2">
                      <button @click="selectAddMode('v2')" class="flex-1 btn-secondary text-sm py-2">
                        {{ t('productFormModal.variantsTab.newOption', { label: v2Label }) }}
                      </button>
                      <button @click="selectAddMode('v1')" class="flex-1 btn-secondary text-sm py-2">
                        {{ t('productFormModal.variantsTab.newOption', { label: v1Label }) }}
                      </button>
                      <button @click="showAddMenu = false"
                        class="text-xs text-text-muted hover:text-text-primary px-3">{{ t('common.cancel') }}</button>
                    </div>
                  </div>
                  <button v-else @click="startAddV" class="btn-secondary text-sm w-full">{{ t('productFormModal.variantsTab.addVariantBtn') }}</button>
                </template>

                <!-- Step 2: add form -->
                <div v-if="addVMode && newVData" class="p-4 rounded-xl border border-card-border space-y-3">
                  <div class="text-xs font-medium text-text-secondary">
                    {{ t('productFormModal.variantsTab.addNewLabel', { label: addVMode === 'v2' ? v2Label : v1Label }) }}
                    <span class="text-text-muted font-normal ml-1">
                      {{ t('productFormModal.variantsTab.willCreateCount', { count: addVMode === 'v2'
                        ? ([...new Set(localVariants.map(v => v.size))].length || 1)
                        : ([...new Set(localVariants.map(v => v.color))].length || 1)
                      }) }}
                    </span>
                  </div>
                  <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div class="col-span-2 sm:col-span-1">
                      <label class="text-sm text-text-muted block mb-1">{{ addVMode === 'v2' ? v2Label : v1Label }} *</label>
                      <input v-model="newVData.value" type="text"
                        :placeholder="addVMode === 'v2' ? v2Label : v1Label"
                        class="w-full rounded-lg border border-card-border px-2 py-1.5 text-sm" autofocus />
                    </div>
                    <div>
                      <label class="text-sm text-text-muted block mb-1">{{ t('productFormModal.variantsTab.priceRequiredLabel') }}</label>
                      <input v-model="newVData.price" type="number" step="0.01" min="0"
                        class="w-full rounded-lg border border-card-border px-2 py-1.5 text-sm" />
                    </div>
                    <div>
                      <label class="text-sm text-text-muted block mb-1">{{ t('productFormModal.step3.weightOzHeader') }}</label>
                      <input v-model="newVData.weight" type="number" step="0.01" min="0"
                        class="w-full rounded-lg border border-card-border px-2 py-1.5 text-sm" />
                    </div>
                  </div>
                  <label v-if="isColorAxis" class="flex items-center gap-2 text-sm cursor-pointer select-none">
                    <input type="checkbox" v-model="newVData.is_dark" class="accent-accent" />
                    <span class="text-xs text-text-secondary">{{ t('productFormModal.variantsTab.darkGarment') }}</span>
                  </label>
                  <div class="flex gap-2">
                    <button @click="cancelAddV" class="btn-secondary text-xs flex-1">{{ t('common.cancel') }}</button>
                    <button @click="submitNewV" :disabled="addingV || !newVData.price || !newVData.value"
                      class="btn-primary text-xs flex-1 disabled:opacity-50">
                      {{ addingV ? t('productFormModal.variantsTab.adding') : t('productFormModal.variantsTab.addLabel', { label: addVMode === 'v2' ? v2Label : v1Label }) }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- ── EDIT: Print Areas tab ────────────────────────────────────── -->
          <div v-if="mode === 'edit' && editTab === 'print_areas' && role !== 'superadmin'" class="p-6 space-y-4">
            <div v-if="printAreaErr" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{{ printAreaErr }}</div>

            <!-- Existing list -->
            <div v-if="printAreas.length" class="flex flex-wrap gap-3">
              <div v-for="area in printAreas" :key="area.id"
                class="flex flex-col items-center gap-1.5 rounded-xl border border-card-border bg-sidebar-bg p-2 w-24 relative group">
                <!-- Icon preview / upload trigger -->
                <label class="relative cursor-pointer w-16 h-16 shrink-0" :title="area.icon ? t('productFormModal.printAreas.changeIcon') : t('productFormModal.printAreas.uploadIcon')">
                  <img v-if="area.icon" :src="area.icon" :alt="area.name"
                    class="w-16 h-16 object-contain rounded-lg" />
                  <div v-else
                    class="w-16 h-16 rounded-lg bg-gray-100 border-2 border-dashed border-gray-300 flex items-center justify-center text-gray-400 hover:border-accent hover:text-accent transition">
                    <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M12 5v14M5 12h14" stroke-linecap="round"/>
                    </svg>
                  </div>
                  <!-- Hover overlay on existing icon -->
                  <div v-if="area.icon"
                    class="absolute inset-0 rounded-lg bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <svg class="w-5 h-5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M12 5v14M5 12h14" stroke-linecap="round"/>
                    </svg>
                  </div>
                  <input type="file" accept="image/*" class="hidden"
                    @change="e => uploadPrintAreaIcon(area, e.target.files[0])" />
                </label>
                <span class="text-xs font-semibold text-text-primary text-center leading-tight w-full truncate px-0.5">{{ area.name }}</span>
                <button v-if="area.size_from" type="button" @click="detachSizes(area)"
                  :title="t('productFormModal.printAreas.sameSizesTooltip', { name: areaById(area.size_from)?.name })"
                  class="text-[10px] leading-none rounded-full px-2 py-1 border border-card-border text-text-secondary hover:border-accent hover:text-accent transition truncate max-w-full">
                  = {{ areaById(area.size_from)?.name }}
                </button>
                <button v-else type="button" @click="toggleSizeMode(area)"
                  :title="isBox(area) ? t('productFormModal.printAreas.sizedByWH') : t('productFormModal.printAreas.sizedByMaxDim')"
                  class="text-[10px] leading-none rounded-full px-2 py-1 border border-card-border text-text-secondary hover:border-accent hover:text-accent transition">
                  {{ isBox(area) ? t('productFormModal.printAreas.whLabel') : t('productFormModal.printAreas.maxDimLabel') }}
                </button>
                <button @click="removePrintArea(area)" :title="t('productFormModal.printAreas.removeTooltip')"
                  class="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white text-xs font-bold flex items-center justify-center opacity-70 hover:opacity-100 transition-opacity shadow">✕</button>
              </div>
            </div>
            <div v-else class="text-sm text-text-muted text-center py-4">{{ t('productFormModal.printAreas.noAreasYet') }}</div>

            <!-- Size × Print Area dimension grid -->
            <template v-if="printAreas.length && productSizes.length">
              <div class="flex items-center justify-between">
                <div class="text-xs font-medium text-text-secondary">
                  {{ t('productFormModal.printAreas.printSizeHeader') }}
                  <span class="block font-normal text-text-muted">{{ t('productFormModal.printAreas.printSizeSubtext') }}</span>
                </div>
                <button @click="saveDimSpecs" :disabled="dimsSaving"
                  class="btn-primary text-xs py-1 px-3 disabled:opacity-50">
                  {{ dimsSaving ? t('common.saving') : t('common.save') }}
                </button>
              </div>
              <div v-if="dimsErr" class="text-xs text-red-600">{{ dimsErr }}</div>
              <div class="overflow-x-auto rounded-xl border border-card-border">
                <table class="text-sm w-full">
                  <thead class="bg-sidebar-bg text-xs text-text-secondary">
                    <tr>
                      <th class="text-left px-3 py-2 sticky left-0 bg-sidebar-bg z-10 min-w-[56px]">{{ t('productFormModal.printAreas.sizeColumnHeader') }}</th>
                      <th v-for="area in gridAreas" :key="area.id"
                        :colspan="isBox(area) ? 2 : 1"
                        class="text-center px-2 py-2" :class="isBox(area) ? 'min-w-[150px]' : 'min-w-[72px]'">
                        {{ groupLabel(area) }}
                        <span v-if="isBox(area)" class="block font-normal text-text-muted">{{ t('productFormModal.printAreas.widthHeightSubtext') }}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-card-border">
                    <tr v-for="size in productSizes" :key="size" class="hover:bg-sidebar-bg/30">
                      <td class="px-3 py-1.5 font-medium sticky left-0 bg-white z-10 text-text-secondary text-xs">{{ size }}</td>
                      <template v-for="area in gridAreas" :key="area.id">
                        <template v-if="isBox(area)">
                          <td class="px-1.5 py-1">
                            <input v-model="dimSpecs[`${area.id}_${size}_w`]"
                              type="number" step="0.1" min="0" placeholder="W"
                              class="w-16 rounded border border-card-border px-2 py-1 text-xs text-center focus:outline-none focus:border-accent" />
                          </td>
                          <td class="px-1.5 py-1">
                            <input v-model="dimSpecs[`${area.id}_${size}_h`]"
                              type="number" step="0.1" min="0" placeholder="H"
                              class="w-16 rounded border border-card-border px-2 py-1 text-xs text-center focus:outline-none focus:border-accent" />
                          </td>
                        </template>
                        <td v-else class="px-1.5 py-1">
                          <input v-model="dimSpecs[`${area.id}_${size}`]"
                            type="number" step="0.1" min="0" placeholder="—"
                            class="w-16 rounded border border-card-border px-2 py-1 text-xs text-center focus:outline-none focus:border-accent" />
                        </td>
                      </template>
                    </tr>
                  </tbody>
                </table>
              </div>
            </template>

            <!-- Add form -->
            <div v-if="newAreaForm" class="flex gap-2 items-center">
              <input v-model="newAreaForm.name" type="text" :placeholder="t('productFormModal.printAreas.namePlaceholder')"
                class="flex-1 rounded-lg border border-card-border px-3 py-2 text-sm" autofocus
                @keyup.enter="addPrintArea" @keyup.escape="newAreaForm = null" />
              <select v-if="gridAreas.length" v-model="newAreaForm.size_from"
                class="rounded-lg border border-card-border px-2 py-2 text-sm text-text-secondary"
                :title="t('productFormModal.printAreas.sameSizesOptionalTooltip')">
                <option :value="null">{{ t('productFormModal.printAreas.ownSizes') }}</option>
                <option v-for="a in gridAreas" :key="a.id" :value="a.id">{{ t('productFormModal.printAreas.sameSizesAsOption', { name: a.name }) }}</option>
              </select>
              <button @click="addPrintArea" :disabled="savingArea || !newAreaForm.name"
                class="btn-primary text-sm px-4 disabled:opacity-50">
                {{ savingArea ? '…' : t('common.add') }}
              </button>
              <button @click="newAreaForm = null" class="btn-secondary text-sm px-3">{{ t('common.cancel') }}</button>
            </div>
            <button v-else @click="newAreaForm = { name: '', size_from: null }"
              class="btn-secondary text-sm w-full">{{ t('productFormModal.printAreas.addPrintArea') }}</button>
          </div>

        </div><!-- /body -->

        <!-- Footer -->
        <div class="px-6 py-4 border-t border-card-border flex gap-3 shrink-0">

          <!-- Create mode -->
          <template v-if="mode === 'create'">
            <button @click="step > 1 ? step-- : emit('close')" class="btn-secondary flex-1 text-sm">
              {{ step > 1 ? t('productFormModal.footer.back') : t('common.cancel') }}
            </button>
            <button v-if="step < 3"
              @click="step === 2 ? goStep3() : step++"
              :disabled="step === 1 && !form.name"
              class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ t('productFormModal.footer.next') }}
            </button>
            <button v-else
              @click="saveCreate"
              :disabled="saving"
              class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ saving ? t('common.saving') : t('productFormModal.footer.saveProduct') }}
            </button>
          </template>

          <!-- Edit mode -->
          <template v-else>
            <button @click="emit('close')" class="btn-secondary flex-1 text-sm">{{ t('common.close') }}</button>
            <button v-if="editTab === 'info'"
              @click="saveInfo" :disabled="saving || !form.name"
              class="btn-primary flex-1 text-sm disabled:opacity-50">
              {{ saving ? t('common.saving') : t('productFormModal.footer.saveChanges') }}
            </button>
            <template v-if="editTab === 'variants' && hasUnsavedVariants">
              <button @click="discardVariantChanges"
                class="btn-secondary text-sm px-4 text-red-500 hover:text-red-600 border-red-200">
                {{ t('productFormModal.footer.discard') }}
              </button>
              <button @click="saveAllVariants" :disabled="savingAllVariants"
                class="btn-primary flex-1 text-sm disabled:opacity-50">
                {{ savingAllVariants ? t('common.saving') : t('productFormModal.footer.saveChangesCount', { count: changedVariantIds.length }) }}
              </button>
            </template>
          </template>

        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.input {
  @apply w-full rounded-lg border border-card-border px-3 py-2 text-sm;
}
</style>
