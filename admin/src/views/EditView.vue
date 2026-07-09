<script setup lang="ts">
import { ref, reactive, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { defaultFieldValue, validateContent } from '@portfolio-cms/schema'
import { useModels } from '../models'
import { fetchItem, saveItem } from '../content'
import FieldEditor from '../components/FieldEditor.vue'

const props = defineProps<{ modelUid: string; id?: string }>()
const route = useRoute()
const router = useRouter()
const store = useModels()

const baseParams = computed(() => ({
  spaceUid: String(route.params.spaceUid ?? ''),
  appUid: String(route.params.appUid ?? '')
}))

const model = computed(() => store.getModel(props.modelUid))
const isNew = computed(() => !props.id)

const form = reactive<Record<string, unknown>>({})
const createdAt = ref<string | undefined>(undefined)
/**
 * フィールド削除後の残置データ（DESIGN.md §5: 削除フィールドの値は
 * 表示されなくなるだけで消さない）。保存時にフォーム値の下に敷いて書き戻す。
 */
const extraData = ref<Record<string, unknown>>({})

const loading = ref(false)
const saving = ref(false)
const error = ref('')
const success = ref('')

function resetForm() {
  const m = model.value
  if (!m) return
  for (const key of Object.keys(form)) delete form[key]
  for (const field of m.fields) form[field.uid] = defaultFieldValue(field)
  extraData.value = {}
}

async function load() {
  error.value = ''
  success.value = ''
  loading.value = true
  try {
    await store.ensureLoaded()
    const m = model.value
    if (!m) {
      error.value = store.error.value || `モデル "${props.modelUid}" は存在しません`
      return
    }
    resetForm()
    createdAt.value = undefined
    if (!props.id) return

    const item = await fetchItem(props.modelUid, props.id)
    if (!item) {
      error.value = 'アイテムが見つかりません'
      return
    }
    createdAt.value = item._sys?.createdAt
    const known = new Set(m.fields.map((f) => f.uid))
    const extra: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(item)) {
      if (key === '_id' || key === '_sys' || known.has(key)) continue
      extra[key] = value
    }
    extraData.value = extra
    for (const field of m.fields) {
      const v = item[field.uid]
      form[field.uid] = v === undefined ? defaultFieldValue(field) : v
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

async function save() {
  error.value = ''
  success.value = ''
  const m = model.value
  if (!m) {
    error.value = 'モデルが不正です'
    return
  }

  const values: Record<string, unknown> = {}
  for (const field of m.fields) values[field.uid] = form[field.uid]

  const result = validateContent(m, values)
  if (!result.ok) {
    error.value = result.errors.join('\n')
    return
  }

  saving.value = true
  try {
    // 残置データ（extraData）を下に敷いて、モデル外のフィールド値を保存で消さない
    const payload: Record<string, unknown> = { ...extraData.value, ...values }

    const res = await saveItem(
      props.modelUid,
      props.id ?? null,
      payload,
      createdAt.value
    )
    success.value = '保存しました'
    if (isNew.value) {
      router.replace({
        name: 'edit',
        params: { ...baseParams.value, modelUid: props.modelUid, id: res.id }
      })
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存に失敗しました'
  } finally {
    saving.value = false
  }
}

function back() {
  router.push({
    name: 'list',
    params: { ...baseParams.value, modelUid: props.modelUid }
  })
}

watch(
  () => [props.modelUid, props.id, route.params.spaceUid, route.params.appUid],
  () => load(),
  { immediate: true }
)
</script>

<template>
  <div class="mx-auto max-w-3xl p-6">
    <button class="mb-4 text-sm text-slate-500 hover:text-slate-700" @click="back">
      ← 一覧へ戻る
    </button>

    <h1 class="mb-6 text-xl font-semibold text-slate-800">
      {{ model?.label ?? props.modelUid }} /
      {{ isNew ? '新規作成' : '編集' }}
    </h1>

    <p
      v-if="error"
      class="mb-4 whitespace-pre-line rounded-md bg-red-50 px-4 py-3 text-sm text-red-700"
    >
      {{ error }}
    </p>
    <p v-if="success" class="mb-4 rounded-md bg-green-50 px-4 py-3 text-sm text-green-700">
      {{ success }}
    </p>

    <div v-if="loading" class="py-10 text-center text-slate-500">読み込み中...</div>

    <form v-else-if="model" class="space-y-6" @submit.prevent="save">
      <div v-for="field in model.fields" :key="field.uid">
        <label class="label">
          {{ field.label }}
          <span v-if="field.required" class="text-red-500">*</span>
          <span class="ml-1 text-xs font-normal text-slate-400">({{ field.type }})</span>
        </label>
        <FieldEditor v-model="form[field.uid]" :field="field" />
      </div>

      <div class="flex items-center gap-3 border-t border-slate-200 pt-4">
        <button type="submit" class="btn-primary" :disabled="saving">
          {{ saving ? '保存中...' : '保存' }}
        </button>
        <button type="button" class="btn-secondary" @click="back">キャンセル</button>
      </div>
    </form>
  </div>
</template>
