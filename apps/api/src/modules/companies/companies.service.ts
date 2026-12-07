import { APP_NAME } from '@hyperstore/shared'
import { companyDatabase } from '../../db/client'
import { runInCompany } from '../../db/company-context'
import { migrateCompanyDatabase } from '../../db/migrate'
import type { Admin, Company } from '../../db/platform/schema'
import { createDatabase, dropDatabase, emptyPrimaryDatabase } from '../../db/provision'
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from '../../shared/errors'
import type { Mailer } from '../../shared/mailer'
import type { MediaStorage } from '../../shared/media-storage'
import { isUniqueViolation } from '../../shared/sql'
import type { AuthService, ClientInfo } from '../auth/auth.service'
import type { SettingsService } from '../settings/settings.service'
import { type CompaniesRepository, type CompanyUsage, newCompanyKey } from './companies.repository'
import type { CompanyDirectory } from './company-directory'
import { siteUrlOf } from './domains.service'
import type { CreateCompanyInput, UpdateCompanyInput } from './companies.schemas'

const clean = (text: string) => text.trim().replace(/\s+/g, ' ')

const toDto = (company: Company, usage: CompanyUsage | null) => ({
  id: company.id,
  name: company.name,
  status: company.status,
  statusReason: company.statusReason,
  notes: company.notes,
  siteSlug: company.siteSlug,
  domain: company.domain,
  siteUrl: siteUrlOf(company),
  isPrimary: company.isPrimary,
  createdAt: company.createdAt.toISOString(),
  /** null = não foi possível ler o banco da empresa agora. */
  usage,
})

/** Painel de administração (RN-ADM): criar, acompanhar, suspender e dar suporte às empresas. */
export class CompaniesService {
  constructor(
    private readonly repo: CompaniesRepository,
    private readonly directory: CompanyDirectory,
    private readonly auth: AuthService,
    private readonly settings: SettingsService,
    private readonly mailer: Mailer,
    private readonly media: MediaStorage,
  ) {}

  async list() {
    return Promise.all((await this.repo.all()).map(async (c) => toDto(c, await this.usageOf(c))))
  }

  async get(id: string) {
    const company = await this.find(id)
    const [usage, history] = await Promise.all([this.usageOf(company), this.repo.history(id)])
    return { ...toDto(company, usage), history }
  }

  /**
   * RN-ADM-01: cria o banco da empresa, a conta da dona e devolve o link para ela criar a senha. Ou fica tudo pronto,
   * ou nada: se algo falha no meio, o banco recém-criado é desfeito.
   */
  async create(input: CreateCompanyInput, admin: Admin) {
    const name = clean(input.name)
    const ownerName = clean(input.ownerName)
    const email = input.ownerEmail.trim().toLowerCase()
    if (name.length < 2) throw new ValidationError('Informe o nome da empresa.', { field: 'name' })
    if (ownerName.length < 2) throw new ValidationError('Informe o nome da dona.', { field: 'ownerName' })
    if (await this.repo.companyIdOfEmail(email)) throw new ConflictError('Este e-mail já é usado em uma empresa.')

    const key = newCompanyKey()
    const database = companyDatabase(key)
    let created: Company | null = null
    try {
      await createDatabase(database)
      await migrateCompanyDatabase(database)
      created = await this.repo.insert({ key, name, database, notes: input.notes?.trim() || null }, email)
      await runInCompany(created, async () => {
        // senha aleatória que ninguém conhece: a dona cria a dela pelo link
        const owner = await this.auth.createUser({ name: ownerName, email, password: crypto.randomUUID() })
        await this.settings.update({ storeName: name }, owner.id)
      })
      await this.log(admin, created, 'create', { ownerName, email })
    } catch (error) {
      if (created) await this.repo.remove(created.id)
      await dropDatabase(database)
      if (isUniqueViolation(error)) throw new ConflictError('Este e-mail já é usado em uma empresa.')
      throw error
    } finally {
      this.directory.refresh()
    }
    const access = await runInCompany(created, () => this.accessLink(email))
    return { company: toDto(created, await this.usageOf(created)), access }
  }

  async update(id: string, input: UpdateCompanyInput, admin: Admin) {
    const before = await this.find(id)
    const name = input.name === undefined ? before.name : clean(input.name)
    if (name.length < 2) throw new ValidationError('Informe o nome da empresa.', { field: 'name' })
    const notes = input.notes === undefined ? before.notes : input.notes?.trim() || null
    await this.repo.update(id, { name, notes })
    this.directory.refresh()
    await this.log(admin, before, 'update', {
      before: { name: before.name, notes: before.notes },
      after: { name, notes },
    })
    return this.get(id)
  }

