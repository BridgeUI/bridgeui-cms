<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuth } from '../auth'
import { useSpaces, type InviteItem } from '../spaces'

const router = useRouter()
const { user, signOut } = useAuth()
const store = useSpaces()

const newUid = ref('')
const newName = ref('')
const creating = ref(false)
const createError = ref('')
const inviteError = ref('')
const accepting = ref('')

onMounted(() => {
  store.ensureLoaded()
})

async function handleCreate() {
  createError.value = ''
  creating.value = true
  try {
    const space = await store.createSpace(newUid.value, newName.value)
    newUid.value = ''
    newName.value = ''
    router.push(`/s/${space.uid}`)
  } catch (e) {
    createError.value = e instanceof Error ? e.message : 'スペースの作成に失敗しました'
  } finally {
    creating.value = false
  }
}

async function handleAccept(invite: InviteItem) {
  inviteError.value = ''
  accepting.value = invite.spaceId
  try {
    await store.acceptInvite(invite)
  } catch (e) {
    inviteError.value = e instanceof Error ? e.message : '招待の受諾に失敗しました'
  } finally {
    accepting.value = ''
  }
}

async function handleDecline(invite: InviteItem) {
  if (!window.confirm(`「${invite.spaceName || invite.spaceUid}」への招待を辞退します。よろしいですか？`)) return
  inviteError.value = ''
  try {
    await store.declineInvite(invite)
  } catch (e) {
    inviteError.value = e instanceof Error ? e.message : '招待の辞退に失敗しました'
  }
}
</script>

<template>
  <div class="mx-auto max-w-2xl p-8">
    <div class="mb-6 flex items-center justify-between">
      <div>
        <h1 class="text-2xl font-semibold text-slate-800">スペース</h1>
        <p class="mt-1 text-sm text-slate-500">{{ user?.email }}</p>
      </div>
      <button class="btn-secondary" @click="signOut">ログアウト</button>
    </div>

    <p v-if="store.loading.value" class="py-8 text-center text-sm text-slate-500">
      読み込み中...
    </p>
    <p
      v-else-if="store.error.value"
      class="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700"
    >
      {{ store.error.value }}
    </p>

    <template v-else>
      <!-- 招待 -->
      <section v-if="store.invites.value.length" class="mb-6">
        <h2 class="mb-2 text-sm font-semibold text-slate-700">あなた宛の招待</h2>
        <p v-if="inviteError" class="mb-2 rounded-md bg-red-50 px-4 py-2 text-sm text-red-700">
          {{ inviteError }}
        </p>
        <ul class="space-y-2">
          <li
            v-for="invite in store.invites.value"
            :key="invite.spaceId + invite.email"
            class="flex items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50 p-4"
          >
            <div class="min-w-0 flex-1">
              <p class="font-medium text-slate-800">
                {{ invite.spaceName || invite.spaceUid || invite.spaceId }}
              </p>
              <p class="text-xs text-slate-500">
                ロール: {{ invite.role === 'owner' ? 'オーナー' : 'エディタ' }}
              </p>
            </div>
            <button
              class="btn-primary"
              :disabled="accepting === invite.spaceId"
              @click="handleAccept(invite)"
            >
              {{ accepting === invite.spaceId ? '参加中...' : '参加する' }}
            </button>
            <button class="btn-secondary" @click="handleDecline(invite)">辞退</button>
          </li>
        </ul>
      </section>

      <!-- スペース一覧 -->
      <section class="mb-8">
        <h2 class="mb-2 text-sm font-semibold text-slate-700">参加中のスペース</h2>
        <div
          v-if="store.spaces.value.length === 0"
          class="rounded-lg border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500"
        >
          まだスペースがありません。下のフォームから最初のスペースを作成してください。
        </div>
        <ul v-else class="space-y-2">
          <li v-for="space in store.spaces.value" :key="space.spaceId">
            <RouterLink
              :to="`/s/${space.uid}`"
              class="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300"
            >
              <div class="min-w-0 flex-1">
                <p class="font-medium text-slate-800">{{ space.name }}</p>
                <p class="font-mono text-xs text-slate-400">{{ space.uid }}</p>
              </div>
              <span
                class="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600"
              >
                {{ space.role === 'owner' ? 'オーナー' : 'エディタ' }}
              </span>
            </RouterLink>
          </li>
        </ul>
      </section>

      <!-- スペース作成 -->
      <section class="rounded-lg border border-slate-200 bg-white p-5">
        <h2 class="mb-3 text-sm font-semibold text-slate-700">新しいスペースを作成</h2>
        <form class="space-y-3" @submit.prevent="handleCreate">
          <div>
            <label class="label" for="space-uid">spaceUid</label>
            <input
              id="space-uid"
              v-model="newUid"
              type="text"
              class="input font-mono"
              placeholder="例: my-site"
            />
            <p class="mt-1 text-xs text-slate-400">
              英小文字はじまり・英小文字/数字/ハイフン。全体で一意。作成後は変更できません
            </p>
          </div>
          <div>
            <label class="label" for="space-name">スペース名</label>
            <input
              id="space-name"
              v-model="newName"
              type="text"
              class="input"
              placeholder="例: My Site"
            />
          </div>
          <p v-if="createError" class="rounded-md bg-red-50 px-4 py-2 text-sm text-red-700">
            {{ createError }}
          </p>
          <button type="submit" class="btn-primary" :disabled="creating">
            {{ creating ? '作成中...' : 'スペースを作成' }}
          </button>
        </form>
      </section>
    </template>
  </div>
</template>
