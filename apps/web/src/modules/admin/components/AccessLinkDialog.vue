<script setup lang="ts">
import { Check, Copy } from '@lucide/vue'
import { useClipboard } from '@vueuse/core'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { AccessLink } from '../useCompanies'

/** Link para a dona criar a senha (RN-ADM-04). Só aparece aqui: depois de fechar, é preciso gerar outro. */
const link = defineModel<AccessLink | null>('link', { required: true })
defineProps<{ title: string }>()
const { copy, copied } = useClipboard({ legacy: true })
</script>

<template>
  <Dialog :open="!!link" @update:open="(v) => !v && (link = null)">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription>
          {{ link?.name }} ({{ link?.email }}) abre este link, cria a própria senha e entra. Vale por 7 dias e uma vez
          só.
        </DialogDescription>
      </DialogHeader>
      <div class="flex gap-2">
        <Input :model-value="link?.url" readonly aria-label="Link de acesso" @focus="$event.target.select()" />
        <Button @click="copy(link!.url)"
          ><component :is="copied ? Check : Copy" /> {{ copied ? 'Copiado' : 'Copiar' }}</Button
        >
      </div>
      <p class="text-sm text-muted-foreground">
        {{
          link?.emailed
            ? 'Também enviamos por e-mail. Quem tiver o link entra na loja: mande só para a pessoa certa.'
            : 'O e-mail não foi enviado: mande o link você mesmo, só para a pessoa certa.'
        }}
      </p>
    </DialogContent>
  </Dialog>
</template>
