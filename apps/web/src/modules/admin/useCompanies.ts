import { useMutation, useQuery } from '@tanstack/vue-query'
import { client, unwrap } from '@/lib/api'
import { queryClient } from '@/lib/query'

const listKey = ['admin', 'companies']
const refresh = () => queryClient.invalidateQueries({ queryKey: listKey })

const loadAll = () => unwrap(client.admin.companies.get())
export type Company = Awaited<ReturnType<typeof loadAll>>[number]
export type AccessLink = { name: string; email: string; url: string; emailed: boolean }

export const useCompanies = () => useQuery({ queryKey: listKey, queryFn: loadAll })

export const useCreateCompany = () =>
  useMutation({
    mutationFn: (body: { name: string; ownerName: string; ownerEmail: string; notes: string | null }) =>
      unwrap(client.admin.companies.post(body)),
    onSuccess: refresh,
  })

/** Detalhe da empresa e tudo que dá para fazer com ela (RN-ADM-03 a 05). */
export function useCompany(id: string) {
  const company = client.admin.companies({ id })
  return {
    query: useQuery({ queryKey: [...listKey, id], queryFn: () => unwrap(company.get()) }),
    update: useMutation({
      mutationFn: (body: { name: string; notes: string | null }) => unwrap(company.patch(body)),
      onSuccess: refresh,
    }),
    suspend: useMutation({
      mutationFn: (reason: string) => unwrap(company.suspend.post({ reason: reason || null })),
      onSuccess: refresh,
    }),
    reactivate: useMutation({ mutationFn: () => unwrap(company.reactivate.post()), onSuccess: refresh }),
    accessLink: useMutation({
      mutationFn: (email: string) => unwrap(company['access-link'].post({ email })),
      onSuccess: refresh,
    }),
    support: useMutation({
      mutationFn: (reason: string) => unwrap(company.support.post({ reason })),
      // página inteira: nada da loja aberta antes neste navegador fica em memória
      onSuccess: () => window.location.assign('/'),
    }),
  }
}
