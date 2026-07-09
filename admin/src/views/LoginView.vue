<script setup lang="ts">
import { ref } from 'vue'
import { useAuth } from '../auth'
import { useEmulators } from '../firebase'

const { signIn, signInAsTestUser } = useAuth()
const error = ref('')
const loading = ref(false)
const testEmail = ref('yuji@bridgeui.co')

async function handleSignIn() {
  error.value = ''
  loading.value = true
  try {
    await signIn()
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'サインインに失敗しました'
  } finally {
    loading.value = false
  }
}

async function handleTestSignIn() {
  if (!testEmail.value.trim()) return
  error.value = ''
  loading.value = true
  try {
    await signInAsTestUser(testEmail.value.trim())
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'サインインに失敗しました'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="flex h-full items-center justify-center px-4">
    <div class="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
      <h1 class="mb-1 text-xl font-semibold text-slate-800">Portfolio CMS</h1>
      <p class="mb-6 text-sm text-slate-500">管理画面にサインインしてください</p>

      <button class="btn-primary w-full" :disabled="loading" @click="handleSignIn">
        {{ loading ? 'サインイン中...' : 'Google でサインイン' }}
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
