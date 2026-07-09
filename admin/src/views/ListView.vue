<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getTitle, sortByOrder } from '@portfolio-cms/schema'
import { useModels } from '../models'
import { fetchItems, deleteItem, type ContentItem } from '../content'

const props = defineProps<{ modelUid: string }>()
const route = useRoute()
const router = useRouter()
const store = useModels()

const baseParams = computed(() => ({
  spaceUid: String(route.params.spaceUid ?? ''),
  appUid: String(route.params.appUid ?? '')
}))

const items = ref<ContentItem[]>([])
const loading = ref(false)
const error = ref('')

const model = computed(() => store.getModel(props.modelUid))

const sortedItems = computed(() => {
  const m = model.value
  if (!m) return []
  return sortByOrder(items.value, m.defaultOrder)
})

function titleOf(item: ContentItem): string {
  const m = model.value
  if (!m) return item._id
  return getTitle(m, item)
}

function formatDate(iso: string | undefined): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('ja-JP')
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    await store.ensureLoaded()
    if (!model.value) {
      error.value = store.error.value || `モデル "${props.modelUid}" は存在しません`
      items.value = []
      return
    }
    items.value = await fetchItems(props.modelUid)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

async function handleDelete(item: ContentItem) {
  if (!window.confirm(`「${titleOf(item)}」を削除します。よろしいですか？`)) return
  try {
    await deleteItem(props.modelUid, item._id)
    items.value = items.value.filter((i) => i._id !== item._id)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '削除に失敗しました'
  }
}

function goEdit(item: ContentItem) {
  router.push({
    name: 'edit',
    params: { ...baseParams.value, modelUid: props.modelUid, id: item._id }
  })
}

function goNew() {
  router.push({
    name: 'create',
    params: { ...baseParams.value, modelUid: props.modelUid }
  })
}

watch(
  () => [props.modelUid, route.params.spaceUid, route.params.appUid],
  load,
  { immediate: true }
)
</script>

<template>
  <div class="mx-auto max-w-4xl p-6">
    <div class="mb-4 flex items-center justify-between">
      <h1 class="text-xl font-semibold text-slate-800">
        {{ model?.label ?? props.modelUid }}
      </h1>
      <button v-if="model" class="btn-primary" @click="goNew">＋ 新規作成</button>
    </div>

    <p v-if="error" class="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ error }}
    </p>

    <div v-if="loading" class="py-10 text-center text-slate-500">読み込み中...</div>

    <div
      v-else-if="model && sortedItems.length === 0"
      class="rounded-lg border border-dashed border-slate-300 py-12 text-center text-sm text-slate-500"
    >
      アイテムがありません。「新規作成」から追加してください。
    </div>

    <div v-else-if="model" class="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <table class="w-full text-left text-sm">
        <thead class="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
          <tr>
            <th class="px-4 py-3 font-medium">タイトル</th>
            <th class="w-48 px-4 py-3 font-medium">更新日時</th>
            <th class="w-24 px-4 py-3"></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr
            v-for="item in sortedItems"
            :key="item._id"
            class="cursor-pointer hover:bg-slate-50"
            @click="goEdit(item)"
          >
            <td class="px-4 py-3 font-medium text-slate-800">{{ titleOf(item) }}</td>
            <td class="px-4 py-3 text-slate-500">{{ formatDate(item._sys?.updatedAt) }}</td>
            <td class="px-4 py-3 text-right">
              <button class="btn-danger" @click.stop="handleDelete(item)">削除</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
