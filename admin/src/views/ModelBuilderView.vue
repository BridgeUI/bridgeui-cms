<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  FIELD_TYPES,
  OBJECT_LIST_SUBFIELD_TYPES,
  type FieldDef,
  type FieldType
} from '@portfolio-cms/schema'
import { useModels } from '../models'

const props = defineProps<{ modelUid?: string }>()
const route = useRoute()
const router = useRouter()
const store = useModels()

const baseParams = computed(() => ({
  spaceUid: String(route.params.spaceUid ?? ''),
  appUid: String(route.params.appUid ?? '')
}))

const isNew = computed(() => !props.modelUid)

const TYPE_LABELS: Record<FieldType, string> = {
  text: 'テキスト',
  textarea: 'テキストエリア',
  html: 'HTML',
  number: '数値',
  boolean: '真偽値',
  date: '日付',
  select: 'セレクト',
  image: '画像',
  imageList: '画像リスト',
  objectList: 'オブジェクトリスト',
  refList: '参照リスト'
}

interface EditableSubfield {
  key: number
  uid: string
  label: string
  type: FieldType
  required: boolean
  /** 保存済みモデル定義に存在するサブフィールドか（uid・型変更を禁止） */
  existing: boolean
}

interface EditableField {
  key: number
  uid: string
  label: string
  type: FieldType
  required: boolean
  options: string[]
  subfields: EditableSubfield[]
  refModel: string
  /** 保存済みモデル定義に存在するフィールドか（uid・型変更を禁止） */
  existing: boolean
}

let nextKey = 1

// --- モデル編集状態 ---
const modelUidInput = ref('')
const modelLabel = ref('')
const titleField = ref('')
const orderKeys = ref<{ key: number; field: string; desc: boolean }[]>([])
const fields = ref<EditableField[]>([])
const docId = ref<string | undefined>(undefined)
const schemaVersion = ref(1)
const contentCount = ref<number | null>(null)

const loading = ref(false)
const saving = ref(false)
const notFound = ref(false)
const errors = ref<string[]>([])
const success = ref('')

/** refList の参照先候補（同一 App 内のモデル） */
const refTargets = computed(() => store.models.value)

const hasContents = computed(() => (contentCount.value ?? 0) > 0)

function toEditableField(def: FieldDef): EditableField {
  return {
    key: nextKey++,
    uid: def.uid,
    label: def.label,
    type: def.type,
    required: def.required === true,
    options: [...(def.options ?? [])],
    subfields: (def.fields ?? []).map((sub) => ({
      key: nextKey++,
      uid: sub.uid,
      label: sub.label,
      type: sub.type,
      required: sub.required === true,
      existing: true
    })),
    refModel: def.model ?? '',
    existing: true
  }
}

/** 新規作成 → 編集画面への遷移後も成功メッセージを保持するための一時変数 */
let pendingSuccess = ''

async function load() {
  errors.value = []
  success.value = pendingSuccess
  pendingSuccess = ''
  notFound.value = false
  loading.value = true
  try {
    await store.ensureLoaded()

    if (isNew.value) {
      modelUidInput.value = ''
      modelLabel.value = ''
      titleField.value = ''
      orderKeys.value = []
      fields.value = []
      docId.value = undefined
      schemaVersion.value = 1
      contentCount.value = 0
      return
    }

    const record = store.getRecord(props.modelUid as string)
    if (!record) {
      notFound.value = true
      return
    }
    const def = record.def
    docId.value = record.docId
    modelUidInput.value = def.uid
    modelLabel.value = def.label
    titleField.value = def.titleField
    orderKeys.value = def.defaultOrder.map((k) => ({
      key: nextKey++,
      field: k.startsWith('-') ? k.slice(1) : k,
      desc: k.startsWith('-')
    }))
    fields.value = def.fields.map(toEditableField)
    schemaVersion.value = def.schemaVersion ?? 1

    contentCount.value = null
    contentCount.value = await store.countContents(def.uid)
  } catch (e) {
    errors.value = [e instanceof Error ? e.message : '読み込みに失敗しました']
  } finally {
    loading.value = false
  }
}

watch(() => props.modelUid, load, { immediate: true })

// --- フィールド操作 ---

function addField(type: FieldType) {
  fields.value.push({
    key: nextKey++,
    uid: '',
    label: '',
    type,
    required: false,
    options: type === 'select' ? [''] : [],
    subfields:
      type === 'objectList'
        ? [{ key: nextKey++, uid: '', label: '', type: 'text', required: false, existing: false }]
        : [],
    refModel: '',
    existing: false
  })
}

