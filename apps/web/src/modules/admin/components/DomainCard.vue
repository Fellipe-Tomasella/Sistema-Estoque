<script setup lang="ts">
import { domainHosts } from '@hyperstore/shared'
import { Copy, ExternalLink, Globe, LoaderCircle, RefreshCw, Trash2 } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import StatusBadge from '@/components/common/StatusBadge.vue'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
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
import { type DomainStatus, useCompanyDomain } from '../useCompanies'

/** Site da empresa e o domínio próprio dele (RN-ADM-07): cadastrar, ver o que configurar no DNS e conferir. */
const props = defineProps<{ companyId: string; siteSlug: string | null }>()
const { query, save, check } = useCompanyDomain(props.companyId)
const status = computed(() => query.data.value)

const input = ref('')
const removing = ref(false)
const pointed = computed(() => status.value?.hosts.some((h) => h.pointed) ?? false)
const badge = computed(() => {
  if (status.value?.live) return { tone: 'success' as const, label: 'No ar' }
  return pointed.value
    ? { tone: 'warning' as const, label: 'Preparando HTTPS' }
    : { tone: 'warning' as const, label: 'Aguardando DNS' }
})

// ao abrir a tela com um domínio que ainda não entrou no ar, confere na hora
let checked = ''
watch(
  status,
  (s) => {
    if (!s?.domain || !s.serverIp || s.live || checked === s.domain) return
    checked = s.domain
    check.mutate()
  },
  { immediate: true },
)

/** Nome do registro como os painéis de DNS pedem: `@` no domínio principal, `www`, ou o subdomínio. */
function recordName(host: string) {
  const domain = status.value!.domain!
  if (host !== domain) return 'www'
  return domainHosts(domain).length > 1 ? '@' : domain.split('.')[0]!
}
function hostText(h: DomainStatus['hosts'][number]) {
  if (h.dns?.state === 'other') return `Aponta para outro lugar: ${h.dns.found.join(', ')}`
  if (h.dns?.state === 'missing') return 'Ainda sem apontamento'
  if (h.dns?.state === 'unknown') return 'O DNS não respondeu agora'
  return h.pointed ? 'Apontado' : 'Não conferido'
}
async function copy(text: string) {
  await navigator.clipboard.writeText(text)
  toast.success('Copiado.')
}
const submit = () =>
  save.mutate(input.value, {
    onSuccess: () => {
      input.value = ''
      toast.success('Domínio salvo. Agora configure o DNS.')
    },
  })
const remove = () =>
  save.mutate(null, {
    onSuccess: () => {
      removing.value = false
      checked = ''
      toast.success('Domínio removido.')
    },
  })
</script>

<template>
  <Card class="gap-3 p-4 text-sm shadow-sm">
    <div class="flex items-center justify-between gap-2">
      <h2 class="flex items-center gap-2 text-base font-semibold">
        <Globe class="size-4 text-brand" /> Site e domínio
      </h2>
      <StatusBadge v-if="status?.domain" :tone="badge.tone">{{ badge.label }}</StatusBadge>
    </div>

    <p v-if="!siteSlug" class="text-muted-foreground">
      Esta empresa ainda não configurou o site (Configurações → Loja virtual). O domínio pode ser preparado antes.
    </p>
    <p v-else>
      <span class="text-muted-foreground">Endereço no sistema: </span>
      <a :href="`/${siteSlug}`" target="_blank" class="inline-flex items-center gap-1 text-brand hover:underline">
        /{{ siteSlug }} <ExternalLink class="size-3.5" />
      </a>
    </p>

    <template v-if="status && !status.domain">
      <form class="space-y-2" @submit.prevent="submit">
        <Label for="domain">Domínio próprio da loja</Label>
        <div class="flex gap-2">
          <Input
            id="domain"
            v-model="input"
            required
            placeholder="sualoja.com.br"
            autocapitalize="off"
            class="min-w-0"
          />
          <Button type="submit" :disabled="save.isPending.value">
            <LoaderCircle v-if="save.isPending.value" class="animate-spin" /> Salvar
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">
          O domínio precisa já estar comprado (no Registro.br, por exemplo). O endereço no sistema continua funcionando.
        </p>
      </form>
    </template>

    <template v-else-if="status">
      <div class="flex items-center justify-between gap-2">
        <a
          v-if="status.live"
          :href="status.siteUrl!"
          target="_blank"
          class="inline-flex min-w-0 items-center gap-1 text-base font-medium break-all text-brand hover:underline"
        >
          {{ status.domain }} <ExternalLink class="size-4 shrink-0" />
        </a>
        <p v-else class="min-w-0 text-base font-medium break-all">{{ status.domain }}</p>
        <Button variant="ghost" size="icon" aria-label="Remover domínio" @click="removing = true"><Trash2 /></Button>
      </div>

      <p v-if="!status.serverIp" class="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
        Falta informar o IP do servidor: preencha <code>SERVER_IP</code> na stack e atualize.
      </p>
      <template v-else>
        <p v-if="!status.live && !pointed">
          No lugar onde o domínio foi comprado, abra a zona de DNS e crie
          {{ status.hosts.length > 1 ? 'estes registros' : 'este registro' }}. Apague os registros A e AAAA antigos dos
          mesmos nomes. No Cloudflare, deixe a nuvem cinza (somente DNS).
        </p>
        <p v-else-if="!status.live">
          O domínio já aponta para cá. O certificado HTTPS costuma sair em alguns minutos; a conferência é automática.
        </p>
        <ul class="divide-y rounded-lg border">
          <li v-for="h in status.hosts" :key="h.host" class="space-y-1 p-3">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span><span class="text-muted-foreground">Tipo</span> <strong>A</strong></span>
              <span
                ><span class="text-muted-foreground">Nome</span> <strong>{{ recordName(h.host) }}</strong></span
              >
              <span class="inline-flex items-center gap-1">
                <span class="text-muted-foreground">Valor</span> <strong class="tabular">{{ status.serverIp }}</strong>
                <button
                  type="button"
                  class="p-1 text-muted-foreground hover:text-foreground"
                  aria-label="Copiar o IP"
                  @click="copy(status.serverIp!)"
                >
                  <Copy class="size-3.5" />
                </button>
              </span>
            </div>
            <p class="text-xs break-words" :class="h.pointed ? 'text-emerald-700' : 'text-muted-foreground'">
              {{ h.host }}: {{ hostText(h) }}
            </p>
          </li>
        </ul>
        <Button
          variant="outline"
          size="sm"
          class="self-start"
          :disabled="check.isPending.value"
          @click="check.mutate()"
        >
          <RefreshCw :class="check.isPending.value && 'animate-spin'" /> Conferir agora
        </Button>
        <p v-if="!status.live" class="text-xs text-muted-foreground">
          O DNS pode levar de minutos a 24 horas. O sistema confere sozinho a cada 5 minutos.
        </p>
      </template>
    </template>

    <Dialog v-model:open="removing">
      <DialogContent class="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Remover {{ status?.domain }}?</DialogTitle>
          <DialogDescription>
            O site deixa de abrir por esse domínio{{ siteSlug ? ` e continua em /${siteSlug}` : '' }}. Você pode
            cadastrar de novo depois.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter class="gap-2">
          <Button variant="outline" @click="removing = false">Cancelar</Button>
          <Button variant="destructive" :disabled="save.isPending.value" @click="remove">Remover</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </Card>
</template>
