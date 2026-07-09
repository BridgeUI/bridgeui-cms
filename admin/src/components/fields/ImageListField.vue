<script setup lang="ts">
import { ref } from 'vue'
import type { ImageAsset } from '@portfolio-cms/schema'
import { uploadImage } from '../../assets'
import AssetPicker from '../AssetPicker.vue'

const props = defineProps<{ modelValue: ImageAsset[] | null }>()
const emit = defineEmits<{ 'update:modelValue': [ImageAsset[]] }>()

const uploading = ref(false)
const error = ref('')
const inputRef = ref<HTMLInputElement | null>(null)
const pickerOpen = ref(false)

function list(): ImageAsset[] {
  return props.modelValue ? [...props.modelValue] : []
}

async function onFiles(e: Event) {
  const target = e.target as HTMLInputElement
  const files = Array.from(target.files ?? [])
  if (!files.length) return
  error.value = ''
  uploading.value = true
  try {
    const uploaded: ImageAsset[] = []
    for (const file of files) {
      uploaded.push(await uploadImage(file))
    }
    emit('update:modelValue', [...list(), ...uploaded])
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'アップロードに失敗しました'
  } finally {
    uploading.value = false
    if (inputRef.value) inputRef.value.value = ''
  }
}

function onPick(asset: ImageAsset) {
  pickerOpen.value = false
  emit('update:modelValue', [...list(), asset])
}

function updateAlt(index: number, value: string) {
  const next = list()
  next[index] = { ...next[index], altText: value }
  emit('update:modelValue', next)
}

function remove(index: number) {
  const next = list()
  next.splice(index, 1)
  emit('update:modelValue', next)
}

function move(index: number, dir: -1 | 1) {
  const next = list()
  const to = index + dir
  if (to < 0 || to >= next.length) return
  ;[next[index], next[to]] = [next[to], next[index]]
  emit('update:modelValue', next)
}
</script>

<template>
  <div>
    <ul class="mb-2 space-y-2">
      <li
        v-for="(img, index) in list()"
        :key="`${img._id}-${index}`"
        class="flex items-start gap-3 rounded border border-slate-200 p-2"
      >
        <img
          :src="img.src"
          :alt="img.altText"
          class="h-20 w-20 flex-shrink-0 rounded object-cover"
        />
        <div class="min-w-0 flex-1">
          <p class="truncate text-xs text-slate-500">{{ img.fileName }}</p>
          <input
            class="input mt-1"
            type="text"
            placeholder="代替テキスト (alt)"
            :value="img.altText"
            @input="updateAlt(index, ($event.target as HTMLInputElement).value)"
          />
        </div>
        <div class="flex flex-col gap-1">
          <button
            type="button"
            class="btn-secondary px-2 py-1"
            :disabled="index === 0"
            @click="move(index, -1)"
          >
            ↑
          </button>
          <button
            type="button"
            class="btn-secondary px-2 py-1"
            :disabled="index === list().length - 1"
            @click="move(index, 1)"
          >
            ↓
          </button>
          <button type="button" class="btn-danger px-2 py-1" @click="remove(index)">
            ✕
          </button>
        </div>
      </li>
    </ul>

    <div class="flex items-center gap-2">
      <label class="btn-secondary cursor-pointer">
        画像を追加
        <input
          ref="inputRef"
          type="file"
          accept="image/*"
          multiple
          class="hidden"
          @change="onFiles"
        />
      </label>
      <button type="button" class="btn-secondary" @click="pickerOpen = true">
        ライブラリから選択
      </button>
      <span v-if="uploading" class="text-xs text-slate-500">アップロード中...</span>
    </div>
    <p v-if="error" class="mt-1 text-xs text-red-600">{{ error }}</p>

    <AssetPicker v-if="pickerOpen" @select="onPick" @close="pickerOpen = false" />
  </div>
</template>
