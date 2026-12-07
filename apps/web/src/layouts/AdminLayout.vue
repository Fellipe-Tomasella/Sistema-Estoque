<script setup lang="ts">
import { APP_NAME } from '@hyperstore/shared'
import { Building2, KeyRound, LogOut } from '@lucide/vue'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import OfflineBanner from '@/components/common/OfflineBanner.vue'
import { Button } from '@/components/ui/button'
import AdminPasswordDialog from '@/modules/admin/components/AdminPasswordDialog.vue'
import { useAdminStore } from '@/stores/admin.store'

/** Painel de administração: layout próprio, escuro no topo, para não confundir com o painel de uma loja. */
const store = useAdminStore()
const router = useRouter()
const passwordOpen = ref(false)

async function logout() {
  await store.logout()
  router.push('/admin/entrar')
}
</script>

<template>
  <div class="min-h-svh bg-background">
    <OfflineBanner />
    <header class="sticky top-0 z-30 bg-zinc-900 text-zinc-50">
      <div class="mx-auto flex h-14 max-w-6xl items-center gap-1 px-4 md:px-6">
        <RouterLink to="/admin" class="flex min-w-0 items-center gap-2 font-semibold">
          <Building2 class="size-5 shrink-0" /> <span class="truncate">{{ APP_NAME }} · Administração</span>
        </RouterLink>
        <span class="mr-2 ml-auto hidden truncate text-sm text-zinc-400 sm:block">{{ store.admin?.email }}</span>
        <Button
          variant="ghost"
          size="icon"
          class="ml-auto hover:bg-zinc-800 hover:text-zinc-50 sm:ml-0"
          aria-label="Trocar minha senha"
          title="Trocar minha senha"
          @click="passwordOpen = true"
        >
          <KeyRound />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          class="hover:bg-zinc-800 hover:text-zinc-50"
          aria-label="Sair"
          title="Sair"
          @click="logout"
        >
          <LogOut />
        </Button>
      </div>
    </header>
    <main class="mx-auto max-w-6xl px-4 py-6 md:px-6"><RouterView /></main>
    <AdminPasswordDialog v-model:open="passwordOpen" />
  </div>
</template>
