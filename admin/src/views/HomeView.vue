<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useModels } from '../models'

const route = useRoute()
const store = useModels()

const baseParams = computed(() => ({
  spaceUid: String(route.params.spaceUid ?? ''),
  appUid: String(route.params.appUid ?? '')
}))

onMounted(() => {
  store.ensureLoaded()
})
</script>

<template>
  <div class="mx-auto max-w-3xl p-8">
    <h1 class="mb-2 text-2xl font-semibold text-slate-800">ダッシュボード</h1>
    <p class="mb-6 text-sm text-slate-500">
      左のメニューから編集するコンテンツモデルを選択してください。
    </p>

    <p v-if="store.loading.value" class="py-10 text-center text-sm text-slate-500">
      読み込み中...
    </p>
    <p
      v-else-if="store.error.value"
      class="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700"
    >
      {{ store.error.value }}
    </p>

    <template v-else>
      <p
        v-for="warning in store.warnings.value"
        :key="warning"
        class="mb-3 rounded-md bg-amber-50 px-4 py-3 text-xs text-amber-700"
      >
        {{ warning }}
      </p>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <RouterLink
          v-for="model in store.models.value"
          :key="model.uid"
          :to="{ name: 'list', params: { ...baseParams, modelUid: model.uid } }"
          class="rounded-lg border border-slate-200 bg-white p-4 text-sm font-medium text-slate-700 shadow-sm hover:border-indigo-300 hover:text-indigo-700"
        >
          {{ model.label }}
        </RouterLink>
      </div>
    </template>
  </div>
</template>
