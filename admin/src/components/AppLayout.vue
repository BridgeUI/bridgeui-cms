<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuth } from '../auth'
import { useEmulators } from '../firebase'
import { useModels } from '../models'
import { useMembership } from '../membership'
import { useSpaces } from '../spaces'

const route = useRoute()
const router = useRouter()
const { user, signOut } = useAuth()
const store = useModels()
const membership = useMembership()
const spacesStore = useSpaces()

const spaceUid = computed(() => String(route.params.spaceUid ?? ''))
const appUid = computed(() => String(route.params.appUid ?? ''))
/** 名前つきルートに常に渡すスペース/App パラメータ */
const baseParams = computed(() => ({
  spaceUid: spaceUid.value,
  appUid: appUid.value
}))

const currentSpace = computed(() => spacesStore.getSpace(spaceUid.value))

// スペース/App が切り替わったらモデル定義を読み直す
watch(
  () => [spaceUid.value, appUid.value],
  () => {
    store.ensureLoaded()
  },
  { immediate: true }
)

function switchSpace(e: Event) {
  const uid = (e.target as HTMLSelectElement).value
  if (uid && uid !== spaceUid.value) router.push(`/s/${uid}`)
}
</script>

<template>
  <div class="flex h-full">
    <!-- サイドバー -->
    <aside class="flex w-60 flex-shrink-0 flex-col border-r border-slate-200 bg-white">
      <div class="border-b border-slate-200 px-4 py-4">
        <RouterLink
          :to="`/s/${spaceUid}`"
          class="block text-base font-semibold text-slate-800"
        >
          {{ currentSpace?.name || spaceUid }}
        </RouterLink>
        <p class="mt-0.5 font-mono text-xs text-slate-400">
          {{ spaceUid }} / {{ appUid }}
        </p>
        <select
          v-if="spacesStore.spaces.value.length > 1"
          class="input mt-2 py-1 text-xs"
          :value="spaceUid"
          @change="switchSpace"
        >
          <option v-for="s in spacesStore.spaces.value" :key="s.uid" :value="s.uid">
            {{ s.name }}（{{ s.uid }}）
          </option>
        </select>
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
          :to="{ name: 'list', params: { ...baseParams, modelUid: model.uid } }"
          class="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
          active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          {{ model.label }}
        </RouterLink>

        <template v-if="membership.role.value === 'owner'">
          <p class="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
            スキーマ
          </p>
          <RouterLink
            :to="{ name: 'models', params: baseParams }"
            class="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
            active-class="bg-indigo-50 font-medium text-indigo-700"
          >
            モデル管理
          </RouterLink>
        </template>

        <p class="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
          App
        </p>
        <RouterLink
          :to="{ name: 'app-settings', params: baseParams }"
          class="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
          active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          設定・連携
        </RouterLink>

        <p class="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
          スペース
        </p>
        <RouterLink
          :to="`/s/${spaceUid}/assets`"
          class="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
          active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          メディアライブラリ
        </RouterLink>
        <RouterLink
          v-if="membership.role.value === 'owner'"
          :to="`/s/${spaceUid}/members`"
          class="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
          active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          メンバー管理
        </RouterLink>
        <RouterLink
          :to="`/s/${spaceUid}`"
          class="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
        >
          App 一覧
        </RouterLink>
        <RouterLink
          to="/spaces"
          class="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
        >
          スペース一覧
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
