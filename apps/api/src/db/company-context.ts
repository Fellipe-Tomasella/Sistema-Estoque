import { AsyncLocalStorage } from 'node:async_hooks'
import type { Company } from './platform/schema'

/** Empresa da requisição em andamento. `company: null` = requisição sem empresa (visitante, painel de administração). */
interface Context {
  company: Company | null
  /** Nome de quem está acessando como suporte (RN-ADM-05); vai para o histórico. */
  supportBy: string | null
}

const storage = new AsyncLocalStorage<Context>()
let fallback: Context | null = null

/** Tudo que roda dentro de `fn` (inclusive depois de awaits) usa o banco desta empresa. */
export function runInCompany<T>(company: Company | null, fn: () => T): T {
  return storage.run({ company, supportBy: null }, fn)
}

/**
 * Só para testes e scripts de linha de comando, que chamam os services fora de uma requisição. A API nunca usa:
 * sem empresa definida, acessar o banco é erro — nunca “a primeira loja”.
 */
export function useCompanyOutsideRequests(company: Company) {
  fallback = { company, supportBy: null }
}

export const companyContext = () => storage.getStore() ?? fallback
export const currentCompany = () => companyContext()?.company ?? null

export function requireCompany(): Company {
  const company = currentCompany()
  if (!company) throw new Error('Acesso ao banco de uma empresa fora do contexto dela.')
  return company
}
