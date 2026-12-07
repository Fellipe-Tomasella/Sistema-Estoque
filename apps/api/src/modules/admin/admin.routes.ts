import { Elysia } from 'elysia'
import { env } from '../../config/env'
import { SESSION_COOKIE } from '../../shared/auth.plugin'
import { clientInfo } from '../../shared/client-info'
import { UnauthorizedError } from '../../shared/errors'
import { servicesPlugin } from '../../shared/services.plugin'
import { ChangePasswordBody, LoginBody } from '../auth/auth.schemas'
import {
  AccessLinkBody,
  CompanyParams,
  CreateCompanyBody,
  DeleteCompanyBody,
  DomainBody,
  SupportBody,
  SuspendBody,
  UpdateCompanyBody,
} from '../companies/companies.schemas'
import { toPublicAdmin } from './admin-auth.service'

const ADMIN_COOKIE = 'adm'
const cookieOptions = { httpOnly: true, secure: env.isProduction, sameSite: 'strict', path: '/api/admin' } as const

/** `{ admin: true }` exige sessão do painel de administração; o login das lojas não serve aqui (RN-ADM-06). */
const adminPlugin = new Elysia({ name: 'admin-auth' }).use(servicesPlugin).macro({
  admin: {
    async resolve({ cookie, services }) {
      const found = await services.adminAuth.authenticate(cookie[ADMIN_COOKIE]?.value as string | undefined)
      if (!found) throw new UnauthorizedError()
      return { admin: found.admin, adminSessionId: found.sessionId }
    },
  },
})

const access = new Elysia()
  .use(adminPlugin)
  .post(
    '/login',
    async ({ body, services, cookie, request, server }) => {
      const { admin, token } = await services.adminAuth.login(body, clientInfo(request, server))
      cookie[ADMIN_COOKIE]!.set({ ...cookieOptions, value: token, maxAge: services.adminAuth.sessionTtlSeconds })
      return { admin }
    },
    { body: LoginBody },
  )
  .get('/me', ({ admin }) => ({ admin: toPublicAdmin(admin) }), { admin: true })
  .post(
    '/logout',
    async ({ services, adminSessionId, cookie }) => {
      await services.adminAuth.logout(adminSessionId)
      cookie[ADMIN_COOKIE]!.set({ ...cookieOptions, value: '', maxAge: 0 })
      return { ok: true }
    },
    { admin: true },
  )
  .post(
    '/change-password',
    async ({ body, services, admin, adminSessionId }) => {
      await services.adminAuth.changePassword(admin, adminSessionId, body.current, body.next)
      return { ok: true }
    },
    { admin: true, body: ChangePasswordBody },
  )

const companies = new Elysia({ prefix: '/companies' })
  .use(adminPlugin)
  .guard({ admin: true })
  .get('/', ({ services }) => services.companies.list())
  .post('/', ({ body, services, admin }) => services.companies.create(body, admin), { body: CreateCompanyBody })
  .get('/:id', ({ params, services }) => services.companies.get(params.id), { params: CompanyParams })
  .patch('/:id', ({ params, body, services, admin }) => services.companies.update(params.id, body, admin), {
    params: CompanyParams,
    body: UpdateCompanyBody,
  })
  .post(
    '/:id/suspend',
    ({ params, body, services, admin }) => services.companies.suspend(params.id, body.reason ?? null, admin),
    { params: CompanyParams, body: SuspendBody },
  )
  .post('/:id/reactivate', ({ params, services, admin }) => services.companies.reactivate(params.id, admin), {
    params: CompanyParams,
  })
  .post(
    '/:id/delete',
    ({ params, body, services, admin }) => services.companies.delete(params.id, body.confirm, admin),
    {
      params: CompanyParams,
      body: DeleteCompanyBody,
    },
  )
  .get('/:id/domain', ({ params, services }) => services.domains.status(params.id), { params: CompanyParams })
  .put('/:id/domain', ({ params, body, services, admin }) => services.domains.set(params.id, body.domain, admin), {
    params: CompanyParams,
    body: DomainBody,
  })
  .post('/:id/domain/check', ({ params, services }) => services.domains.check(params.id), { params: CompanyParams })
  .post(
    '/:id/access-link',
    ({ params, body, services, admin }) => services.companies.sendAccessLink(params.id, body.email, admin),
    { params: CompanyParams, body: AccessLinkBody },
  )
  .post(
    '/:id/support',
    async ({ params, body, services, admin, cookie, request, server }) => {
      const session = await services.companies.openSupport(params.id, body.reason, admin, clientInfo(request, server))
      cookie[SESSION_COOKIE]!.set({
        value: session.token,
        httpOnly: true,
        secure: env.isProduction,
        sameSite: 'lax',
        path: '/',
        maxAge: session.maxAge,
      })
      return { ok: true }
    },
    { params: CompanyParams, body: SupportBody },
  )

/** Painel de administração (`/admin`): só para quem cuida do sistema, nunca para as lojas. */
export const adminRoutes = new Elysia({ prefix: '/admin' }).use(access).use(companies)
