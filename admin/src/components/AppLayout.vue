<script setup lang="ts">
import { onMounted } from 'vue'
import { useAuth } from '../auth'
import { useEmulators } from '../firebase'
import { useModels } from '../models'

const { user, signOut } = useAuth()
const store = useModels()

onMounted(() => {
  store.ensureLoaded()
})
</script>

<template>
  <div class="flex h-full">
    <!-- サイドバー -->
    <aside class="flex w-60 flex-shrink-0 flex-col border-r border-slate-200 bg-white">
      <div class="border-b border-slate-200 px-4 py-4">
        <RouterLink to="/" class="block text-base font-semibold text-slate-800">
          Portfolio CMS
        </RouterLink>
        <p v-if="useEmulators" class="mt-1 text-xs text-amber-600">
          Emulator モード
        </p>
      </div>

      <nav class="flex-1 overflow-y-auto p-2">
        <p class="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
          コンテンツ
        </p>
        <p v-if="store.loading.value" class="px-3 py-2 text-xs text-slate-400">
          読み込み中...
        </p>
        <p v-else-if="store.error.value" class="px-3 py-2 text-xs text-red-600">
          {{ store.error.value }}
        </p>
        <RouterLink
          v-for="model in store.models.value"
          :key="model.uid"
          :to="{ name: 'list', params: { modelUid: model.uid } }"
          class="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
          active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          {{ model.label }}
        </RouterLink>

        <p class="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
          スキーマ
        </p>
        <RouterLink
          :to="{ name: 'models' }"
          class="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
          active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          モデル管理
        </RouterLink>
      </nav>

      <div class="border-t border-slate-200 p-3">
        <p class="mb-2 truncate text-xs text-slate-500" :title="user?.email ?? ''">
          {{ user?.email }}
        </p>
        <button class="btn-secondary w-full" @click="signOut">ログアウト</button>
      </div>
    </aside>

    <!-- メイン -->
    <main class="flex-1 overflow-y-auto">
      <RouterView />
    </main>
  </div>
</template>
