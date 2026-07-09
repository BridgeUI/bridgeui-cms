<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useModels } from '../../models'
import { fetchItems, type ContentItem } from '../../content'

const props = defineProps<{
  modelValue: string[] | null
  targetModel: string
}>()
const emit = defineEmits<{ 'update:modelValue': [string[]] }>()

const store = useModels()

const items = ref<ContentItem[]>([])
const loading = ref(false)
const error = ref('')

const target = computed(() => store.getModel(props.targetModel))

function selectedIds(): string[] {
  return props.modelValue ? [...props.modelValue] : []
}

function titleOf(id: string): string {
  const m = target.value
  const item = items.value.find((i) => i._id === id)
  if (!item) return `(不明: ${id})`
  if (!m) return id
  const raw = item[m.titleField]
  const v = typeof raw === 'string' ? raw : raw == null ? '' : String(raw)
  return v.trim() === '' ? '(無題)' : v
}

function isSelected(id: string): boolean {
  return selectedIds().includes(id)
}

function toggle(id: string, checked: boolean) {
  const cur = selectedIds()
  if (checked) {
    if (!cur.includes(id)) emit('update:modelValue', [...cur, id])
  } else {
    emit('update:modelValue', cur.filter((x) => x !== id))
  }
}

function move(index: number, dir: -1 | 1) {
  const next = selectedIds()
  const to = index + dir
  if (to < 0 || to >= next.length) return
  ;[next[index], next[to]] = [next[to], next[index]]
  emit('update:modelValue', next)
}

function removeAt(index: number) {
  const next = selectedIds()
  next.splice(index, 1)
  emit('update:modelValue', next)
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    await store.ensureLoaded()
    items.value = await fetchItems(props.targetModel)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '参照先の読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

watch(() => props.targetModel, load, { immediate: true })
</script>

<template>
  <div>
    <p v-if="loading" class="text-xs text-slate-500">読み込み中...</p>
    <p v-if="error" class="text-xs text-red-600">{{ error }}</p>

    <!-- 選択済み（順序つき） -->
    <div v-if="selectedIds().length" class="mb-3">
      <p class="mb-1 text-xs font-medium text-slate-500">選択中（表示順）</p>
      <ul class="space-y-1">
        <li
          v-for="(id, index) in selectedIds()"
          :key="id"
          class="flex items-center gap-2 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-sm"
        >
          <span class="flex-1 truncate">{{ titleOf(id) }}</span>
          <button
            type="button"
            class="btn-secondary px-2 py-0.5"
            :disabled="index === 0"
            @click="move(index, -1)"
          >
            ↑
          </button>
          <button
            type="button"
            class="btn-secondary px-2 py-0.5"
            :disabled="index === selectedIds().length - 1"
            @click="move(index, 1)"
          >
            ↓
          </button>
          <button type="button" class="btn-danger px-2 py-0.5" @click="removeAt(index)">
            ✕
          </button>
        </li>
      </ul>
    </div>

    <!-- 候補一覧 -->
    <div class="max-h-56 overflow-y-auto rounded border border-slate-200 p-2">
      <p v-if="!loading && items.length === 0" class="text-xs text-slate-400">
        参照先のアイテムがありません。
      </p>
      <label
        v-for="item in items"
        :key="item._id"
        class="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-slate-50"
      >
        <input
          type="checkbox"
          :checked="isSelected(item._id)"
          @change="toggle(item._id, ($event.target as HTMLInputElement).checked)"
        />
        <span class="truncate">{{ titleOf(item._id) }}</span>
      </label>
    </div>
  </div>
</template>
