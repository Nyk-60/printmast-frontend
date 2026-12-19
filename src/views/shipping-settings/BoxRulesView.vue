<script setup>
import { ref, reactive, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { shippingApi, catalogApi } from '@/api/endpoints'
import { confirmDialog } from '@/composables/useConfirm'

const { t } = useI18n()

const loading = ref(true)
const categories = ref([])
const rules = ref([])
const ruleError = ref('')
const newRuleForms = reactive({})   // keyed by category id
const addingCategoryId = ref(null)

function blankForm() {
  return { min_weight_oz: '', max_weight_oz: '', length_in: '', width_in: '', height_in: '' }
}

async function loadCategories() {
  const { data } = await catalogApi.categories()
  categories.value = data.results ?? data
  categories.value.forEach(c => { if (!newRuleForms[c.id]) newRuleForms[c.id] = blankForm() })
}

async function loadRules() {
  try {
    const { data } = await shippingApi.categoryBoxRules()
    rules.value = data
  } catch { /* non-fatal */ }
}

function rulesForCategory(categoryId) {
  return rules.value.filter(r => r.category === categoryId)
}

async function addRule(categoryId) {
  const form = newRuleForms[categoryId]
  if (form.min_weight_oz === '' || form.length_in === '' || form.width_in === '' || form.height_in === '') return
  ruleError.value = ''
  addingCategoryId.value = categoryId
  try {
    const { data } = await shippingApi.createCategoryBoxRule({
      category: categoryId,
      min_weight_oz: form.min_weight_oz,
      max_weight_oz: form.max_weight_oz === '' ? null : form.max_weight_oz,
      length_in: form.length_in, width_in: form.width_in, height_in: form.height_in,
    })
    rules.value.push(data)
    newRuleForms[categoryId] = blankForm()
  } catch (e) {
    const d = e?.response?.data
    ruleError.value = d?.non_field_errors?.[0] ?? d?.detail ?? Object.values(d ?? {})[0]?.[0] ?? t('boxRules.addRuleFailed')
  } finally {
    addingCategoryId.value = null
  }
}

async function removeRule(rule) {
  const upper = rule.max_weight_oz ?? '∞'
  if (!(await confirmDialog({
    title: t('boxRules.removeRuleTitle', { min: rule.min_weight_oz, max: upper }),
    message: t('boxRules.removeRuleMessage', { length: rule.length_in, width: rule.width_in, height: rule.height_in }),
    danger: true,
  }))) return
  try {
    await shippingApi.deleteCategoryBoxRule(rule.id)
    rules.value = rules.value.filter(r => r.id !== rule.id)
  } catch {
    ruleError.value = t('boxRules.removeRuleFailed')
  }
}

onMounted(async () => {
  loading.value = true
  try {
    await Promise.all([loadCategories(), loadRules()])
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="space-y-4">
    <div v-if="loading" class="card p-4 h-24 animate-pulse bg-gray-100" />

    <template v-else>
      <div class="card p-5">
        <div class="mb-4">
          <div class="font-semibold">{{ t('boxRules.heading') }}</div>
          <div class="text-xs text-text-muted mt-0.5">
            {{ t('boxRules.helperText') }}
          </div>
        </div>

        <div v-if="ruleError" class="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 mb-3">
          {{ ruleError }}
        </div>

        <div v-if="!categories.length" class="text-sm text-text-muted text-center py-4">
          {{ t('boxRules.noCategories') }}
        </div>

        <div v-else class="space-y-5">
          <div v-for="cat in categories" :key="cat.id" class="rounded-lg border border-card-border p-3">
            <div class="text-sm font-semibold mb-2">{{ cat.name }}</div>

            <div v-if="rulesForCategory(cat.id).length" class="space-y-1.5 mb-3">
              <div v-for="rule in rulesForCategory(cat.id)" :key="rule.id"
                class="rounded-lg border border-card-border px-3 py-1.5 flex items-center justify-between text-sm">
                <div>
                  <span class="font-medium">{{ rule.min_weight_oz }}–{{ rule.max_weight_oz ?? '∞' }} oz</span>
                  <span class="text-text-muted text-xs ml-2">{{ rule.length_in }}×{{ rule.width_in }}×{{ rule.height_in }}"</span>
                </div>
                <button @click="removeRule(rule)" class="text-xs text-red-500 hover:underline">{{ t('common.remove') }}</button>
              </div>
            </div>
            <div v-else class="text-xs text-text-muted mb-3">{{ t('boxRules.noRulesForCategory') }}</div>

            <!-- Add new bracket -->
            <div class="flex flex-wrap gap-2 items-end">
              <div>
                <label class="text-[10px] text-text-muted block mb-0.5">{{ t('boxRules.fromOzLabel') }}</label>
                <input v-model="newRuleForms[cat.id].min_weight_oz" type="number" step="0.01" min="0" :placeholder="t('boxRules.fromOzPlaceholder')"
                  class="rounded-lg border border-card-border px-2 py-1.5 text-xs w-20" />
              </div>
              <div>
                <label class="text-[10px] text-text-muted block mb-0.5">{{ t('boxRules.upToOzLabel') }}</label>
                <input v-model="newRuleForms[cat.id].max_weight_oz" type="number" step="0.01" min="0" :placeholder="t('boxRules.upToOzPlaceholder')"
                  class="rounded-lg border border-card-border px-2 py-1.5 text-xs w-28" />
              </div>
              <div>
                <label class="text-[10px] text-text-muted block mb-0.5">{{ t('boxRules.lengthLabel') }}</label>
                <input v-model="newRuleForms[cat.id].length_in" type="number" step="0.1" min="0" :placeholder="t('boxRules.lengthPlaceholder')"
                  class="rounded-lg border border-card-border px-2 py-1.5 text-xs w-16" />
              </div>
              <div>
                <label class="text-[10px] text-text-muted block mb-0.5">{{ t('boxRules.widthLabel') }}</label>
                <input v-model="newRuleForms[cat.id].width_in" type="number" step="0.1" min="0" :placeholder="t('boxRules.widthPlaceholder')"
                  class="rounded-lg border border-card-border px-2 py-1.5 text-xs w-16" />
              </div>
              <div>
                <label class="text-[10px] text-text-muted block mb-0.5">{{ t('boxRules.heightLabel') }}</label>
                <input v-model="newRuleForms[cat.id].height_in" type="number" step="0.1" min="0" :placeholder="t('boxRules.heightPlaceholder')"
                  class="rounded-lg border border-card-border px-2 py-1.5 text-xs w-16" />
              </div>
              <button @click="addRule(cat.id)"
                :disabled="addingCategoryId === cat.id || newRuleForms[cat.id].min_weight_oz === ''
                  || newRuleForms[cat.id].length_in === '' || newRuleForms[cat.id].width_in === '' || newRuleForms[cat.id].height_in === ''"
                class="btn-secondary text-xs py-1.5 px-3 disabled:opacity-50">
                {{ addingCategoryId === cat.id ? '…' : t('boxRules.addButton') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
