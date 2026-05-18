import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import 'element-plus/dist/index.css'
import * as ElementPlusIconsVue from '@element-plus/icons-vue'
import router from './router'
import { setupMockAdapter } from './mock/handler'
import App from './App.vue'
import './assets/css/tailwind.css'

// Initialize mock data adapter in development
if (import.meta.env.VITE_USE_MOCK === 'true') {
  setupMockAdapter()
}

// Auto-login before app mounts — re-login if no token or token is expired
const existingToken = localStorage.getItem('token')
let needsLogin = !existingToken
if (existingToken) {
  try {
    const payload = JSON.parse(atob(existingToken.split('.')[1]))
    if (payload.exp * 1000 < Date.now()) {
      localStorage.removeItem('token')
      localStorage.removeItem('user')
      needsLogin = true
    }
  } catch {
    localStorage.removeItem('token')
    localStorage.removeItem('user')
    needsLogin = true
  }
}
if (needsLogin) {
  try {
    const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5276'
    const res = await fetch(apiBase + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'demo_hash_admin' }),
    })
    if (res.ok) {
      const data = await res.json()
      localStorage.setItem('token', data.token)
      localStorage.setItem('user', JSON.stringify(data.user))
    } else {
      console.error('Auto-login failed:', res.status, await res.text())
    }
  } catch (err) {
    console.error('Auto-login error:', err)
  }
}

const app = createApp(App)

// Register all Element Plus icons
for (const [key, component] of Object.entries(ElementPlusIconsVue)) {
  app.component(key, component)
}

app.use(createPinia())
app.use(router)
app.use(ElementPlus)
app.mount('#app')
