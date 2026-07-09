<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  addDoc,
  collection,
  getDocs,
  limit,
  query,
  where
} from 'firebase/firestore'
import { MODEL_UID_PATTERN } from '@portfolio-cms/schema'
import { db } from '../firebase'
import { primeAppId, resolveSpaceId } from '../space'
import { useMembership } from '../membership'

interface AppItem {
  appId: string
  uid: string
  name: string
  icon: string
}

const route = useRoute()
const membership = useMembership()

const spaceUid = () => String(route.params.spaceUid ?? '')

const apps = ref<AppItem[]>([])
const loading = ref(false)
const error = ref('')

const newUid = ref('')
const newName = ref('')
const newIcon = ref('📄')
const creating = ref(false)
const createError = ref('')
const showForm = ref(false)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const spaceId = await resolveSpaceId(spaceUid())
    const snap = await getDocs(collection(db, 'spaces', spaceId, 'apps'))
    apps.value = snap.docs
      .map((d) => ({
        appId: d.id,
        uid: (d.data().uid as string) ?? '',
        name: (d.data().name as string) ?? '',
        icon: (d.data().icon as string) ?? ''
      }))
      .sort((a, b) => a.uid.localeCompare(b.uid))
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'App 一覧の読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

watch(() => route.params.spaceUid, load, { immediate: true })

async function handleCreate() {
  createError.value = ''
  const uid = newUid.value.trim()
  const name = newName.value.trim()
  const icon = newIcon.value.trim()
  if (!MODEL_UID_PATTERN.test(uid)) {
    createError.value =
      'App uid は英小文字で始まる英小文字・数字・ハイフンである必要があります'
    return
  }
  if (name === '') {
    createError.value = 'App 名を入力してください'
    return
  }
  creating.value = true
  try {
    const spaceId = await resolveSpaceId(spaceUid())
    // スペース内一意（レースの最終防衛はないが、書けるのは owner のみ）
    const dup = await getDocs(
      query(
        collection(db, 'spaces', spaceId, 'apps'),
        where('uid', '==', uid),
        limit(1)
      )
    )
    if (!dup.empty) {
      createError.value = `App uid "${uid}" はこのスペースで既に使われています`
      return
    }
    const ref = await addDoc(collection(db, 'spaces', spaceId, 'apps'), {
      uid,
      name,
      icon
    })
    primeAppId(spaceUid(), uid, ref.id)
    apps.value = [...apps.value, { appId: ref.id, uid, name, icon }].sort((a, b) =>
      a.uid.localeCompare(b.uid)
    )
    newUid.value = ''
    newName.value = ''
    newIcon.value = '📄'
    showForm.value = false
  } catch (e) {
    createError.value = e instanceof Error ? e.message : 'App の作成に失敗しました'
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl p-8">
    <div class="mb-4 flex items-center justify-between">
      <h1 class="text-xl font-semibold text-slate-800">App</h1>
      <button
        v-if="membership.role.value === 'owner'"
        class="btn-primary"
        @click="showForm = !showForm"
      >
        ＋ 新規 App
      </button>
    </div>

    <p v-if="error" class="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ error }}
    </p>

    <!-- App 作成フォーム（owner のみ） -->
    <section
      v-if="showForm"
      class="mb-6 rounded-lg border border-slate-200 bg-white p-5"
    >
      <h2 class="mb-3 text-sm font-semibold text-slate-700">App を作成</h2>
      <form class="space-y-3" @submit.prevent="handleCreate">
        <div class="grid gap-3 sm:grid-cols-3">
          <div>
            <label class="label" for="app-uid">uid</label>
            <input
              id="app-uid"
              v-model="newUid"
              type="text"
              class="input font-mono"
              placeholder="例: blog"
            />
          </div>
          <div>
            <label class="label" for="app-name">名前</label>
            <input
              id="app-name"
              v-model="newName"
              type="text"
              class="input"
              placeholder="例: Blog"
            />
          </div>
          <div>
            <label class="label" for="app-icon">アイコン（絵文字）</label>
            <input
              id="app-icon"
              v-model="newIcon"
              type="text"
              class="input"
              placeholder="📄"
            />
          </div>
        </div>
        <p v-if="createError" class="rounded-md bg-red-50 px-4 py-2 text-sm text-red-700">
          {{ createError }}
        </p>
        <div class="flex gap-2">
          <button type="submit" class="btn-primary" :disabled="creating">
            {{ creating ? '作成中...' : '作成' }}
          </button>
          <button type="button" class="btn-secondary" @click="showForm = false">
            キャンセル
          </button>
        </div>
      </form>
    </section>

    <p v-if="loading" class="py-10 text-center text-sm text-slate-500">読み込み中...</p>

    <div
      v-else-if="apps.length === 0"
      class="rounded-lg border border-dashed border-slate-300 py-12 text-center text-sm text-slate-500"
    >
      App がありません。owner は「新規 App」から作成できます。
    </div>

    <div v-else class="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <RouterLink
        v-for="app in apps"
        :key="app.appId"
        :to="`/s/${route.params.spaceUid}/a/${app.uid}`"
        class="rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300"
      >
        <p class="mb-1 text-2xl">{{ app.icon }}</p>
        <p class="text-sm font-medium text-slate-800">{{ app.name }}</p>
        <p class="font-mono text-xs text-slate-400">{{ app.uid }}</p>
      </RouterLink>
    </div>
  </div>
</template>
