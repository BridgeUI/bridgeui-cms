<script setup lang="ts">
import { models } from '@portfolio-cms/schema'
</script>

<template>
  <div class="mx-auto max-w-3xl p-8">
    <h1 class="mb-2 text-2xl font-semibold text-slate-800">ダッシュボード</h1>
    <p class="mb-6 text-sm text-slate-500">
      左のメニューから編集するコンテンツモデルを選択してください。
    </p>
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <RouterLink
        v-for="model in models"
        :key="model.uid"
        :to="{ name: 'list', params: { modelUid: model.uid } }"
        class="rounded-lg border border-slate-200 bg-white p-4 text-sm font-medium text-slate-700 shadow-sm hover:border-indigo-300 hover:text-indigo-700"
      >
        {{ model.label }}
      </RouterLink>
    </div>
  </div>
</template>
