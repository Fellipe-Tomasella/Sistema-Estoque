import { APP_NAME } from '@hyperstore/shared'
import { db } from '../../db/client'
import { companyContext, runInCompany } from '../../db/company-context'
import type { Company } from '../../db/platform/schema'
import type { Session, User } from '../../db/schema'
import {
  ConflictError,
  ForbiddenError,
  TooManyAttemptsError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/errors'
import type { Mailer } from '../../shared/mailer'
import { RateLimiter } from '../../shared/rate-limiter'
import { hashToken } from '../../shared/tokens'
import type { AuditService } from '../audit/audit.service'
import type { CompanyDirectory } from '../companies/company-directory'
import type { AuthRepository } from './auth.repository'
import { MIN_PASSWORD_LENGTH, type PublicUser } from './auth.schemas'

const MINUTE = 60_000
const SESSION_TTL_MS = 30 * 24 * 60 * MINUTE // 30 dias sem uso
const SESSION_TOUCH_INTERVAL_MS = 60 * MINUTE // renova no máximo 1×/hora para não gravar a cada requisição
const RESET_TTL_MS = 60 * MINUTE
const ACCESS_LINK_TTL_MS = 7 * 24 * 60 * MINUTE
const SUPPORT_TTL_MS = 2 * 60 * MINUTE // RN-ADM-05: não renova

export interface ClientInfo {
  ip?: string | null
  userAgent?: string | null
}

export interface AuthenticatedSession {
  user: PublicUser
  session: Session
}

/** RN-ADM-03 */
function assertActive(company: Company) {
  if (company.status !== 'suspended') return
  throw new ForbiddenError('O acesso desta loja está suspenso. Fale com o suporte do sistema.')
}

export function toPublicUser(user: User): PublicUser {
  return { id: user.id, name: user.name, email: user.email }
}

const normalizeEmail = (email: string) => email.trim().toLowerCase()

export class AuthService {
  readonly sessionTtlSeconds = SESSION_TTL_MS / 1000
  private readonly loginLimiter = new RateLimiter(5, 15 * MINUTE)

  constructor(
    private readonly repo: AuthRepository,
    private readonly audit: AuditService,
    private readonly mailer: Mailer,
    private readonly appOrigin: string,
    private readonly companies: CompanyDirectory,
  ) {}

  /** Conta na empresa atual: painel de administração e script `create-user` (não há cadastro público). */
  async createUser(input: { name: string; email: string; password: string }): Promise<PublicUser> {
    const email = normalizeEmail(input.email)
    this.assertPassword(input.password)
    if (await this.repo.findUserByEmail(email)) throw new ConflictError('Já existe uma conta com este e-mail.')
    await this.companies.claimEmail(email)
    const user = await this.repo.insertUser({
      name: input.name.trim(),
      email,
      passwordHash: await Bun.password.hash(input.password),
    })
    return toPublicUser(user)
  }

  /**
   * Primeira conta vinda do deploy (variáveis FIRST_USER_*): só é criada com o banco sem nenhuma conta,
   * então trocar a senha depois pelo sistema não é desfeito no próximo restart.
   */
  async ensureFirstUser(input: { name?: string; email?: string; password?: string }): Promise<PublicUser | null> {
    if (!input.name || !input.email || !input.password) return null
    if (await this.repo.hasUsers()) return null
    return this.createUser({ name: input.name, email: input.email, password: input.password })
  }

  async login(input: { email: string; password: string }, client: ClientInfo) {
    const email = normalizeEmail(input.email)
    const limiterKey = `${client.ip ?? '?'}|${email}`
    if (this.loginLimiter.isBlocked(limiterKey)) {
      throw new TooManyAttemptsError('Muitas tentativas de login. Aguarde 15 minutos e tente de novo.')
    }

    // RN-ADM-02: o e-mail diz de qual empresa é a conta
    const company = await this.companies.byEmail(email)
    return runInCompany(company, async () => {
      const user = company ? await this.repo.findUserByEmail(email) : undefined
      const valid = user ? await Bun.password.verify(input.password, user.passwordHash) : false
      if (!company || !user || !valid) {
        this.loginLimiter.hit(limiterKey)
        throw new UnauthorizedError('E-mail ou senha incorretos.')
      }
      assertActive(company) // só depois da senha certa: não conta a estranhos que a loja existe

      this.loginLimiter.reset(limiterKey)
      const token = await this.startSession(user.id, client)
      await this.audit.record({ entity: 'user', entityId: user.id, action: 'login', after: client, userId: user.id })
      return { user: toPublicUser(user), token }
    })
  }

  /** RN-ADM-05: sessão de suporte na empresa atual, em nome da dona, marcada e com prazo fixo. */
  async startSupportSession(email: string, adminName: string, reason: string, client: ClientInfo) {
    const user = await this.repo.findUserByEmail(email)
    if (!user) throw new ValidationError('Nenhuma conta com este e-mail.')
    companyContext()!.supportBy = adminName
    await this.audit.record({ entity: 'user', entityId: user.id, action: 'support_access', reason, userId: null })
    return { token: await this.startSession(user.id, client, adminName), maxAge: SUPPORT_TTL_MS / 1000 }
  }

  /** Valida o token do cookie; renova a validade (expiração deslizante). */
  async authenticate(token: string | undefined): Promise<AuthenticatedSession | null> {
    const context = companyContext()
    if (!token || !context?.company) return null
    const found = await this.repo.findSessionWithUser(hashToken(token))
    if (!found) return null

    const now = new Date()
    if (found.session.expiresAt <= now) {
      await this.repo.deleteSession(found.session.id)
      return null
    }
    if (found.session.supportBy) {
      context.supportBy = found.session.supportBy
      return { user: toPublicUser(found.user), session: found.session }
    }
    assertActive(context.company)
    if (now.getTime() - found.session.lastSeenAt.getTime() > SESSION_TOUCH_INTERVAL_MS) {
      await this.repo.touchSession(found.session.id, now, new Date(now.getTime() + SESSION_TTL_MS))
    }
    return { user: toPublicUser(found.user), session: found.session }
  }

  logout(sessionId: string): Promise<void> {
    return this.repo.deleteSession(sessionId)
  }

  /** “Sair de todos os aparelhos” (RN-ACE-03). */
  async logoutAll(userId: string): Promise<void> {
    this.assertNotSupport()
    return this.repo.deleteUserSessions(userId)
  }

  /** Sempre termina sem erro, para não revelar se o e-mail existe. */
  async requestPasswordReset(rawEmail: string): Promise<void> {
    if (!this.mailer.enabled) return
    const email = normalizeEmail(rawEmail)
    const company = await this.companies.byEmail(email)
    if (!company || company.status === 'suspended') return
    await runInCompany(company, async () => {
      const user = await this.repo.findUserByEmail(email)
      if (!user) return
      await this.mailer.send({
        to: user.email,
        subject: `Redefinir sua senha do ${APP_NAME}`,
        text:
          `Olá, ${user.name}.\n\nPara criar uma nova senha, abra o link abaixo (vale por 1 hora):\n` +
          `${await this.passwordLink(user.id, RESET_TTL_MS)}\n\nSe você não pediu, ignore este e-mail.`,
      })
    })
  }

  /** RN-ADM-04: link enviado pelo painel de administração para a pessoa criar a senha (empresa atual). */
  async createAccessLink(email: string) {
    const user = await this.repo.findUserByEmail(email)
    if (!user) throw new ValidationError('Nenhuma conta com este e-mail nesta empresa.')
    return { user: toPublicUser(user), url: await this.passwordLink(user.id, ACCESS_LINK_TTL_MS) }
  }

  private async passwordLink(userId: string, ttlMs: number) {
    const token = this.companies.newToken()
    await this.repo.insertPasswordReset({
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + ttlMs),
    })
    return `${this.appOrigin}/redefinir-senha?token=${token}`
  }

  /** Troca a senha pelo link do e-mail; derruba todas as sessões abertas. */
  async resetPassword(token: string, password: string): Promise<void> {
    this.assertPassword(password)
    const company = await this.companies.byToken(token)
    if (!company) throw new ValidationError('Link inválido ou expirado. Peça uma nova redefinição de senha.')
    const passwordHash = await Bun.password.hash(password)
    await runInCompany(company, () =>
      db.transaction(async (tx) => {
        const now = new Date()
        const reset = await this.repo.findUsableReset(hashToken(token), now, tx)
        if (!reset) throw new ValidationError('Link inválido ou expirado. Peça uma nova redefinição de senha.')
        await this.repo.updatePassword(reset.userId, passwordHash, tx)
        await this.repo.markResetUsed(reset.id, now, tx)
        await this.repo.deleteUserSessions(reset.userId, undefined, tx)
        await this.audit.record(
          { entity: 'user', entityId: reset.userId, action: 'password_reset', userId: reset.userId },
          tx,
        )
      }),
    )
  }

  /** Troca a senha estando logada; mantém só a sessão atual. */
  async changePassword(auth: AuthenticatedSession, current: string, next: string): Promise<void> {
    this.assertNotSupport()
    this.assertPassword(next)
    const user = await this.repo.findUserByEmail(auth.user.email)
    if (!user || !(await Bun.password.verify(current, user.passwordHash))) {
      throw new ValidationError('A senha atual está incorreta.', { field: 'current' })
    }
    const passwordHash = await Bun.password.hash(next)
    await db.transaction(async (tx) => {
      await this.repo.updatePassword(user.id, passwordHash, tx)
      await this.repo.deleteUserSessions(user.id, auth.session.id, tx)
      await this.audit.record({ entity: 'user', entityId: user.id, action: 'password_change', userId: user.id }, tx)
    })
  }

  /** Recuperação pelo servidor (script `reset-password`), quando não há SMTP. */
  async setPasswordByEmail(rawEmail: string, password: string): Promise<void> {
    this.assertPassword(password)
    const email = normalizeEmail(rawEmail)
    const company = await this.companies.byEmail(email)
    if (!company) throw new ValidationError('Nenhuma conta com este e-mail.')
    const passwordHash = await Bun.password.hash(password)
    await runInCompany(company, async () => {
      const user = await this.repo.findUserByEmail(email)
      if (!user) throw new ValidationError('Nenhuma conta com este e-mail.')
      await db.transaction(async (tx) => {
        await this.repo.updatePassword(user.id, passwordHash, tx)
        await this.repo.deleteUserSessions(user.id, undefined, tx)
        await this.audit.record(
          { entity: 'user', entityId: user.id, action: 'password_reset_script', userId: null },
          tx,
        )
      })
    })
  }

  /** RN-ADM-05: quem está dando suporte não mexe no acesso da dona. */
  private assertNotSupport() {
    if (companyContext()?.supportBy) throw new ForbiddenError('Não disponível no acesso de suporte.')
  }

  private async startSession(userId: string, client: ClientInfo, supportBy: string | null = null): Promise<string> {
    const token = this.companies.newToken()
    await this.repo.insertSession({
      userId,
      tokenHash: hashToken(token),
      ip: client.ip ?? null,
      userAgent: client.userAgent?.slice(0, 300) ?? null,
      supportBy,
      expiresAt: new Date(Date.now() + (supportBy ? SUPPORT_TTL_MS : SESSION_TTL_MS)),
    })
    return token
  }

  private assertPassword(password: string) {
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new ValidationError(`A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`)
    }
  }
}
