<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{
  label: string
  value: string
  /** 複数行（コードスニペット等）は textarea 相当の表示にする */
  multiline?: boolean
}>()

const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  await navigator.clipboard.writeText(props.value)
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = false), 1500)
}
</script>

<template>
  <div>
    <div class="mb-1 flex items-center justify-between">
      <span class="label mb-0">{{ label }}</span>
      <button
        type="button"
        class="rounded px-2 py-0.5 text-xs"
        :class="copied ? 'bg-green-50 text-green-700' : 'text-indigo-600 hover:bg-indigo-50'"
        @click="copy"
      >
        {{ copied ? '✓ コピーしました' : 'コピー' }}
      </button>
    </div>
    <pre
      v-if="multiline"
      class="overflow-x-auto rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs leading-relaxed text-slate-700"
      >{{ value }}</pre>
    <p
      v-else
      class="overflow-x-auto whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700"
    >
      {{ value }}
    </p>
  </div>
</template>
