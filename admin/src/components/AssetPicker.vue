<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { ImageAsset } from '@portfolio-cms/schema'
import { currentSpaceUid } from '../space'
import { fetchAssets, isDisplayableAsset, type AssetDoc } from '../assets'

const emit = defineEmits<{ select: [ImageAsset]; close: [] }>()

const assets = ref<AssetDoc[]>([])
const loading = ref(false)
const error = ref('')

onMounted(async () => {
  loading.value = true
  try {
    assets.value = (await fetchAssets(currentSpaceUid.value)).filter(
      isDisplayableAsset
    )
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'アセットの読み込みに失敗しました'
  } finally {
    loading.value = false
  }
})

function pick(asset: AssetDoc) {
  // ライブラリの ImageAsset をそのまま参照（スペース内共有・再利用）。
  // 管理用の付加情報（path / createdAt）はコンテンツへは埋め込まない
  const { _id, src, fileName, fileType, width, height, altText } = asset
  emit('select', {
    _id,
    src,
    fileName,
    fileType: fileType ?? '',
    width: width ?? null,
    height: height ?? null,
    altText: altText ?? ''
  })
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    @click.self="emit('close')"
  >
    <div class="flex max-h-[80vh] w-full max-w-3xl flex-col rounded-lg bg-white shadow-xl">
      <div class="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h2 class="text-sm font-semibold text-slate-800">ライブラリから選択</h2>
        <button type="button" class="btn-secondary px-2 py-1 text-xs" @click="emit('close')">
          閉じる
        </button>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto p-4">
        <p v-if="error" class="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
          {{ error }}
        </p>
        <p v-else-if="loading" class="py-8 text-center text-sm text-slate-500">
          読み込み中...
        </p>
        <p
          v-else-if="assets.length === 0"
          class="rounded-lg border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500"
        >
          ライブラリにアセットがありません。メディアライブラリからアップロードしてください。
        </p>
        <div v-else class="grid grid-cols-3 gap-3 sm:grid-cols-4">
          <button
            v-for="asset in assets"
            :key="asset._id"
            type="button"
            class="overflow-hidden rounded-lg border border-slate-200 text-left hover:border-indigo-400 focus:border-indigo-500 focus:outline-none"
            @click="pick(asset)"
          >
            <img
              :src="asset.src"
              :alt="asset.altText"
              class="h-24 w-full bg-slate-100 object-cover"
              loading="lazy"
            />
            <p class="truncate px-2 py-1 text-xs text-slate-600" :title="asset.fileName">
              {{ asset.fileName }}
            </p>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
