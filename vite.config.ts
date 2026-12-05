import { existsSync } from 'node:fs'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  base: './',
  define: {
    'import.meta.env.HAS_MENU_COVER': existsSync(
      new URL('./public/assets/menu/harbor-night.png', import.meta.url)
    )
  }
})
