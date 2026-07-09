<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { doc, getDoc } from 'firebase/firestore'
import { db, projectId } from '../firebase'
import { resolveSpaceId } from '../space'
import { useMembership } from '../membership'
import { useSpaces } from '../spaces'
import CopyField from '../components/CopyField.vue'

const route = useRoute()
const membership = useMembership()
const spacesStore = useSpaces()

const spaceUid = () => String(route.params.spaceUid ?? '')

const spaceId = ref('')
const name = ref('')
const loading = ref(true)
const error = ref('')

const saving = ref(false)
const saveError = ref('')
const saved = ref(false)

async function load() {
  loading.value = true
  error.value = ''
  try {
    spaceId.value = await resolveSpaceId(spaceUid())
    const snap = await getDoc(doc(db, 'spaces', spaceId.value))
    name.value = snap.exists() ? ((snap.data().name as string) ?? '') : ''
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'スペースの読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

watch(() => route.params.spaceUid, load, { immediate: true })

async function handleSave() {
  saveError.value = ''
  saved.value = false
  saving.value = true
  try {
    await spacesStore.renameSpace(spaceId.value, name.value)
    saved.value = true
    setTimeout(() => (saved.value = false), 2000)
  } catch (e) {
    saveError.value = e instanceof Error ? e.message : '保存に失敗しました'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl p-8">
    <h1 class="mb-4 text-xl font-semibold text-slate-800">スペース設定</h1>

    <p v-if="error" class="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ error }}
    </p>
    <p v-else-if="loading" class="py-10 text-center text-sm text-slate-500">
      読み込み中...
    </p>

    <template v-else>
      <!-- 基本設定 -->
      <section class="mb-6 rounded-lg border border-slate-200 bg-white p-5">
        <h2 class="mb-3 text-sm font-semibold text-slate-700">基本設定</h2>
        <form class="space-y-3" @submit.prevent="handleSave">
          <div>
            <label class="label" for="space-uid">spaceUid</label>
            <input
              id="space-uid"
              :value="spaceUid()"
              type="text"
              class="input max-w-xs bg-slate-50 font-mono text-slate-500"
              disabled
            />
            <p class="mt-1 text-xs text-slate-400">
              spaceUid はサイト側の接続設定・URL に使われるため変更できません
            </p>
          </div>
          <div>
            <label class="label" for="space-name">スペース名</label>
            <input
              id="space-name"
              v-model="name"
              type="text"
              class="input max-w-xs"
              :disabled="membership.role.value !== 'owner'"
            />
            <p
              v-if="membership.role.value !== 'owner'"
              class="mt-1 text-xs text-slate-400"
            >
              スペース名を変更できるのは owner のみです
            </p>
          </div>
          <p v-if="saveError" class="rounded-md bg-red-50 px-4 py-2 text-sm text-red-700">
            {{ saveError }}
          </p>
          <div v-if="membership.role.value === 'owner'" class="flex items-center gap-3">
            <button type="submit" class="btn-primary" :disabled="saving">
              {{ saving ? '保存中...' : '保存' }}
            </button>
            <span v-if="saved" class="text-sm text-green-600">✓ 保存しました</span>
          </div>
        </form>
      </section>

      <!-- 接続情報 -->
      <section class="rounded-lg border border-slate-200 bg-white p-5">
        <h2 class="mb-1 text-sm font-semibold text-slate-700">接続情報</h2>
        <p class="mb-4 text-xs text-slate-500">
          ウェブサイト（フロントエンド）からコンテンツを読み取るための識別子です。
          読み取りは公開されており、API トークンは不要です。
          SDK の接続には App の指定も必要なので、実際のコード例は各 App の
          「設定・連携」画面を参照してください。
        </p>
        <div class="space-y-3">
          <CopyField label="projectId" :value="projectId" />
          <CopyField label="spaceUid" :value="spaceUid()" />
        </div>
      </section>
    </template>
  </div>
</template>
