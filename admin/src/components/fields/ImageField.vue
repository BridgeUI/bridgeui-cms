<script setup lang="ts">
import { ref } from 'vue'
import type { ImageAsset } from '@portfolio-cms/schema'
import { uploadImage } from '../../assets'
import AssetPicker from '../AssetPicker.vue'

const props = defineProps<{ modelValue: ImageAsset | null }>()
const emit = defineEmits<{ 'update:modelValue': [ImageAsset | null] }>()

const uploading = ref(false)
const error = ref('')
const inputRef = ref<HTMLInputElement | null>(null)
const pickerOpen = ref(false)

async function onFile(e: Event) {
  const target = e.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  error.value = ''
  uploading.value = true
  try {
    const asset = await uploadImage(file)
    // 既存の altText を引き継ぐ
    if (props.modelValue?.altText) asset.altText = props.modelValue.altText
    emit('update:modelValue', asset)
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'アップロードに失敗しました'
  } finally {
    uploading.value = false
    if (inputRef.value) inputRef.value.value = ''
  }
}

function onPick(asset: ImageAsset) {
  pickerOpen.value = false
  emit('update:modelValue', asset)
}

function updateAlt(e: Event) {
  if (!props.modelValue) return
  const value = (e.target as HTMLInputElement).value
  emit('update:modelValue', { ...props.modelValue, altText: value })
}

function remove() {
  emit('update:modelValue', null)
}
</script>

<template>
  <div>
    <div v-if="modelValue" class="mb-2 flex items-start gap-3">
      <img
        :src="modelValue.src"
        :alt="modelValue.altText"
        class="h-24 w-24 rounded border border-slate-200 object-cover"
      />
      <div class="flex-1">
        <p class="truncate text-xs text-slate-500">{{ modelValue.fileName }}</p>
        <p class="text-xs text-slate-400">
          {{ modelValue.width ?? '?' }} × {{ modelValue.height ?? '?' }}
        </p>
        <input
          class="input mt-1"
          type="text"
          placeholder="代替テキスト (alt)"
          :value="modelValue.altText"
          @input="updateAlt"
        />
      </div>
    </div>

    <div class="flex items-center gap-2">
      <label class="btn-secondary cursor-pointer">
        {{ modelValue ? '差し替え' : '画像を選択' }}
        <input
          ref="inputRef"
          type="file"
          accept="image/*"
          class="hidden"
          @change="onFile"
        />
      </label>
      <button type="button" class="btn-secondary" @click="pickerOpen = true">
        ライブラリから選択
      </button>
      <button v-if="modelValue" type="button" class="btn-danger" @click="remove">
        削除
      </button>
      <span v-if="uploading" class="text-xs text-slate-500">アップロード中...</span>
    </div>
    <p v-if="error" class="mt-1 text-xs text-red-600">{{ error }}</p>

    <AssetPicker v-if="pickerOpen" @select="onPick" @close="pickerOpen = false" />
  </div>
</template>
