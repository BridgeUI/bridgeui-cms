<script setup lang="ts">
defineProps<{ modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [string] }>()

function onInput(e: Event) {
  emit('update:modelValue', (e.target as HTMLTextAreaElement).value)
}
</script>

<template>
  <div class="grid gap-3 lg:grid-cols-2">
    <textarea
      class="input min-h-[10rem] font-mono text-xs leading-relaxed"
      :value="modelValue"
      spellcheck="false"
      @input="onInput"
    ></textarea>
    <div class="rounded-md border border-slate-200 bg-white p-3">
      <p class="mb-2 text-xs font-medium uppercase text-slate-400">プレビュー</p>
      <div class="prose prose-sm max-w-none" v-html="modelValue"></div>
    </div>
  </div>
</template>
