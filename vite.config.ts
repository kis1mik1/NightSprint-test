import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'
// Адрес сервера по умолчанию; попадает и в клиент, и в connect-src политики безопасности в index.html.
process.env.VITE_API_URL ??= 'http://localhost:3000'
export default defineConfig({plugins: [vue()], base: './'})
