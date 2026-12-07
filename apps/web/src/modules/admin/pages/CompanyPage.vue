<script setup lang="ts">
import { ArrowLeft, KeyRound, LifeBuoy, LoaderCircle, Pencil, Play, Ban, Trash2 } from '@lucide/vue'
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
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
import { formatDate, formatDateTime } from '@/lib/format'
import { queryClient } from '@/lib/query'
import AccessLinkDialog from '../components/AccessLinkDialog.vue'
import DomainCard from '../components/DomainCard.vue'
import { type AccessLink, useCompany } from '../useCompanies'

/** Uma empresa: uso, contas, suspender/reativar, link de senha, acesso de suporte e histórico (RN-ADM-03 a 05). */
const router = useRouter()
const { query, update, suspend, reactivate, accessLink, support, remove } = useCompany(String(useRoute().params.id))
const { data: company, isPending, error } = query

const dialog = ref<'edit' | 'suspend' | 'support' | 'delete' | null>(null)
const form = reactive({ name: '', notes: '', reason: '' })
const link = ref<AccessLink | null>(null)
const busy = computed(
  () => update.isPending.value || suspend.isPending.value || support.isPending.value || remove.isPending.value,
)

function open(which: 'edit' | 'suspend' | 'support' | 'delete') {
  Object.assign(form, { name: company.value!.name, notes: company.value!.notes ?? '', reason: '' })
  dialog.value = which
}
const close = (message: string) => ({
  onSuccess: () => {
    dialog.value = null
    toast.success(message)
  },
})
function submit() {
  if (dialog.value === 'edit') update.mutate({ name: form.name, notes: form.notes || null }, close('Dados salvos.'))
  else if (dialog.value === 'suspend') suspend.mutate(form.reason, close('Empresa suspensa.'))
  else if (dialog.value === 'support') support.mutate(form.reason)
  else {
    const name = company.value!.name
    remove.mutate(form.reason, {
      onSuccess: async () => {
        toast.success(`${name} foi excluída.`)
        await router.replace('/admin')
        queryClient.removeQueries({ queryKey: ['admin', 'domain'] })
        queryClient.resetQueries({ queryKey: ['admin', 'companies'] })
      },
    })
  }
}
const TEXT = {
  edit: { title: 'Editar empresa', action: 'Salvar' },
  suspend: { title: 'Suspender empresa?', action: 'Suspender' },
  support: { title: 'Acessar como suporte', action: 'Acessar' },
  delete: { title: 'Excluir empresa de vez?', action: 'Excluir tudo' },
}

const size = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
const stats = computed(() => {
  const u = company.value?.usage
  if (!u) return []
  return [
    { label: 'Último acesso', value: formatDateTime(u.lastAccessAt) || 'nunca' },
    { label: 'Vendas em 30 dias', value: String(u.salesLast30Days), hint: `${u.sales} no total` },
    { label: 'Produtos ativos', value: String(u.products), hint: `${u.photos} ${u.photos === 1 ? 'foto' : 'fotos'}` },
    { label: 'Tamanho do banco', value: size(u.databaseBytes) },
  ]
})

const ACTIONS: Record<string, string> = {
  create: 'Criou a empresa',
  update: 'Editou os dados',
  suspend: 'Suspendeu',
  reactivate: 'Reativou',
  access_link: 'Gerou link de senha',
  support: 'Acessou como suporte',
  domain: 'Cadastrou o domínio',
  domain_remove: 'Removeu o domínio',
}
const detail = (details: unknown) => {
  const d = (details ?? {}) as { reason?: string | null; email?: string; domain?: string }
  return d.reason ?? d.email ?? d.domain ?? ''
}
</script>

