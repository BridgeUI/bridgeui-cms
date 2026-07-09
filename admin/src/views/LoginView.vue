<script setup lang="ts">
import { ref } from 'vue'
import { useAuth } from '../auth'
import { useEmulators } from '../firebase'

const { signIn } = useAuth()
const error = ref('')
const loading = ref(false)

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

      <p v-if="useEmulators" class="mt-6 border-t border-slate-100 pt-4 text-xs text-slate-400">
        エミュレータ接続中です。Emulator UI
        (<span class="font-mono">http://127.0.0.1:4000</span>)
        の Authentication タブから任意のユーザーを作成してサインインできます。
      </p>
    </div>
  </div>
</template>