function changeType(field: EditableField, type: FieldType) {
  field.type = type
  if (type === 'select' && field.options.length === 0) field.options = ['']
  if (type === 'objectList' && field.subfields.length === 0) {
    field.subfields = [
      { key: nextKey++, uid: '', label: '', type: 'text', required: false, existing: false }
    ]
  }
}

function moveField(index: number, dir: -1 | 1) {
  const to = index + dir
  if (to < 0 || to >= fields.value.length) return
  const next = [...fields.value]
  ;[next[index], next[to]] = [next[to], next[index]]
  fields.value = next
}

function removeField(index: number) {
  const field = fields.value[index]
  if (field.existing && hasContents.value) {
    const name = field.label || field.uid
    if (
      !window.confirm(
        `フィールド「${name}」を削除します。\n既存コンテンツ（${contentCount.value} 件）のこのフィールドのデータは削除されず残置されますが、管理画面・配信には表示されなくなります。\nよろしいですか？（保存するまで確定しません）`
      )
    ) {
      return
    }
  }
  fields.value = fields.value.filter((_, i) => i !== index)
}

// --- select options ---

function addOption(field: EditableField) {
  field.options.push('')
}

function removeOption(field: EditableField, index: number) {
  field.options.splice(index, 1)
}

// --- objectList subfields ---

function addSubfield(field: EditableField) {
  field.subfields.push({
    key: nextKey++,
    uid: '',
    label: '',
    type: 'text',
    required: false,
    existing: false
  })
}

function moveSubfield(field: EditableField, index: number, dir: -1 | 1) {
  const to = index + dir
  if (to < 0 || to >= field.subfields.length) return
  ;[field.subfields[index], field.subfields[to]] = [
    field.subfields[to],
    field.subfields[index]
  ]
}

function removeSubfield(field: EditableField, index: number) {
  const sub = field.subfields[index]
  if (sub.existing && hasContents.value) {
    const name = sub.label || sub.uid
    if (
      !window.confirm(
        `サブフィールド「${name}」を削除します。\n既存コンテンツのデータは削除されず残置されますが、表示されなくなります。よろしいですか？`
      )
    ) {
      return
    }
  }
  field.subfields.splice(index, 1)
}

// --- defaultOrder ---

function addOrderKey() {
  orderKeys.value.push({ key: nextKey++, field: '', desc: false })
}

function removeOrderKey(index: number) {
  orderKeys.value.splice(index, 1)
}

function moveOrderKey(index: number, dir: -1 | 1) {
  const to = index + dir
  if (to < 0 || to >= orderKeys.value.length) return
  ;[orderKeys.value[index], orderKeys.value[to]] = [
    orderKeys.value[to],
    orderKeys.value[index]
  ]
}

// --- 保存 ---

function buildInput(): Record<string, unknown> {
  const defs = fields.value.map((f) => {
    const def: Record<string, unknown> = {
      uid: f.uid.trim(),
      label: f.label.trim(),
      type: f.type
    }
    if (f.required) def.required = true
    if (f.type === 'select') {
      def.options = f.options.map((o) => o.trim()).filter((o) => o !== '')
    }
    if (f.type === 'objectList') {
      def.fields = f.subfields.map((s) => {
        const sub: Record<string, unknown> = {
          uid: s.uid.trim(),
          label: s.label.trim(),
          type: s.type
        }
        if (s.required) sub.required = true
        return sub
      })
    }
    if (f.type === 'refList') def.model = f.refModel
    return def
  })

  return {
    uid: modelUidInput.value.trim(),
    label: modelLabel.value.trim(),
    titleField: titleField.value,
    defaultOrder: orderKeys.value
      .filter((k) => k.field !== '')
      .map((k) => (k.desc ? `-${k.field}` : k.field)),
    fields: defs,
    schemaVersion: schemaVersion.value
  }
}

/** fields[i]... で始まるエラーを i 番目のフィールド行に振り分ける */
const fieldErrors = computed<Record<number, string[]>>(() => {
  const map: Record<number, string[]> = {}
  for (const err of errors.value) {
    const m = /^fields\[(\d+)\]/.exec(err)
    if (m) {
      const i = Number(m[1])
      ;(map[i] ??= []).push(err)
    }
  }
  return map
})

