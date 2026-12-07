import type { Admin } from '../../db/platform/schema'
import { ConflictError, TooManyAttemptsError, UnauthorizedError, ValidationError } from '../../shared/errors'
import { RateLimiter } from '../../shared/rate-limiter'
import { generateToken, hashToken } from '../../shared/tokens'
import type { ClientInfo } from '../auth/auth.service'
import type { AdminRepository } from './admin.repository'

const MINUTE = 60_000
/** Mais curta que a das lojas: esta conta alcança todas as empresas. */
const SESSION_TTL_MS = 12 * 60 * MINUTE
const MIN_ADMIN_PASSWORD = 12

const normalizeEmail = (email: string) => email.trim().toLowerCase()
export const toPublicAdmin = (admin: Admin) => ({ id: admin.id, name: admin.name, email: admin.email })

/** Acesso ao painel de administração: contas e sessões próprias, separadas das lojas (RN-ADM-06). */
export class AdminAuthService {
  readonly sessionTtlSeconds = SESSION_TTL_MS / 1000
  private readonly limiter = new RateLimiter(5, 15 * MINUTE)

  constructor(private readonly repo: AdminRepository) {}

  async create(input: { name: string; email: string; password: string }) {
    const email = normalizeEmail(input.email)
    this.assertPassword(input.password)
    if (await this.repo.findByEmail(email)) throw new ConflictError('Já existe um administrador com este e-mail.')
    const passwordHash = await Bun.password.hash(input.password)
    return toPublicAdmin(await this.repo.insert({ name: input.name.trim(), email, passwordHash }))
  }

  /** Conta vinda do deploy (ADMIN_*), só se ainda não existe nenhuma. */
  async ensureFirst(input: { name?: string; email?: string; password?: string }) {
    if (!input.name || !input.email || !input.password || (await this.repo.hasAdmins())) return null
    return this.create({ name: input.name, email: input.email, password: input.password })
  }

  async login(input: { email: string; password: string }, client: ClientInfo) {
    const email = normalizeEmail(input.email)
    const key = `${client.ip ?? '?'}|${email}`
    if (this.limiter.isBlocked(key)) {
      throw new TooManyAttemptsError('Muitas tentativas de login. Aguarde 15 minutos e tente de novo.')
    }
    const admin = await this.repo.findByEmail(email)
    if (!admin || !(await Bun.password.verify(input.password, admin.passwordHash))) {
      this.limiter.hit(key)
      throw new UnauthorizedError('E-mail ou senha incorretos.')
    }
    this.limiter.reset(key)
    const token = generateToken()
    await this.repo.insertSession({
      adminId: admin.id,
      tokenHash: hashToken(token),
      ip: client.ip ?? null,
      userAgent: client.userAgent?.slice(0, 300) ?? null,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    })
    return { admin: toPublicAdmin(admin), token }
  }

  async authenticate(token: string | undefined) {
    return token ? ((await this.repo.findSession(hashToken(token), new Date())) ?? null) : null
  }

  logout(sessionId: string) {
    return this.repo.deleteSession(sessionId)
  }

  async changePassword(admin: Admin, sessionId: string, current: string, next: string) {
    this.assertPassword(next)
    if (!(await Bun.password.verify(current, admin.passwordHash))) {
      throw new ValidationError('A senha atual está incorreta.', { field: 'current' })
    }
    await this.repo.setPassword(admin.id, await Bun.password.hash(next), sessionId)
  }

  /** Recuperação pelo servidor (script `create-admin --reset`). */
  async setPassword(rawEmail: string, password: string) {
    this.assertPassword(password)
    const admin = await this.repo.findByEmail(normalizeEmail(rawEmail))
    if (!admin) throw new ValidationError('Nenhum administrador com este e-mail.')
    await this.repo.setPassword(admin.id, await Bun.password.hash(password), null)
  }

  private assertPassword(password: string) {
    if (password.length < MIN_ADMIN_PASSWORD) {
      throw new ValidationError(`A senha do administrador precisa ter pelo menos ${MIN_ADMIN_PASSWORD} caracteres.`)
    }
  }
}
