import { defineStore } from 'pinia'
import { ref } from 'vue'
import { ApiError, client, unwrap } from '@/lib/api'
import { queryClient } from '@/lib/query'

/** Sessão do painel de administração (/admin): conta e cookie próprios, separados dos das lojas (RN-ADM-06). */
export const useAdminStore = defineStore('admin', () => {
  const admin = ref<{ id: string; name: string; email: string } | null>(null)
  const checked = ref(false)

  async function loadSession() {
    try {
      admin.value = (await unwrap(client.admin.me.get())).admin
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error
      admin.value = null
    } finally {
      checked.value = true
    }
  }
  async function login(email: string, password: string) {
    admin.value = (await unwrap(client.admin.login.post({ email, password }))).admin
    checked.value = true
  }
  async function logout() {
    await unwrap(client.admin.logout.post())
    admin.value = null
    queryClient.removeQueries({ queryKey: ['admin'] })
  }
  return { admin, checked, loadSession, login, logout }
})
