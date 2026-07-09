<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { doc, getDoc } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../auth'
import { useMembership } from '../membership'
import { useSpaces } from '../spaces'
import { resolveSpaceId } from '../space'

const props = defineProps<{ spaceUid: string }>()
const route = useRoute()
const router = useRouter()
const { user, signOut } = useAuth()
const membership = useMembership()
const spacesStore = useSpaces()

const spaceName = ref('')
const error = ref('')
const loading = ref(true)

/** 表示名。設定画面でのリネームが即反映されるよう一覧ストアを優先する */
const displayName = computed(
  () =>
    spacesStore.getSpace(props.spaceUid)?.name ||
    spaceName.value ||
    props.spaceUid
)

/** App 配下（AppLayout がサイドバーを描く）ではヘッダーを出さない */
const isSpacePage = computed(() =>
  ['space-home', 'space-assets', 'space-members', 'space-settings'].includes(
    String(route.name)
  )
)

async function load(spaceUid: string) {
  loading.value = true
  error.value = ''
  spaceName.value = ''
  try {
    const spaceId = await resolveSpaceId(spaceUid)
    const snap = await getDoc(doc(db, 'spaces', spaceId))
    spaceName.value = snap.exists() ? ((snap.data().name as string) ?? '') : ''
    await membership.load(spaceUid)
    spacesStore.ensureLoaded()
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'スペースの読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

watch(() => props.spaceUid, load, { immediate: true })

function switchSpace(e: Event) {
  const uid = (e.target as HTMLSelectElement).value
  if (uid && uid !== props.spaceUid) router.push(`/s/${uid}`)
}
</script>

<template>
  <div class="flex h-full flex-col">
    <!-- スペースページ用ヘッダー（App 配下では AppLayout のサイドバーに委ねる） -->
    <header
      v-if="isSpacePage"
      class="flex flex-shrink-0 items-center gap-4 border-b border-slate-200 bg-white px-6 py-3"
    >
      <RouterLink to="/spaces" class="text-sm text-slate-500 hover:text-slate-700">
        ← スペース一覧
      </RouterLink>
      <div class="flex items-center gap-2">
        <span class="text-base font-semibold text-slate-800">
          {{ displayName }}
        </span>
        <span class="font-mono text-xs text-slate-400">{{ props.spaceUid }}</span>
      </div>

      <!-- スペース切替 -->
      <select
        v-if="spacesStore.spaces.value.length > 1"
        class="input max-w-[12rem] py-1 text-xs"
        :value="props.spaceUid"
        @change="switchSpace"
      >
        <option v-for="s in spacesStore.spaces.value" :key="s.uid" :value="s.uid">
          {{ s.name }}（{{ s.uid }}）
        </option>
      </select>

      <nav class="ml-auto flex items-center gap-1 text-sm">
        <RouterLink
          :to="`/s/${props.spaceUid}`"
          class="rounded px-3 py-1.5 text-slate-600 hover:bg-slate-100"
          exact-active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          App
        </RouterLink>
        <RouterLink
          :to="`/s/${props.spaceUid}/assets`"
          class="rounded px-3 py-1.5 text-slate-600 hover:bg-slate-100"
          active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          メディア
        </RouterLink>
        <RouterLink
          v-if="membership.role.value === 'owner'"
          :to="`/s/${props.spaceUid}/members`"
          class="rounded px-3 py-1.5 text-slate-600 hover:bg-slate-100"
          active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          メンバー
        </RouterLink>
        <RouterLink
          :to="`/s/${props.spaceUid}/settings`"
          class="rounded px-3 py-1.5 text-slate-600 hover:bg-slate-100"
          active-class="bg-indigo-50 font-medium text-indigo-700"
        >
          設定
        </RouterLink>
      </nav>

      <div class="flex items-center gap-2 border-l border-slate-200 pl-4">
        <span class="max-w-[12rem] truncate text-xs text-slate-500">
          {{ user?.email }}
        </span>
        <button class="btn-secondary px-2 py-1 text-xs" @click="signOut">
          ログアウト
        </button>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <div
        v-if="error"
        class="mx-auto mt-10 max-w-lg rounded-md bg-red-50 px-4 py-3 text-sm text-red-700"
      >
        {{ error }}
        <RouterLink to="/spaces" class="mt-2 block text-indigo-600 underline">
          スペース一覧へ戻る
        </RouterLink>
      </div>
      <div v-else-if="loading && isSpacePage" class="py-10 text-center text-slate-500">
        読み込み中...
      </div>
      <template v-else>
        <p
          v-if="!membership.loading.value && membership.role.value === null && isSpacePage"
          class="mx-6 mt-4 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-700"
        >
          あなたはこのスペースのメンバーではありません。閲覧はできますが、編集はできません。
        </p>
        <RouterView />
      </template>
    </div>
  </div>
</template>
