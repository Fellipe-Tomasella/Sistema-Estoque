<script setup lang="ts">
import { useMutation } from '@tanstack/vue-query'
import { reactive, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { client, unwrap } from '@/lib/api'

const open = defineModel<boolean>('open', { required: true })
const form = reactive({ current: '', next: '', confirm: '' })
watch(open, () => Object.assign(form, { current: '', next: '', confirm: '' }))

const save = useMutation({
  mutationFn: () => unwrap(client.admin['change-password'].post({ current: form.current, next: form.next })),
  onSuccess: () => {
    toast.success('Senha trocada. Os outros aparelhos precisam entrar de novo.')
    open.value = false
  },
})
function submit() {
  if (form.next.length < 12) return toast.error('A nova senha precisa ter pelo menos 12 caracteres.')
  if (form.next !== form.confirm) return toast.error('As senhas não conferem.')
  save.mutate()
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>Trocar minha senha</DialogTitle>
        <DialogDescription>Esta conta alcança todas as empresas: use uma senha só dela.</DialogDescription>
      </DialogHeader>
      <form id="admin-password" class="space-y-4" @submit.prevent="submit">
        <div class="space-y-2">
          <Label for="ap-current">Senha atual</Label>
          <Input id="ap-current" v-model="form.current" type="password" autocomplete="current-password" required />
        </div>
        <div class="space-y-2">
          <Label for="ap-next">Nova senha (mínimo 12 caracteres)</Label>
          <Input id="ap-next" v-model="form.next" type="password" autocomplete="new-password" required />
        </div>
        <div class="space-y-2">
          <Label for="ap-confirm">Repita a nova senha</Label>
          <Input id="ap-confirm" v-model="form.confirm" type="password" autocomplete="new-password" required />
        </div>
      </form>
      <DialogFooter class="gap-2">
        <Button variant="outline" @click="open = false">Cancelar</Button>
        <Button type="submit" form="admin-password" :disabled="save.isPending.value">Salvar</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