  /** RN-ADM-03: bloqueia o acesso e tira o site do ar na hora; nenhum dado é apagado. */
  async suspend(id: string, reason: string | null, admin: Admin) {
    const company = await this.find(id)
    if (company.status === 'suspended') return this.get(id)
    await this.repo.update(id, { status: 'suspended', statusReason: reason?.trim() || null })
    this.directory.refresh()
    await this.log(admin, company, 'suspend', { reason: reason?.trim() || null })
    return this.get(id)
  }

  async reactivate(id: string, admin: Admin) {
    const company = await this.find(id)
    if (company.status === 'active') return this.get(id)
    await this.repo.update(id, { status: 'active', statusReason: null })
    this.directory.refresh()
    await this.log(admin, company, 'reactivate')
    return this.get(id)
  }

  /**
   * RN-ADM-08: apaga a empresa de vez — banco, fotos, contas, domínio e histórico. Só com o nome digitado. Se parar no
   * meio, a empresa fica suspensa na lista e dá para excluir de novo.
   */
  async delete(id: string, confirm: string, admin: Admin) {
    const company = await this.find(id)
    if (clean(confirm) !== clean(company.name)) {
      throw new ValidationError('Digite o nome da empresa exatamente como aparece para excluir.', { field: 'confirm' })
    }
    // ninguém grava mais nada enquanto apaga
    await this.repo.update(id, { status: 'suspended' })
    this.directory.refresh()
    const photos = await this.repo.photoIds(company.database).catch(() => [])
    if (company.isPrimary) {
      await emptyPrimaryDatabase()
      await migrateCompanyDatabase(company.database)
    } else await dropDatabase(company.database)
    for (const photo of photos) await this.media.remove(photo)
    await this.repo.log({
      adminId: admin.id,
      companyId: null,
      action: 'delete',
      details: { name: company.name, primary: company.isPrimary },
    })
    await this.repo.remove(id)
    this.directory.refresh()
    return { ok: true }
  }

  /** RN-ADM-04: link para a dona criar outra senha (vale 7 dias). A senha atual continua valendo até ela trocar. */
  async sendAccessLink(id: string, email: string, admin: Admin) {
    const company = await this.find(id)
    const access = await runInCompany(company, () => this.accessLink(email.trim().toLowerCase()))
    await this.log(admin, company, 'access_link', { email: access.email, emailed: access.emailed })
    return access
  }

  /** RN-ADM-05: entra na empresa como suporte, sem a senha da dona, por tempo limitado e com registro. */
  async openSupport(id: string, reason: string, admin: Admin, client: ClientInfo) {
    const company = await this.find(id)
    if (!reason.trim()) throw new ValidationError('Informe o motivo do acesso.', { field: 'reason' })
    const usage = await this.repo.usage(company.database)
    const owner = usage.accounts[0]
    if (!owner) throw new BusinessRuleError('Esta empresa ainda não tem nenhuma conta.')
    // registra antes de abrir: não existe acesso de suporte sem histórico
    await this.log(admin, company, 'support', { reason: reason.trim(), ip: client.ip ?? null })
    return runInCompany(company, () => this.auth.startSupportSession(owner.email, admin.name, reason.trim(), client))
  }

  private async accessLink(email: string) {
    const { url, user } = await this.auth.createAccessLink(email)
    let emailed = false
    if (this.mailer.enabled) {
      try {
        await this.mailer.send({
          to: user.email,
          subject: `Seu acesso ao ${APP_NAME}`,
          text:
            `Olá, ${user.name}.\n\nPara criar a sua senha e entrar no ${APP_NAME}, abra o link abaixo (vale por 7 dias):\n` +
            `${url}\n\nSeu e-mail de acesso é ${user.email}.`,
        })
        emailed = true
      } catch (error) {
        console.error('Link de acesso: o e-mail não foi enviado', error)
      }
    }
    return { email: user.email, name: user.name, url, emailed }
  }

  private async usageOf(company: Company) {
    try {
      return await this.repo.usage(company.database)
    } catch (error) {
      console.error(`Empresas: não foi possível ler o banco de ${company.name}`, error)
      return null
    }
  }

  private async find(id: string) {
    const company = (await this.repo.all()).find((c) => c.id === id)
    if (!company) throw new NotFoundError('Empresa não encontrada.')
    return company
  }

  private log(admin: Admin, company: Company, action: string, details?: Record<string, unknown>) {
    return this.repo.log({ adminId: admin.id, companyId: company.id, action, details: details ?? null })
  }
}
