<script setup lang="ts">
import { computed } from 'vue'
import type { FieldDef, ImageAsset } from '@portfolio-cms/schema'
import HtmlField from './fields/HtmlField.vue'
import ImageField from './fields/ImageField.vue'
import ImageListField from './fields/ImageListField.vue'
import ObjectListField from './fields/ObjectListField.vue'
import RefListField from './fields/RefListField.vue'

const props = defineProps<{ field: FieldDef; modelValue: unknown }>()
const emit = defineEmits<{ 'update:modelValue': [unknown] }>()

function set(value: unknown) {
  emit('update:modelValue', value)
}

// --- typed views on the generic modelValue ---
const asString = computed(() =>
  typeof props.modelValue === 'string' ? props.modelValue : ''
)
const asBool = computed(() => props.modelValue === true)
const asImage = computed(() => (props.modelValue as ImageAsset | null) ?? null)
const asImageList = computed(() => (props.modelValue as ImageAsset[] | null) ?? [])
const asRows = computed(
  () => (props.modelValue as Record<string, unknown>[] | null) ?? []
)
const asRefs = computed(() => (props.modelValue as string[] | null) ?? [])

// date は ISO 文字列。input[type=date] 用に先頭10文字を使う。
const dateValue = computed(() => asString.value.slice(0, 10))

function onDate(e: Event) {
  const v = (e.target as HTMLInputElement).value // YYYY-MM-DD
  set(v ? `${v}T00:00:00.000Z` : '')
}

function onNumber(e: Event) {
  const v = (e.target as HTMLInputElement).value
  set(v === '' ? null : Number(v))
}
</script>

<template>
  <!-- text -->
  <input
    v-if="field.type === 'text'"
    type="text"
    class="input"
    :value="asString"
    @input="set(($event.target as HTMLInputElement).value)"
  />

  <!-- textarea -->
  <textarea
    v-else-if="field.type === 'textarea'"
    class="input min-h-[6rem] font-mono text-sm"
    :value="asString"
    @input="set(($event.target as HTMLTextAreaElement).value)"
  ></textarea>

  <!-- html -->
  <HtmlField
    v-else-if="field.type === 'html'"
    :model-value="asString"
    @update:model-value="set"
  />

  <!-- number -->
  <input
    v-else-if="field.type === 'number'"
    type="number"
    class="input"
    :value="modelValue == null ? '' : (modelValue as number)"
    @input="onNumber"
  />

  <!-- boolean -->
  <label v-else-if="field.type === 'boolean'" class="inline-flex items-center gap-2 text-sm">
    <input
      type="checkbox"
      :checked="asBool"
      @change="set(($event.target as HTMLInputElement).checked)"
    />
    <span class="text-slate-600">有効</span>
  </label>

  <!-- date -->
  <input
    v-else-if="field.type === 'date'"
    type="date"
    class="input max-w-xs"
    :value="dateValue"
    @input="onDate"
  />

  <!-- select -->
  <select
    v-else-if="field.type === 'select'"
    class="input max-w-sm"
    :value="asString"
    @change="set(($event.target as HTMLSelectElement).value)"
  >
    <option value="">（未選択）</option>
    <option v-for="opt in field.options ?? []" :key="opt" :value="opt">{{ opt }}</option>
  </select>

  <!-- image -->
  <ImageField
    v-else-if="field.type === 'image'"
    :model-value="asImage"
    @update:model-value="set"
  />

  <!-- imageList -->
  <ImageListField
    v-else-if="field.type === 'imageList'"
    :model-value="asImageList"
    @update:model-value="set"
  />

  <!-- objectList -->
  <ObjectListField
    v-else-if="field.type === 'objectList'"
    :model-value="asRows"
    :fields="field.fields ?? []"
    @update:model-value="set"
  />

  <!-- refList -->
  <RefListField
    v-else-if="field.type === 'refList'"
    :model-value="asRefs"
    :target-model="field.model ?? ''"
    @update:model-value="set"
  />

  <p v-else class="text-sm text-red-600">未対応のフィールド型: {{ field.type }}</p>
</template>
