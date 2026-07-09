<script setup lang="ts">
import { ref, reactive, computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { getModel, type FieldDef } from '@portfolio-cms/schema'
import { fetchItem, saveItem } from '../content'
import FieldEditor from '../components/FieldEditor.vue'

const props = defineProps<{ modelUid: string; id?: string }>()
const router = useRouter()

const model = computed(() => getModel(props.modelUid))
const isNew = computed(() => !props.id)

const form = reactive<Record<string, unknown>>({})
const createdAt = ref<string | undefined>(undefined)

const loading = ref(false)
const saving = ref(false)
const error = ref('')
const success = ref('')

function defaultValue(field: FieldDef): unknown {
  switch (field.type) {
    case 'number':
      return null
    case 'boolean':
      return false
    case 'image':
      return null
    case 'imageList':
    case 'objectList':
    case 'refList':
      return []
    default:
      return ''
  }
}

function resetForm() {
  const m = model.value
  if (!m) return
  for (const key of Object.keys(form)) delete form[key]
  for (const field of m.fields) form[field.uid] = defaultValue(field)
}

async function load() {
  error.value = ''
  success.value = ''
  const m = model.value
  if (!m) {
    error.value = `モデル "${props.modelUid}" は存在しません`
    return
  }
  resetForm()
  createdAt.value = undefined
  if (!props.id) return

  loading.value = true
  try {
    const item = await fetchItem(props.modelUid, props.id)
    if (!item) {
      error.value = 'アイテムが見つかりません'
      return
    }
    createdAt.value = item._sys?.createdAt
    for (const field of m.fields) {
      const v = item[field.uid]
      form[field.uid] = v === undefined ? defaultValue(field) : v
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

function validate(): string | null {
  const m = model.value
  if (!m) return 'モデルが不正です'
  for (const field of m.fields) {
    if (!field.required) continue
    const v = form[field.uid]
    const empty =
      v === '' ||
      v === null ||
      v === undefined ||
      (Array.isArray(v) && v.length === 0)
    if (empty) return `「${field.label}」は必須です`
  }
  return null
}

async function save() {
  error.value = ''
  success.value = ''
  const problem = validate()
  if (problem) {
    error.value = problem
    return
  }
  saving.value = true
  try {
    const payload: Record<string, unknown> = {}
    for (const field of model.value!.fields) payload[field.uid] = form[field.uid]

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
        params: { modelUid: props.modelUid, id: res.id }
      })
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存に失敗しました'
  } finally {
    saving.value = false
  }
}

function back() {
  router.push({ name: 'list', params: { modelUid: props.modelUid } })
}

watch(
  () => [props.modelUid, props.id],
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

    <p v-if="error" class="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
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
