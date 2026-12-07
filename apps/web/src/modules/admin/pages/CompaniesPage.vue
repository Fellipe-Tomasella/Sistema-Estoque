<script setup lang="ts">
import { ChevronRight, LoaderCircle, Plus } from '@lucide/vue'
import { computed, reactive, ref } from 'vue'
import EmptyState from '@/components/common/EmptyState.vue'
import PageHeader from '@/components/common/PageHeader.vue'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { formatDateTime } from '@/lib/format'
import AccessLinkDialog from '../components/AccessLinkDialog.vue'
import { type AccessLink, useCompanies, useCreateCompany } from '../useCompanies'

/** Empresas (RN-ADM-01): situação, último acesso e uso de cada uma; criar uma nova. */
const { data, isPending, error } = useCompanies()
const search = ref('')
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return (data.value ?? []).filter(
    (c) => !q || [c.name, ...(c.usage?.accounts.map((a) => a.email) ?? [])].some((t) => t.toLowerCase().includes(q)),
  )
})
const summary = computed(() => {
  const all = data.value ?? []
  const suspended = all.filter((c) => c.status === 'suspended').length
  const active = all.length - suspended
  return `${active} ${active === 1 ? 'ativa' : 'ativas'}${suspended ? ` · ${suspended} ${suspended === 1 ? 'suspensa' : 'suspensas'}` : ''}`
})

const creating = ref(false)
const form = reactive({ name: '', ownerName: '', ownerEmail: '', notes: '' })
const link = ref<AccessLink | null>(null)
const create = useCreateCompany()
function open() {
  Object.assign(form, { name: '', ownerName: '', ownerEmail: '', notes: '' })
  creating.value = true
}
function submit() {
  if (create.isPending.value) return
  create.mutate(
    { ...form, notes: form.notes || null },
    {
      onSuccess: ({ access }) => {
        creating.value = false
        link.value = access
      },
    },
  )
}
</script>

<template>
  <PageHeader title="Empresas" :description="data ? summary : undefined">
    <template #actions>
      <Button class="w-full sm:w-auto" @click="open"><Plus /> Nova empresa</Button>
    </template>
  </PageHeader>

  <Input v-model="search" class="mb-4 sm:max-w-sm" placeholder="Buscar por nome ou e-mail" />

  <Card class="gap-0 overflow-hidden p-0 shadow-sm">
    <Skeleton v-if="isPending" class="m-4 h-40" />
    <EmptyState v-else-if="error" title="Não foi possível carregar as empresas" :description="error.message" />
    <EmptyState v-else-if="!filtered.length" title="Nenhuma empresa encontrada" />
    <ul v-else class="divide-y">
      <li v-for="c in filtered" :key="c.id">
        <RouterLink :to="`/admin/empresas/${c.id}`" class="flex items-center gap-3 p-4 hover:bg-muted/50">
          <div class="min-w-0 flex-1 md:flex md:items-center md:gap-6">
            <div class="min-w-0 md:flex-1">
              <p class="flex items-center gap-2">
                <span class="truncate font-medium">{{ c.name }}</span>
                <StatusBadge :tone="c.status === 'active' ? 'success' : 'critical'">
                  {{ c.status === 'active' ? 'Ativa' : 'Suspensa' }}
                </StatusBadge>
              </p>
              <p class="truncate text-sm text-muted-foreground">
                {{ c.usage?.accounts.map((a) => a.email).join(', ') || 'Sem conta de acesso' }}
              </p>
            </div>
            <p class="mt-1 text-sm text-muted-foreground md:mt-0 md:w-52">
              Último acesso:
              <span class="text-foreground">{{ c.usage ? formatDateTime(c.usage.lastAccessAt) || 'nunca' : '—' }}</span>
            </p>
            <p class="text-sm text-muted-foreground md:w-44">
              <template v-if="c.usage">
                {{ c.usage.salesLast30Days }} {{ c.usage.salesLast30Days === 1 ? 'venda' : 'vendas' }} em 30 dias
              </template>
              <template v-else>Banco fora do ar</template>
            </p>
          </div>
          <ChevronRight class="size-4 shrink-0 text-muted-foreground" />
        </RouterLink>
      </li>
    </ul>
  </Card>

  <Dialog :open="creating" @update:open="(v) => !create.isPending.value && (creating = v)">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Nova empresa</DialogTitle>
        <DialogDescription>
          Ela começa vazia e separada das outras. No fim, você recebe o link para a dona criar a senha.
        </DialogDescription>
      </DialogHeader>
      <form id="new-company" class="space-y-4" @submit.prevent="submit">
        <div class="space-y-2">
          <Label for="nc-name">Nome da empresa</Label>
          <Input
            id="nc-name"
            v-model="form.name"
            required
            minlength="2"
            maxlength="120"
            placeholder="Ex.: Ateliê Bia"
          />
        </div>
        <div class="space-y-2">
          <Label for="nc-owner">Nome da dona (ou dono)</Label>
          <Input id="nc-owner" v-model="form.ownerName" required minlength="2" maxlength="120" />
        </div>
        <div class="space-y-2">
          <Label for="nc-email">E-mail de acesso</Label>
          <Input id="nc-email" v-model="form.ownerEmail" type="email" required maxlength="200" />
        </div>
        <div class="space-y-2">
          <Label for="nc-notes">Anotações (só você vê)</Label>
          <Textarea id="nc-notes" v-model="form.notes" rows="2" maxlength="1000" placeholder="Telefone, combinado…" />
        </div>
      </form>
      <DialogFooter class="gap-2">
        <Button variant="outline" :disabled="create.isPending.value" @click="creating = false">Cancelar</Button>
        <Button type="submit" form="new-company" :disabled="create.isPending.value">
          <LoaderCircle v-if="create.isPending.value" class="animate-spin" />
          {{ create.isPending.value ? 'Criando…' : 'Criar empresa' }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <AccessLinkDialog v-model:link="link" title="Empresa criada" />
</template>
