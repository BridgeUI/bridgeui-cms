<script setup lang="ts">
import type { FieldDef } from '@portfolio-cms/schema'

type Row = Record<string, unknown>

const props = defineProps<{
  modelValue: Row[] | null
  fields: FieldDef[]
}>()
const emit = defineEmits<{ 'update:modelValue': [Row[]] }>()

function list(): Row[] {
  return props.modelValue ? props.modelValue.map((r) => ({ ...r })) : []
}

function emptyRow(): Row {
  const row: Row = {}
  for (const f of props.fields) {
    row[f.uid] = f.type === 'boolean' ? false : f.type === 'number' ? null : ''
  }
  return row
}

function addRow() {
  emit('update:modelValue', [...list(), emptyRow()])
}

function removeRow(index: number) {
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

function update(index: number, uid: string, value: unknown) {
  const next = list()
  next[index] = { ...next[index], [uid]: value }
  emit('update:modelValue', next)
}

function strVal(row: Row, uid: string): string {
  const v = row[uid]
  return v == null ? '' : String(v)
}

function boolVal(row: Row, uid: string): boolean {
  return row[uid] === true
}
</script>

<template>
  <div>
    <ul class="space-y-3">
      <li
        v-for="(row, index) in list()"
        :key="index"
        class="rounded border border-slate-200 p-3"
      >
        <div class="flex items-start gap-3">
          <div class="grid flex-1 gap-2">
            <div v-for="sub in fields" :key="sub.uid">
              <label class="mb-1 block text-xs font-medium text-slate-600">
                {{ sub.label }}
              </label>

              <textarea
                v-if="sub.type === 'textarea'"
                class="input font-mono"
                rows="2"
                :value="strVal(row, sub.uid)"
                @input="update(index, sub.uid, ($event.target as HTMLTextAreaElement).value)"
              ></textarea>

              <label v-else-if="sub.type === 'boolean'" class="inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  :checked="boolVal(row, sub.uid)"
                  @change="update(index, sub.uid, ($event.target as HTMLInputElement).checked)"
                />
                <span class="text-slate-600">有効</span>
              </label>

              <input
                v-else-if="sub.type === 'number'"
                type="number"
                class="input"
                :value="strVal(row, sub.uid)"
                @input="
                  update(
                    index,
                    sub.uid,
                    ($event.target as HTMLInputElement).value === ''
                      ? null
                      : Number(($event.target as HTMLInputElement).value)
                  )
                "
              />

              <input
                v-else
                type="text"
                class="input"
                :value="strVal(row, sub.uid)"
                @input="update(index, sub.uid, ($event.target as HTMLInputElement).value)"
              />
            </div>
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
            <button type="button" class="btn-danger px-2 py-1" @click="removeRow(index)">
              ✕
            </button>
          </div>
        </div>
      </li>
    </ul>

    <button type="button" class="btn-secondary mt-2" @click="addRow">＋ 行を追加</button>
  </div>
</template>
