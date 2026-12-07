<script setup lang="ts">
import { LifeBuoy } from '@lucide/vue'
import { ref } from 'vue'
import { formatDateTime } from '@/lib/format'
import { useAuthStore } from '@/stores/auth.store'

/** Acesso de suporte (RN-ADM-05): faixa em todas as telas, inclusive no PDV, para ninguém esquecer onde está. */
const auth = useAuthStore()
const leaving = ref(false)
async function leave() {
  leaving.value = true
  // vencido o prazo, a sessão já não existe: sai do mesmo jeito
  await auth.logout().catch(() => null)
  window.location.assign('/admin')
}
</script>

<template>
  <!-- a faixa rola com a página; a moldura fica -->
  <div
    v-if="auth.support"
    class="pointer-events-none fixed inset-0 z-50 border-2 border-amber-400 print:hidden"
    aria-hidden="true"
  />
  <div
    v-if="auth.support"
    role="status"
    class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-amber-400 px-4 py-1.5 text-center text-sm font-medium text-amber-950 print:hidden"
  >
    <span>
      <LifeBuoy class="mr-1 inline size-4" />Suporte em <b>{{ auth.support.company }}</b> · até
      {{ formatDateTime(auth.support.expiresAt) }}
    </span>
    <button type="button" class="underline underline-offset-2" :disabled="leaving" @click="leave">
      Sair do suporte
    </button>
  </div>
</template>