<template>
  <RouterLink
    to="/admin"
    class="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
  >
    <ArrowLeft class="size-4" /> Empresas
  </RouterLink>
  <Skeleton v-if="isPending" class="h-60" />
  <EmptyState v-else-if="error || !company" title="Não foi possível abrir a empresa" :description="error?.message" />
  <template v-else>
    <PageHeader :title="company.name" :description="`Desde ${formatDate(company.createdAt)}`">
      <template #eyebrow>
        <StatusBadge :tone="company.status === 'active' ? 'success' : 'critical'" class="mb-1">
          {{ company.status === 'active' ? 'Ativa' : 'Suspensa' }}
        </StatusBadge>
      </template>
      <template #actions>
        <Button class="flex-1 sm:flex-none" @click="open('support')"><LifeBuoy /> Acessar como suporte</Button>
        <Button variant="outline" size="icon" aria-label="Editar empresa" @click="open('edit')"><Pencil /></Button>
      </template>
    </PageHeader>

    <p v-if="company.statusReason" class="mb-4 text-sm">
      <span class="text-muted-foreground">Motivo da suspensão:</span> {{ company.statusReason }}
    </p>

    <p v-if="!company.usage" class="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      Não foi possível ler o banco desta empresa agora.
    </p>
    <div class="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Card v-for="s in stats" :key="s.label" class="gap-1 p-4 shadow-sm">
        <p class="text-xs text-muted-foreground">{{ s.label }}</p>
        <p class="text-lg font-semibold break-words">{{ s.value }}</p>
        <p v-if="s.hint" class="text-xs text-muted-foreground">{{ s.hint }}</p>
      </Card>
    </div>

    <div class="grid gap-4 lg:grid-cols-2">
      <div class="space-y-4">
        <Card class="gap-3 p-4 shadow-sm">
          <h2 class="font-semibold">Contas de acesso</h2>
          <div
            v-for="a in company.usage?.accounts ?? []"
            :key="a.email"
            class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
          >
            <div class="min-w-0">
              <p class="truncate text-sm font-medium">{{ a.name }}</p>
              <p class="truncate text-sm text-muted-foreground">{{ a.email }}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              :disabled="accessLink.isPending.value"
              @click="accessLink.mutate(a.email, { onSuccess: (l) => (link = l) })"
            >
              <KeyRound /> Link para nova senha
            </Button>
          </div>
        </Card>

        <DomainCard :company-id="company.id" :site-slug="company.siteSlug" />

        <Card v-if="company.notes" class="gap-3 p-4 text-sm shadow-sm">
          <h2 class="text-base font-semibold">Anotações</h2>
          <p class="whitespace-pre-line">{{ company.notes }}</p>
        </Card>

        <Card class="gap-3 p-4 shadow-sm">
          <h2 class="font-semibold">Situação</h2>
          <template v-if="company.status === 'active'">
            <p class="text-sm text-muted-foreground">
              Suspender bloqueia o acesso e tira o site do ar na hora. Nenhum dado é apagado.
            </p>
            <Button
              variant="outline"
              class="self-start text-destructive hover:text-destructive"
              @click="open('suspend')"
            >
              <Ban /> Suspender empresa
            </Button>
          </template>
          <template v-else>
            <p class="text-sm text-muted-foreground">O acesso e o site voltam como estavam.</p>
            <Button
              class="self-start"
              :disabled="reactivate.isPending.value"
              @click="reactivate.mutate(undefined, { onSuccess: () => toast.success('Empresa reativada.') })"
            >
              <Play /> Reativar empresa
            </Button>
          </template>
          <div class="space-y-3 border-t pt-3">
            <p class="text-sm text-muted-foreground">
              Excluir apaga de vez os dados, as fotos, as contas e o site desta empresa. Para recomeçar do zero, exclua
              e crie uma empresa nova.
            </p>
            <Button variant="outline" class="text-destructive hover:text-destructive" @click="open('delete')">
              <Trash2 /> Excluir empresa
            </Button>
          </div>
        </Card>
      </div>

      <Card class="gap-3 self-start p-4 shadow-sm">
        <h2 class="font-semibold">Histórico</h2>
        <p v-if="!company.history.length" class="text-sm text-muted-foreground">Nada registrado ainda.</p>
        <ul v-else class="divide-y text-sm">
          <li v-for="h in company.history" :key="h.id" class="py-2">
            <p class="font-medium">{{ ACTIONS[h.action] ?? h.action }}</p>
            <p v-if="detail(h.details)" class="break-words">{{ detail(h.details) }}</p>
            <p class="text-xs text-muted-foreground">{{ h.adminName }} · {{ formatDateTime(h.createdAt) }}</p>
          </li>
        </ul>
      </Card>
    </div>

    <Dialog :open="!!dialog" @update:open="(v) => !v && !busy && (dialog = null)">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ dialog && TEXT[dialog].title }}</DialogTitle>
          <DialogDescription v-if="dialog === 'support'">
            Você entra em {{ company.name }} como se fosse a dona, por até 2 horas. O acesso e o que for alterado ficam
            registrados. Se você estiver com outra loja aberta neste navegador, ela será desconectada.
          </DialogDescription>
          <DialogDescription v-else-if="dialog === 'suspend'">
            {{ company.name }} perde o acesso na hora{{ company.siteSlug ? ' e o site sai do ar' : '' }}. Os dados ficam
            guardados e você pode reativar quando quiser.
          </DialogDescription>
          <DialogDescription v-else-if="dialog === 'delete'">
            Produtos, vendas, clientes, fiado, fotos, contas e site de <strong>{{ company.name }}</strong> são apagados.
            <strong>Não dá para desfazer.</strong> Para tirar do ar sem apagar, use Suspender.
          </DialogDescription>
          <DialogDescription v-else
            >O nome aqui é só para você; o da loja fica nas configurações dela.</DialogDescription
          >
        </DialogHeader>
        <form id="company-form" class="space-y-4" @submit.prevent="submit">
          <template v-if="dialog === 'edit'">
            <div class="space-y-2">
              <Label for="c-name">Nome</Label>
              <Input id="c-name" v-model="form.name" required minlength="2" maxlength="120" />
            </div>
            <div class="space-y-2">
              <Label for="c-notes">Anotações (só você vê)</Label>
              <Textarea id="c-notes" v-model="form.notes" rows="3" maxlength="1000" />
            </div>
          </template>
          <div v-else-if="dialog === 'delete'" class="space-y-2">
            <Label for="c-confirm"
              >Digite <strong>{{ company.name }}</strong> para confirmar</Label
            >
            <Input id="c-confirm" v-model="form.reason" required autocomplete="off" />
          </div>
          <div v-else class="space-y-2">
            <Label for="c-reason">{{
              dialog === 'support' ? 'Motivo do acesso' : 'Motivo (opcional, só você vê)'
            }}</Label>
            <Input
              id="c-reason"
              v-model="form.reason"
              maxlength="300"
              :required="dialog === 'support'"
              :minlength="dialog === 'support' ? 3 : undefined"
              :placeholder="
                dialog === 'support' ? 'Ex.: corrigir estoque, a pedido da dona' : 'Ex.: mensalidade em atraso'
              "
            />
          </div>
        </form>
        <DialogFooter class="gap-2">
          <Button variant="outline" :disabled="busy" @click="dialog = null">Cancelar</Button>
          <Button
            type="submit"
            form="company-form"
            :variant="dialog === 'suspend' || dialog === 'delete' ? 'destructive' : 'default'"
            :disabled="busy || (dialog === 'delete' && form.reason.trim() !== company.name)"
          >
            <LoaderCircle v-if="busy" class="animate-spin" /> {{ dialog && TEXT[dialog].action }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <AccessLinkDialog v-model:link="link" title="Link para nova senha" />
  </template>
</template>
