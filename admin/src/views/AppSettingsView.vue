<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { doc, getDoc, updateDoc } from 'firebase/firestore'
import { db, projectId, useEmulators } from '../firebase'
import { resolveSpace } from '../space'
import { useMembership } from '../membership'
import { useModels } from '../models'
import CopyField from '../components/CopyField.vue'

const route = useRoute()
const membership = useMembership()
const modelsStore = useModels()

const spaceUid = computed(() => String(route.params.spaceUid ?? ''))
const appUid = computed(() => String(route.params.appUid ?? ''))

const spaceId = ref('')
const appId = ref('')
const name = ref('')
const icon = ref('')
const loading = ref(true)
const error = ref('')

const saving = ref(false)
const saveError = ref('')
const saved = ref(false)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const ctx = await resolveSpace(spaceUid.value, appUid.value)
    spaceId.value = ctx.spaceId
    appId.value = ctx.appId
    const snap = await getDoc(doc(db, 'spaces', ctx.spaceId, 'apps', ctx.appId))
    const data = snap.exists() ? snap.data() : {}
    name.value = (data.name as string) ?? ''
    icon.value = (data.icon as string) ?? ''
    modelsStore.ensureLoaded()
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'App の読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

watch(() => [spaceUid.value, appUid.value], load, { immediate: true })

async function handleSave() {
  saveError.value = ''
  saved.value = false
  if (name.value.trim() === '') {
    saveError.value = 'App 名を入力してください'
    return
  }
  saving.value = true
  try {
    await updateDoc(doc(db, 'spaces', spaceId.value, 'apps', appId.value), {
      name: name.value.trim(),
      icon: icon.value.trim()
    })
    saved.value = true
    setTimeout(() => (saved.value = false), 2000)
  } catch (e) {
    saveError.value = e instanceof Error ? e.message : '保存に失敗しました'
  } finally {
    saving.value = false
  }
}

// ---------------------------------------------------------------------------
// 連携情報（フロントエンド向けのコピー用スニペット）
// ---------------------------------------------------------------------------

const exampleModelUid = computed(
  () => modelsStore.models.value[0]?.uid ?? 'myModel'
)

const clientSnippet = computed(() => {
  const emulatorOptions = useEmulators
    ? `,\n  host: '127.0.0.1:8080',\n  ssl: false`
    : ''
  return `import { createClient } from '@bridgeuidev/cms-client'

const client = createClient({
  projectId: '${projectId}',
  spaceUid: '${spaceUid.value}',
  appUid: '${appUid.value}'${emulatorOptions}
})

// 一覧（depth で refList を実体解決、order/limit/skip も指定可）
const { items, total } = await client.getContents({
  modelUid: '${exampleModelUid.value}',
  query: { depth: 2 }
})

// 1件だけ
const first = await client.getFirstContent({ modelUid: '${exampleModelUid.value}' })`
})

/** SDK を使わない場合の Firestore REST エンドポイント（modelUid を差し替えて使う） */
const restEndpoint = computed(() => {
  const origin = useEmulators
    ? 'http://127.0.0.1:8080'
    : 'https://firestore.googleapis.com'
  return `${origin}/v1/projects/${projectId}/databases/(default)/documents/spaces/${spaceId.value}/apps/${appId.value}/contents/{modelUid}/items`
})
</script>

<template>
  <div class="mx-auto max-w-3xl p-8">
    <h1 class="mb-4 text-xl font-semibold text-slate-800">App 設定・連携</h1>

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
            <label class="label" for="app-uid">appUid</label>
            <input
              id="app-uid"
              :value="appUid"
              type="text"
              class="input max-w-xs bg-slate-50 font-mono text-slate-500"
              disabled
            />
            <p class="mt-1 text-xs text-slate-400">
              appUid はサイト側の接続設定・URL に使われるため変更できません
            </p>
          </div>
          <div class="grid max-w-md gap-3 sm:grid-cols-2">
            <div>
              <label class="label" for="app-name">App 名</label>
              <input
                id="app-name"
                v-model="name"
                type="text"
                class="input"
                :disabled="membership.role.value !== 'owner'"
              />
            </div>
            <div>
              <label class="label" for="app-icon">アイコン（絵文字）</label>
              <input
                id="app-icon"
                v-model="icon"
                type="text"
                class="input"
                :disabled="membership.role.value !== 'owner'"
              />
            </div>
          </div>
          <p
            v-if="membership.role.value !== 'owner'"
            class="text-xs text-slate-400"
          >
            App 設定を変更できるのは owner のみです
          </p>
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

      <!-- 連携情報 -->
      <section class="rounded-lg border border-slate-200 bg-white p-5">
        <h2 class="mb-1 text-sm font-semibold text-slate-700">
          フロントエンド連携（API）
        </h2>
        <p class="mb-4 text-xs text-slate-500">
          コンテンツの読み取りは公開されており、<strong>API トークンは不要</strong>です。
          <code class="rounded bg-slate-100 px-1">@bridgeuidev/cms-client</code>
          （newt-client-js 互換・依存ゼロ）を使うのが最も簡単です。
          詳細はリポジトリの docs/website-integration.md を参照してください。
        </p>

        <div class="space-y-4">
          <div class="grid gap-3 sm:grid-cols-3">
            <CopyField label="projectId" :value="projectId" />
            <CopyField label="spaceUid" :value="spaceUid" />
            <CopyField label="appUid" :value="appUid" />
          </div>

          <CopyField label="SDK スニペット" :value="clientSnippet" multiline />

          <CopyField
            label="Firestore REST エンドポイント（SDK を使わない場合。{modelUid} を差し替え）"
            :value="restEndpoint"
          />

          <div>
            <p class="label">この App のモデル（modelUid）</p>
            <div class="flex flex-wrap gap-1.5">
              <span
                v-for="model in modelsStore.models.value"
                :key="model.uid"
                class="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600"
                :title="model.label"
              >
                {{ model.uid }}
              </span>
              <span
                v-if="modelsStore.models.value.length === 0"
                class="text-xs text-slate-400"
              >
                モデルがありません（「モデル管理」から作成してください）
              </span>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
