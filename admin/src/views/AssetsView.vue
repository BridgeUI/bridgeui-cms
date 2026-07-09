<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  deleteAsset,
  fetchAssets,
  updateAssetAlt,
  uploadImage,
  type AssetDoc
} from '../assets'
import { useMembership } from '../membership'

const route = useRoute()
const membership = useMembership()
const spaceUid = () => String(route.params.spaceUid ?? '')

const assets = ref<AssetDoc[]>([])
const loading = ref(false)
const error = ref('')
const uploading = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)

/** altText の編集ドラフト（assetId → 入力値） */
const altDrafts = ref<Record<string, string>>({})
const savingAlt = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    assets.value = await fetchAssets(spaceUid())
    altDrafts.value = Object.fromEntries(
      assets.value.map((a) => [a._id, a.altText ?? ''])
    )
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'アセットの読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

watch(() => route.params.spaceUid, load, { immediate: true })

async function onFiles(e: Event) {
  const target = e.target as HTMLInputElement
  const files = Array.from(target.files ?? [])
  if (!files.length) return
  error.value = ''
  uploading.value = true
  try {
    for (const file of files) {
      await uploadImage(file, spaceUid())
    }
    await load()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'アップロードに失敗しました'
  } finally {
    uploading.value = false
    if (inputRef.value) inputRef.value.value = ''
  }
}

async function saveAlt(asset: AssetDoc) {
  const draft = altDrafts.value[asset._id] ?? ''
  if (draft === (asset.altText ?? '')) return
  savingAlt.value = asset._id
  error.value = ''
  try {
    await updateAssetAlt(spaceUid(), asset._id, draft)
    asset.altText = draft
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'altText の保存に失敗しました'
  } finally {
    savingAlt.value = ''
  }
}

async function handleDelete(asset: AssetDoc) {
  if (
    !window.confirm(
      `「${asset.fileName}」を削除します。このアセットを参照しているコンテンツの画像は表示されなくなります。よろしいですか？`
    )
  ) {
    return
  }
  error.value = ''
  try {
    await deleteAsset(spaceUid(), asset)
    assets.value = assets.value.filter((a) => a._id !== asset._id)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '削除に失敗しました'
  }
}
</script>

<template>
  <div class="mx-auto max-w-5xl p-8">
    <div class="mb-4 flex items-center justify-between">
      <div>
        <h1 class="text-xl font-semibold text-slate-800">メディアライブラリ</h1>
        <p class="mt-1 text-xs text-slate-500">
          スペース内のすべての App で共有・再利用できます
        </p>
      </div>
      <label v-if="membership.canEdit()" class="btn-primary cursor-pointer">
        {{ uploading ? 'アップロード中...' : '＋ 画像をアップロード' }}
        <input
          ref="inputRef"
          type="file"
          accept="image/*"
          multiple
          class="hidden"
          :disabled="uploading"
          @change="onFiles"
        />
      </label>
    </div>

    <p v-if="error" class="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ error }}
    </p>

    <p v-if="loading" class="py-10 text-center text-sm text-slate-500">読み込み中...</p>

    <div
      v-else-if="assets.length === 0"
      class="rounded-lg border border-dashed border-slate-300 py-12 text-center text-sm text-slate-500"
    >
      アセットがありません。「画像をアップロード」から追加してください。
    </div>

    <div v-else class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      <div
        v-for="asset in assets"
        :key="asset._id"
        class="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm"
      >
        <img
          :src="asset.src"
          :alt="asset.altText"
          class="h-32 w-full bg-slate-100 object-cover"
          loading="lazy"
        />
        <div class="space-y-1 p-2">
          <p class="truncate text-xs text-slate-600" :title="asset.fileName">
            {{ asset.fileName }}
          </p>
          <p class="text-xs text-slate-400">
            {{ asset.width ?? '?' }} × {{ asset.height ?? '?' }}
          </p>
          <div v-if="membership.canEdit()" class="flex items-center gap-1">
            <input
              v-model="altDrafts[asset._id]"
              type="text"
              class="input px-2 py-1 text-xs"
              placeholder="代替テキスト (alt)"
              @keydown.enter.prevent="saveAlt(asset)"
              @blur="saveAlt(asset)"
            />
            <span v-if="savingAlt === asset._id" class="text-xs text-slate-400">…</span>
          </div>
          <div v-if="membership.canEdit()" class="pt-1 text-right">
            <button class="btn-danger px-2 py-0.5 text-xs" @click="handleDelete(asset)">
              削除
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
