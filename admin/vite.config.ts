import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: {
    // PORT 環境変数があれば優先（プレビューツール等がポートを割り当てる場合）
    port: Number(process.env.PORT) || 5173
  }
})