const generalErrors = computed(() =>
  errors.value.filter((e) => !/^fields\[\d+\]/.test(e))
)

async function save() {
  errors.value = []
  success.value = ''
  saving.value = true
  try {
    const input = buildInput()
    const record = await store.saveModel(input, docId.value)
    docId.value = record.docId
    success.value = '保存しました'
    if (isNew.value) {
      pendingSuccess = '保存しました'
      router.replace({
        name: 'model-edit',
        params: { ...baseParams.value, modelUid: record.def.uid }
      })
    } else {
      // 保存済み状態を反映（新規追加フィールドの uid・型をロック）
      fields.value = record.def.fields.map(toEditableField)
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : '保存に失敗しました'
    errors.value = message.split('\n')
  } finally {
    saving.value = false
  }
}

function back() {
  router.push({ name: 'models', params: baseParams.value })
}
</script>

<template>
  <div class="mx-auto max-w-4xl p-6">
    <button class="mb-4 text-sm text-slate-500 hover:text-slate-700" @click="back">
      ← モデル一覧へ戻る
    </button>

    <h1 class="mb-6 text-xl font-semibold text-slate-800">
      {{ isNew ? 'モデルの新規作成' : `モデルの編集 / ${modelLabel || props.modelUid}` }}
    </h1>

    <div v-if="loading" class="py-10 text-center text-slate-500">読み込み中...</div>

    <p
      v-else-if="notFound"
      class="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700"
    >
      モデル "{{ props.modelUid }}" は存在しません
    </p>

    <template v-else>
      <p v-if="success" class="mb-4 rounded-md bg-green-50 px-4 py-3 text-sm text-green-700">
        {{ success }}
      </p>

      <div
        v-if="generalErrors.length"
        class="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700"
      >
        <p v-for="err in generalErrors" :key="err">{{ err }}</p>
      </div>

      <p
        v-if="hasContents"
        class="mb-4 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-700"
      >
        このモデルには {{ contentCount }} 件のコンテンツがあります。
        既存フィールドの uid・型の変更はできません（フィールド削除時、データは残置されます）。
      </p>

      <form class="space-y-6" @submit.prevent="save">
        <!-- モデル設定 -->
        <section class="rounded-lg border border-slate-200 bg-white p-4">
          <h2 class="mb-3 text-sm font-semibold text-slate-700">モデル設定</h2>
          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="model-uid">uid</label>
              <input
                id="model-uid"
                v-model="modelUidInput"
                type="text"
                class="input font-mono"
                placeholder="例: article"
                :disabled="!isNew"
              />
              <p v-if="!isNew" class="mt-1 text-xs text-slate-400">
                uid は作成後に変更できません
              </p>
              <p v-else class="mt-1 text-xs text-slate-400">
                英小文字はじまり・英小文字/数字/ハイフン。作成後は変更できません
              </p>
            </div>
            <div>
              <label class="label" for="model-label">表示名（label）</label>
              <input
                id="model-label"
                v-model="modelLabel"
                type="text"
                class="input"
                placeholder="例: 記事"
              />
            </div>
          </div>
        </section>

        <!-- フィールド -->
        <section class="rounded-lg border border-slate-200 bg-white p-4">
          <h2 class="mb-3 text-sm font-semibold text-slate-700">フィールド</h2>

          <div
            v-if="fields.length === 0"
            class="mb-3 rounded-md border border-dashed border-slate-300 py-8 text-center text-sm text-slate-500"
          >
            下のパレットからフィールドタイプを選んで追加してください。
          </div>

          <ul class="space-y-3">
            <li
              v-for="(field, index) in fields"
              :key="field.key"
              class="rounded-lg border border-slate-200 p-3"
            >
              <div class="flex items-start gap-3">
                <div class="flex-1 space-y-3">
                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      class="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700"
                    >
                      {{ TYPE_LABELS[field.type] }}
                    </span>
                    <span class="font-mono text-xs text-slate-400">{{ field.type }}</span>
                    <span
                      v-if="field.existing"
                      class="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500"
                    >
                      保存済み
                    </span>
                  </div>

                  <div class="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label class="mb-1 block text-xs font-medium text-slate-600">uid</label>
                      <input
                        v-model="field.uid"
                        type="text"
                        class="input font-mono"
                        placeholder="例: title"
                        :disabled="field.existing"
                        :title="field.existing ? 'uid は作成後に変更できません' : ''"
                      />
                    </div>
                    <div>
                      <label class="mb-1 block text-xs font-medium text-slate-600">
                        表示名（label）
                      </label>
                      <input
                        v-model="field.label"
                        type="text"
                        class="input"
                        placeholder="例: タイトル"
                      />
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-4">
                    <div>
                      <label class="mb-1 block text-xs font-medium text-slate-600">型</label>
                      <select
                        class="input max-w-[14rem]"
                        :value="field.type"
                        :disabled="field.existing"
                        :title="field.existing ? '既存フィールドの型は変更できません（削除して新規作成してください）' : ''"
                        @change="changeType(field, ($event.target as HTMLSelectElement).value as any)"
                      >
                        <option v-for="t in FIELD_TYPES" :key="t" :value="t">
                          {{ TYPE_LABELS[t] }}（{{ t }}）
                        </option>
                      </select>
                    </div>
                    <label class="mt-4 inline-flex items-center gap-2 text-sm text-slate-600">
                      <input v-model="field.required" type="checkbox" />
                      必須
                    </label>
                  </div>

                  <!-- select: options -->
                  <div v-if="field.type === 'select'">
                    <label class="mb-1 block text-xs font-medium text-slate-600">
                      選択肢（options）
                    </label>
                    <ul class="space-y-1">
                      <li
                        v-for="(_, oi) in field.options"
                        :key="oi"
                        class="flex items-center gap-2"
                      >
                        <input
                          v-model="field.options[oi]"
                          type="text"
                          class="input max-w-sm"
                          placeholder="選択肢の値"
                        />
                        <button
                          type="button"
                          class="btn-danger px-2 py-1"
                          @click="removeOption(field, oi)"
                        >
                          ✕
                        </button>
                      </li>
                    </ul>
                    <button
                      type="button"
                      class="btn-secondary mt-1 px-2 py-1 text-xs"
                      @click="addOption(field)"
                    >
                      ＋ 選択肢を追加
                    </button>
                  </div>

                  <!-- objectList: subfields -->
                  <div v-if="field.type === 'objectList'">
                    <label class="mb-1 block text-xs font-medium text-slate-600">
                      サブフィールド（text / textarea / number / boolean のみ・ネスト1段）
                    </label>
                    <ul class="space-y-2">
                      <li
                        v-for="(sub, si) in field.subfields"
                        :key="sub.key"
                        class="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-slate-50 p-2"
                      >
                        <input
                          v-model="sub.uid"
                          type="text"
                          class="input max-w-[10rem] font-mono"
                          placeholder="uid"
                          :disabled="sub.existing"
                          :title="sub.existing ? 'uid は作成後に変更できません' : ''"
                        />
                        <input
                          v-model="sub.label"
                          type="text"
                          class="input max-w-[12rem]"
                          placeholder="表示名"
                        />
                        <select
                          v-model="sub.type"
                          class="input max-w-[10rem]"
                          :disabled="sub.existing"
                          :title="sub.existing ? '既存サブフィールドの型は変更できません' : ''"
                        >
                          <option
                            v-for="t in OBJECT_LIST_SUBFIELD_TYPES"
                            :key="t"
                            :value="t"
                          >
                            {{ TYPE_LABELS[t] }}（{{ t }}）
                          </option>
                        </select>
                        <label class="inline-flex items-center gap-1 text-xs text-slate-600">
                          <input v-model="sub.required" type="checkbox" />
                          必須
                        </label>
                        <span class="ml-auto flex items-center gap-1">
                          <button
                            type="button"
                            class="btn-secondary px-2 py-0.5"
                            :disabled="si === 0"
                            @click="moveSubfield(field, si, -1)"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            class="btn-secondary px-2 py-0.5"
                            :disabled="si === field.subfields.length - 1"
                            @click="moveSubfield(field, si, 1)"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            class="btn-danger px-2 py-0.5"
                            @click="removeSubfield(field, si)"
                          >
                            ✕
                          </button>
                        </span>
                      </li>
                    </ul>
                    <button
                      type="button"
                      class="btn-secondary mt-1 px-2 py-1 text-xs"
                      @click="addSubfield(field)"
                    >
                      ＋ サブフィールドを追加
                    </button>
                  </div>

                  <!-- refList: 参照先 -->
                  <div v-if="field.type === 'refList'">
                    <label class="mb-1 block text-xs font-medium text-slate-600">
                      参照先モデル（同一 App 内）
                    </label>
                    <select v-model="field.refModel" class="input max-w-sm">
                      <option value="" disabled>（選択してください）</option>
                      <option v-for="m in refTargets" :key="m.uid" :value="m.uid">
                        {{ m.label }}（{{ m.uid }}）
                      </option>
                    </select>
                  </div>

                  <div
                    v-if="fieldErrors[index]?.length"
                    class="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700"
                  >
                    <p v-for="err in fieldErrors[index]" :key="err">{{ err }}</p>
                  </div>
                </div>

                <div class="flex flex-col gap-1">
                  <button
                    type="button"
                    class="btn-secondary px-2 py-1"
                    :disabled="index === 0"
                    @click="moveField(index, -1)"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    class="btn-secondary px-2 py-1"
                    :disabled="index === fields.length - 1"
                    @click="moveField(index, 1)"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    class="btn-danger px-2 py-1"
                    @click="removeField(index)"
                  >
                    ✕
                  </button>
                </div>
              </div>
            </li>
          </ul>

          <!-- パレット -->
          <div class="mt-4 border-t border-slate-100 pt-3">
            <p class="mb-2 text-xs font-medium text-slate-500">フィールドを追加</p>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="t in FIELD_TYPES"
                :key="t"
                type="button"
                class="btn-secondary px-2 py-1 text-xs"
                @click="addField(t)"
              >
                ＋ {{ TYPE_LABELS[t] }}
              </button>
            </div>
          </div>
        </section>

        <!-- 表示設定 -->
        <section class="rounded-lg border border-slate-200 bg-white p-4">
          <h2 class="mb-3 text-sm font-semibold text-slate-700">表示設定</h2>

          <div class="mb-4">
            <label class="label" for="title-field">タイトルフィールド（titleField）</label>
            <select id="title-field" v-model="titleField" class="input max-w-sm">
              <option value="" disabled>（選択してください）</option>
              <option
                v-for="f in fields.filter((f) => f.uid.trim() !== '')"
                :key="f.key"
                :value="f.uid"
              >
                {{ f.label || f.uid }}（{{ f.uid }}）
              </option>
            </select>
            <p class="mt-1 text-xs text-slate-400">一覧でタイトルとして表示するフィールド</p>
          </div>

          <div>
            <label class="label">既定の並び順（defaultOrder）</label>
            <ul class="space-y-1">
              <li
                v-for="(key, ki) in orderKeys"
                :key="key.key"
                class="flex items-center gap-2"
              >
                <select v-model="key.field" class="input max-w-[14rem]">
                  <option value="" disabled>（フィールドを選択）</option>
                  <option
                    v-for="f in fields.filter((f) => f.uid.trim() !== '')"
                    :key="f.key"
                    :value="f.uid"
                  >
                    {{ f.label || f.uid }}（{{ f.uid }}）
                  </option>
                </select>
                <select
                  class="input max-w-[7rem]"
                  :value="key.desc ? 'desc' : 'asc'"
                  @change="key.desc = ($event.target as HTMLSelectElement).value === 'desc'"
                >
                  <option value="asc">昇順</option>
                  <option value="desc">降順</option>
                </select>
                <button
                  type="button"
                  class="btn-secondary px-2 py-0.5"
                  :disabled="ki === 0"
                  @click="moveOrderKey(ki, -1)"
                >
                  ↑
                </button>
                <button
                  type="button"
                  class="btn-secondary px-2 py-0.5"
                  :disabled="ki === orderKeys.length - 1"
                  @click="moveOrderKey(ki, 1)"
                >
                  ↓
                </button>
                <button
                  type="button"
                  class="btn-danger px-2 py-0.5"
                  @click="removeOrderKey(ki)"
                >
                  ✕
                </button>
              </li>
            </ul>
            <button
              type="button"
              class="btn-secondary mt-1 px-2 py-1 text-xs"
              @click="addOrderKey"
            >
              ＋ 並び替えキーを追加
            </button>
            <p class="mt-1 text-xs text-slate-400">
              複数キーを指定できます。上のキーが優先されます
            </p>
          </div>
        </section>

        <div class="flex items-center gap-3 border-t border-slate-200 pt-4">
          <button type="submit" class="btn-primary" :disabled="saving">
            {{ saving ? '保存中...' : isNew ? '作成' : '保存' }}
          </button>
          <button type="button" class="btn-secondary" @click="back">キャンセル</button>
        </div>
      </form>
    </template>
  </div>
</template>
