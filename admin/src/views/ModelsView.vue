<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useModels, type ModelRecord } from '../models'

const route = useRoute()
const router = useRouter()
const store = useModels()

const baseParams = computed(() => ({
  spaceUid: String(route.params.spaceUid ?? ''),
  appUid: String(route.params.appUid ?? '')
}))

const counts = ref<Record<string, number | null>>({})
const error = ref('')
const deleting = ref('')

async function loadCounts() {
  // 並列だと SDK/エミュレータが集計クエリを取りこぼすことがあるため直列に数える
  for (const r of store.records.value) {
    try {
      counts.value = {
        ...counts.value,
        [r.def.uid]: await store.countContents(r.def.uid)
      }
    } catch {
      counts.value = { ...counts.value, [r.def.uid]: null }
    }
  }
}

onMounted(async () => {
  await store.ensureLoaded()
  await loadCounts()
})

// スペース/App 切替時に読み直す
watch(
  () => [route.params.spaceUid, route.params.appUid],
  async () => {
    await store.ensureLoaded()
    await loadCounts()
  }
)

function goEdit(record: ModelRecord) {
  router.push({
    name: 'model-edit',
    params: { ...baseParams.value, modelUid: record.def.uid }
  })
}

function goNew() {
  router.push({ name: 'model-new', params: baseParams.value })
}

async function handleDelete(record: ModelRecord) {
  error.value = ''
  const count = counts.value[record.def.uid]
  if (count === undefined || count === null) {
    error.value = 'コンテンツ件数を確認できないため削除できません'
    return
  }
  if (count > 0) {
    error.value = `モデル「${record.def.label}」にはコンテンツが ${count} 件あるため削除できません。先にコンテンツをすべて削除してください。`
    return
  }
  if (
    !window.confirm(
      `モデル「${record.def.label}」（${record.def.uid}）を削除します。よろしいですか？`
    )
  ) {
    return
  }
  deleting.value = record.docId
  try {
    await store.deleteModel(record.docId)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '削除に失敗しました'
  } finally {
    deleting.value = ''
  }
}
</script>

<template>
  <div class="mx-auto max-w-4xl p-6">
    <div class="mb-4 flex items-center justify-between">
      <h1 class="text-xl font-semibold text-slate-800">モデル管理</h1>
      <button class="btn-primary" @click="goNew">＋ 新規モデル</button>
    </div>

    <p v-if="error" class="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ error }}
    </p>
    <p
      v-for="warning in store.warnings.value"
      :key="warning"
      class="mb-3 rounded-md bg-amber-50 px-4 py-3 text-xs text-amber-700"
    >
      {{ warning }}
    </p>

    <div v-if="store.loading.value" class="py-10 text-center text-slate-500">
      読み込み中...
    </div>
    <p
      v-else-if="store.error.value"
      class="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700"
    >
      {{ store.error.value }}
    </p>

    <div
      v-else-if="store.records.value.length === 0"
      class="rounded-lg border border-dashed border-slate-300 py-12 text-center text-sm text-slate-500"
    >
      モデルがありません。「新規モデル」から作成してください。
    </div>

    <div v-else class="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <table class="w-full text-left text-sm">
        <thead class="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
          <tr>
            <th class="px-4 py-3 font-medium">モデル</th>
            <th class="w-40 px-4 py-3 font-medium">uid</th>
            <th class="w-28 px-4 py-3 font-medium">フィールド数</th>
            <th class="w-28 px-4 py-3 font-medium">コンテンツ</th>
            <th class="w-24 px-4 py-3"></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr
            v-for="record in store.records.value"
            :key="record.docId"
            class="cursor-pointer hover:bg-slate-50"
            @click="goEdit(record)"
          >
            <td class="px-4 py-3 font-medium text-slate-800">{{ record.def.label }}</td>
            <td class="px-4 py-3 font-mono text-xs text-slate-500">{{ record.def.uid }}</td>
            <td class="px-4 py-3 text-slate-500">{{ record.def.fields.length }}</td>
            <td class="px-4 py-3 text-slate-500">
              {{ counts[record.def.uid] ?? '…' }} 件
            </td>
            <td class="px-4 py-3 text-right">
              <button
                class="btn-danger"
                :disabled="deleting === record.docId"
                @click.stop="handleDelete(record)"
              >
                削除
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
