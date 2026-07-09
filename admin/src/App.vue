<script setup lang="ts">
import { useAuth } from './auth'
import LoginView from './views/LoginView.vue'

const { user, authReady } = useAuth()
</script>

<template>
  <div class="h-full">
    <div
      v-if="!authReady"
      class="flex h-full items-center justify-center text-slate-500"
    >
      読み込み中...
    </div>
    <LoginView v-else-if="!user" />
    <RouterView v-else />
  </div>
</template>
