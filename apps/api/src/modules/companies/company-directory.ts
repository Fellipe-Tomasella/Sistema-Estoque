import { requireCompany } from '../../db/company-context'
import type { Company } from '../../db/platform/schema'
import { ConflictError } from '../../shared/errors'
import { generateToken } from '../../shared/tokens'
import type { CompaniesRepository } from './companies.repository'

/** Tempo em memória: scripts rodam em outro processo e a API precisa enxergar o que eles mudam. */
const CACHE_MS = 10_000
const TOKEN = /^c([0-9a-f]{12})_/

/** De qual empresa é um token, um e-mail ou um endereço de site (RN-ADM-02). */
export class CompanyDirectory {
  private cache: { at: number; list: Company[] } | null = null

  constructor(private readonly repo: CompaniesRepository) {}

  async all(): Promise<Company[]> {
    if (!this.cache || Date.now() - this.cache.at > CACHE_MS) {
      this.cache = { at: Date.now(), list: await this.repo.all() }
    }
    return this.cache.list
  }

  /** Chamar depois de qualquer gravação em `companies`. */
  refresh() {
    this.cache = null
  }

  async primary() {
    return (await this.all()).find((c) => c.isPrimary) ?? null
  }

  async byEmail(email: string) {
    const id = await this.repo.companyIdOfEmail(email)
    return id ? ((await this.all()).find((c) => c.id === id) ?? null) : null
  }

  async bySlug(slug: string) {
    return (await this.all()).find((c) => c.siteSlug === slug) ?? null
  }

  /** Empresa dona do domínio próprio, com ou sem `www.`. */
  async byHost(host: string) {
    const domain = host.replace(/^www\./, '')
    return (await this.all()).find((c) => c.domain === domain) ?? null
  }

  /**
   * Trocar a empresa no começo do token não dá acesso a nada: o token inteiro precisa existir no banco dela.
   * Token sem empresa é de antes de haver várias: vale para a primeira loja.
   */
  async byToken(token: string) {
    const key = TOKEN.exec(token)?.[1]
    if (!key) return this.primary()
    return (await this.all()).find((c) => c.key === key) ?? null
  }

  /** Token de sessão ou de senha, marcado com a empresa atual. */
  newToken() {
    return `c${requireCompany().key}_${generateToken()}`
  }

  /** Um e-mail entra em uma empresa só. */
  async claimEmail(email: string) {
    const company = requireCompany()
    await this.repo.insertAccount(email, company.id)
    if ((await this.repo.companyIdOfEmail(email)) !== company.id) {
      throw new ConflictError('Este e-mail já é usado em outra empresa.')
    }
  }

  async claimSlug(slug: string | null) {
    const company = requireCompany()
    if (slug && (await this.repo.slugOwner(slug, company.id))) {
      throw new ConflictError('Este endereço já é de outra loja. Escolha outro.', { field: 'slug' })
    }
    await this.repo.update(company.id, { siteSlug: slug })
    this.refresh()
  }
}
