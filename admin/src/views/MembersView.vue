<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc
} from 'firebase/firestore'
import { auth, db } from '../firebase'
import { resolveSpaceId } from '../space'
import { useMembership } from '../membership'

interface MemberRow {
  uid: string
  email: string
  role: 'owner' | 'editor'
}

interface InviteRow {
  email: string
  role: 'owner' | 'editor'
}

const route = useRoute()
const membership = useMembership()
const spaceUid = () => String(route.params.spaceUid ?? '')

const members = ref<MemberRow[]>([])
const invites = ref<InviteRow[]>([])
const loading = ref(false)
const error = ref('')

const inviteEmail = ref('')
const inviteRole = ref<'owner' | 'editor'>('editor')
const inviting = ref(false)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const spaceId = await resolveSpaceId(spaceUid())
    const [memberSnap, inviteSnap] = await Promise.all([
      getDocs(collection(db, 'spaces', spaceId, 'members')),
      getDocs(collection(db, 'spaces', spaceId, 'invites'))
    ])
    members.value = memberSnap.docs
      .map((d) => ({
        uid: d.id,
        email: (d.data().email as string) ?? '',
        role: d.data().role === 'owner' ? ('owner' as const) : ('editor' as const)
      }))
      .sort((a, b) => a.email.localeCompare(b.email))
    invites.value = inviteSnap.docs
      .map((d) => ({
        email: d.id,
        role: d.data().role === 'owner' ? ('owner' as const) : ('editor' as const)
      }))
      .sort((a, b) => a.email.localeCompare(b.email))
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : 'メンバー一覧の読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

watch(() => route.params.spaceUid, load, { immediate: true })

async function handleInvite() {
  error.value = ''
  const email = inviteEmail.value.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    error.value = 'メールアドレスの形式が正しくありません'
    return
  }
  if (members.value.some((m) => m.email.toLowerCase() === email)) {
    error.value = 'このメールアドレスのユーザーは既にメンバーです'
    return
  }
  inviting.value = true
  try {
    const spaceId = await resolveSpaceId(spaceUid())
    // 招待ドキュメント（doc id = メールアドレス小文字）。
    // spaceUid / spaceName は招待された側の表示用に非正規化して持たせる
    const spaceSnap = await getDoc(doc(db, 'spaces', spaceId))
    await setDoc(doc(db, 'spaces', spaceId, 'invites', email), {
      email,
      role: inviteRole.value,
      invitedBy: auth.currentUser?.uid ?? null,
      spaceUid: spaceUid(),
      spaceName: spaceSnap.exists() ? ((spaceSnap.data().name as string) ?? '') : '',
      createdAt: new Date().toISOString()
    })
    inviteEmail.value = ''
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '招待の作成に失敗しました'
  } finally {
    inviting.value = false
  }
}

async function cancelInvite(invite: InviteRow) {
  error.value = ''
  try {
    const spaceId = await resolveSpaceId(spaceUid())
    await deleteDoc(doc(db, 'spaces', spaceId, 'invites', invite.email))
    invites.value = invites.value.filter((i) => i.email !== invite.email)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '招待の取り消しに失敗しました'
  }
}

async function changeRole(member: MemberRow, e: Event) {
  error.value = ''
  const role = (e.target as HTMLSelectElement).value as 'owner' | 'editor'
  if (member.uid === auth.currentUser?.uid && role !== 'owner') {
    error.value = '自分自身のオーナー権限は変更できません'
    await load()
    return
  }
  try {
    const spaceId = await resolveSpaceId(spaceUid())
    await updateDoc(doc(db, 'spaces', spaceId, 'members', member.uid), { role })
    member.role = role
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'ロールの変更に失敗しました'
    await load()
  }
}

async function removeMember(member: MemberRow) {
  error.value = ''
  if (member.uid === auth.currentUser?.uid) {
    error.value = '自分自身は削除できません'
    return
  }
  if (
    !window.confirm(
      `メンバー「${member.email || member.uid}」をこのスペースから削除します。よろしいですか？`
    )
  ) {
    return
  }
  try {
    const spaceId = await resolveSpaceId(spaceUid())
    await deleteDoc(doc(db, 'spaces', spaceId, 'members', member.uid))
    members.value = members.value.filter((m) => m.uid !== member.uid)
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'メンバーの削除に失敗しました'
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl p-8">
    <h1 class="mb-4 text-xl font-semibold text-slate-800">メンバー管理</h1>

    <p
      v-if="membership.role.value !== 'owner'"
      class="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-700"
    >
      メンバー管理はスペースのオーナーのみ利用できます。
    </p>

    <template v-else>
      <p v-if="error" class="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
        {{ error }}
      </p>

      <p v-if="loading" class="py-8 text-center text-sm text-slate-500">読み込み中...</p>

      <template v-else>
        <!-- メンバー一覧 -->
        <section class="mb-6 overflow-hidden rounded-lg border border-slate-200 bg-white">
          <table class="w-full text-left text-sm">
            <thead class="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th class="px-4 py-3 font-medium">メンバー</th>
                <th class="w-36 px-4 py-3 font-medium">ロール</th>
                <th class="w-20 px-4 py-3"></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="member in members" :key="member.uid">
                <td class="px-4 py-3">
                  <p class="font-medium text-slate-800">{{ member.email || '（メール未登録）' }}</p>
                  <p class="font-mono text-xs text-slate-400">{{ member.uid }}</p>
                </td>
                <td class="px-4 py-3">
                  <select
                    class="input py-1"
                    :value="member.role"
                    @change="changeRole(member, $event)"
                  >
                    <option value="owner">オーナー</option>
                    <option value="editor">エディタ</option>
                  </select>
                </td>
                <td class="px-4 py-3 text-right">
                  <button class="btn-danger px-2 py-1" @click="removeMember(member)">
                    削除
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <!-- 招待 -->
        <section class="rounded-lg border border-slate-200 bg-white p-5">
          <h2 class="mb-3 text-sm font-semibold text-slate-700">メールで招待</h2>
          <form class="flex flex-wrap items-end gap-2" @submit.prevent="handleInvite">
            <div class="min-w-[16rem] flex-1">
              <label class="label" for="invite-email">メールアドレス</label>
              <input
                id="invite-email"
                v-model="inviteEmail"
                type="email"
                class="input"
                placeholder="member@example.com"
              />
            </div>
            <div>
              <label class="label" for="invite-role">ロール</label>
              <select id="invite-role" v-model="inviteRole" class="input">
                <option value="editor">エディタ</option>
                <option value="owner">オーナー</option>
              </select>
            </div>
            <button type="submit" class="btn-primary" :disabled="inviting">
              {{ inviting ? '招待中...' : '招待する' }}
            </button>
          </form>
          <p class="mt-2 text-xs text-slate-400">
            招待されたユーザーは、同じメールアドレスでログインするとスペース一覧に招待が表示されます。
          </p>

          <ul v-if="invites.length" class="mt-4 space-y-1 border-t border-slate-100 pt-3">
            <li
              v-for="invite in invites"
              :key="invite.email"
              class="flex items-center gap-3 text-sm"
            >
              <span class="flex-1 text-slate-700">{{ invite.email }}</span>
              <span class="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                {{ invite.role === 'owner' ? 'オーナー' : 'エディタ' }}（招待中）
              </span>
              <button class="btn-secondary px-2 py-0.5 text-xs" @click="cancelInvite(invite)">
                取り消し
              </button>
            </li>
          </ul>
        </section>
      </template>
    </template>
  </div>
</template>
