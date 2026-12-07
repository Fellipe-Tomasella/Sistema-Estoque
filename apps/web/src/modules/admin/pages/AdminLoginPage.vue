<script setup lang="ts">
import { APP_NAME } from '@hyperstore/shared'
import { Building2, LoaderCircle } from '@lucide/vue'
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAdminStore } from '@/stores/admin.store'

const store = useAdminStore()
const router = useRouter()
const route = useRoute()
const email = ref('')
const password = ref('')
const error = ref('')
const busy = ref(false)

async function submit() {
  error.value = ''
  busy.value = true
  try {
    await store.login(email.value, password.value)
    const back = route.query.voltar
    await router.replace(typeof back === 'string' && back.startsWith('/admin') ? back : '/admin')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="flex min-h-svh flex-col items-center justify-center bg-zinc-900 px-4 py-10">
    <p class="mb-6 flex items-center gap-2 text-lg font-semibold text-zinc-50">
      <Building2 class="size-5" /> {{ APP_NAME }} · Administração
    </p>
    <form class="w-full max-w-sm space-y-4 rounded-lg border bg-card p-6" @submit.prevent="submit">
      <div class="space-y-2">
        <Label for="adm-email">E-mail</Label>
        <Input id="adm-email" v-model="email" type="email" autocomplete="username" required />
      </div>
      <div class="space-y-2">
        <Label for="adm-password">Senha</Label>
        <Input id="adm-password" v-model="password" type="password" autocomplete="current-password" required />
      </div>
      <Alert v-if="error" variant="destructive"
        ><AlertDescription>{{ error }}</AlertDescription></Alert
      >
      <Button type="submit" class="w-full" :disabled="busy">
        <LoaderCircle v-if="busy" class="animate-spin" /> Entrar
      </Button>
      <p class="text-center text-sm text-muted-foreground">
        É de uma loja?
        <RouterLink to="/login" class="font-medium text-brand hover:underline">Entre por aqui</RouterLink>
      </p>
    </form>
  </main>
</template>
