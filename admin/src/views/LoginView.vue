<script setup lang="ts">
import { ref } from 'vue'
import { authErrorMessage, useAuth } from '../auth'
import { useEmulators } from '../firebase'

const { signInWithGoogle, signInWithEmail, signUpWithEmail, signInAsTestUser } =
  useAuth()

const mode = ref<'signin' | 'signup'>('signin')
const email = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)
const testEmail = ref('yuji@bridgeui.co')

async function run(action: () => Promise<void>) {
  error.value = ''
  loading.value = true
  try {
    await action()
  } catch (e) {
    error.value = authErrorMessage(e)
  } finally {
    loading.value = false
  }
}

function handleGoogle() {
  return run(() => signInWithGoogle())
}

function handleEmailSubmit() {
  const em = email.value.trim()
  if (!em || !password.value) {
    error.value = 'メールアドレスとパスワードを入力してください'
    return
  }
  return run(() =>
    mode.value === 'signup'
      ? signUpWithEmail(em, password.value)
      : signInWithEmail(em, password.value)
  )
}

function handleTestSignIn() {
  if (!testEmail.value.trim()) return
  return run(() => signInAsTestUser(testEmail.value.trim()))
}
</script>

<template>
  <div class="flex h-full items-center justify-center px-4">
    <div class="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
      <h1 class="mb-1 text-xl font-semibold text-slate-800">Portfolio CMS</h1>
      <p class="mb-6 text-sm text-slate-500">
        {{ mode === 'signup' ? 'アカウントを作成してください' : '管理画面にサインインしてください' }}
      </p>

      <!-- モード切替 -->
      <div class="mb-4 flex rounded-md border border-slate-200 p-0.5 text-sm">
        <button
          type="button"
          class="flex-1 rounded px-3 py-1.5"
          :class="mode === 'signin' ? 'bg-indigo-50 font-medium text-indigo-700' : 'text-slate-500'"
          @click="mode = 'signin'"
        >
          ログイン
        </button>
        <button
          type="button"
          class="flex-1 rounded px-3 py-1.5"
          :class="mode === 'signup' ? 'bg-indigo-50 font-medium text-indigo-700' : 'text-slate-500'"
          @click="mode = 'signup'"
        >
          新規登録
        </button>
      </div>

      <!-- メール / パスワード -->
      <form class="space-y-3" @submit.prevent="handleEmailSubmit">
        <div>
          <label class="label" for="login-email">メールアドレス</label>
          <input
            id="login-email"
            v-model="email"
            type="email"
            class="input"
            autocomplete="email"
            placeholder="you@example.com"
          />
        </div>
        <div>
          <label class="label" for="login-password">パスワード</label>
          <input
            id="login-password"
            v-model="password"
            type="password"
            class="input"
            :autocomplete="mode === 'signup' ? 'new-password' : 'current-password'"
            placeholder="6文字以上"
          />
        </div>
        <button type="submit" class="btn-primary w-full" :disabled="loading">
          {{
            loading
              ? '処理中...'
              : mode === 'signup'
                ? 'アカウントを作成'
                : 'ログイン'
          }}
        </button>
      </form>

      <div class="my-4 flex items-center gap-3 text-xs text-slate-400">
        <span class="h-px flex-1 bg-slate-200"></span>
        または
        <span class="h-px flex-1 bg-slate-200"></span>
      </div>

      <button class="btn-secondary w-full" :disabled="loading" @click="handleGoogle">
        Google でサインイン
      </button>

      <p v-if="error" class="mt-4 text-sm text-red-600">{{ error }}</p>

      <div v-if="useEmulators" class="mt-6 border-t border-slate-100 pt-4">
        <p class="mb-2 text-xs text-slate-400">
          エミュレータ接続中です。ポップアップなしでテストユーザーとして
          サインインできます。
        </p>
        <form class="flex gap-2" @submit.prevent="handleTestSignIn">
          <input
            v-model="testEmail"
            type="email"
            class="input flex-1"
            placeholder="test@example.com"
          />
          <button type="submit" class="btn-secondary whitespace-nowrap" :disabled="loading">
            テストサインイン
          </button>
        </form>
      </div>
    </div>
  </div>
</template>
