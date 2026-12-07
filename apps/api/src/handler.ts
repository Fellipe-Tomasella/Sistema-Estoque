import { ErrorCode } from '@hyperstore/shared'
import type { Services } from './container'
import { runInCompany } from './db/company-context'
import type { Company } from './db/platform/schema'
import { SESSION_COOKIE } from './shared/auth.plugin'
import { readCookie } from './shared/cookies'
import { hostOf, isPanelHost } from './shared/hosts'
import { renderDomainSite } from './modules/storefront/site/storefront-site'

async function companyOf(request: Request, services: Services): Promise<Company | null> {
  const url = new URL(request.url)
  // rotas sem login que são de uma loja: a empresa vem do endereço do site (`?loja=`)
  if (url.pathname.startsWith('/api/public/')) {
    const company = await services.directory.bySlug(url.searchParams.get('loja') ?? '')
    return company?.status === 'active' ? company : null
  }
  if (!url.pathname.startsWith('/api/') || url.pathname.startsWith('/api/admin/')) return null
  const token = readCookie(request, SESSION_COOKIE)
  return token ? services.directory.byToken(token) : null
}

/**
 * Porta de entrada de todas as requisições: descobre a empresa e roda a rota dentro do contexto dela, então qualquer
 * consulta vai para o banco certo (RN-ADM-02). Sem empresa, o acesso ao banco de loja é recusado.
 */
export function createHandler(app: { handle: (request: Request) => Promise<Response> | Response }, services: Services) {
  /**
   * Domínio próprio de uma loja (RN-ADM-07): ali existe só o site dela. O painel, o login e o resto da API não abrem,
   * e a empresa é a do domínio, não a do `?loja=`.
   */
  async function onOwnDomain(request: Request, company: Company): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/api/public/') || pathname.startsWith('/api/media/')) {
      return runInCompany(company.status === 'active' ? company : null, () => app.handle(request))
    }
    if (pathname.startsWith('/api')) {
      return Response.json({ error: { code: ErrorCode.NOT_FOUND, message: 'Rota não encontrada.' } }, { status: 404 })
    }
    return renderDomainSite(services, request, company)
  }

  return async (request: Request): Promise<Response> => {
    let company: Company | null
    try {
      const host = hostOf(request)
      const owner = isPanelHost(host) ? null : await services.directory.byHost(host)
      if (owner) return await onOwnDomain(request, owner)
      company = await companyOf(request, services)
    } catch (error) {
      console.error(error)
      return Response.json(
        { error: { code: ErrorCode.INTERNAL, message: 'O sistema está sem acesso ao banco. Tente em instantes.' } },
        { status: 503 },
      )
    }
    return runInCompany(company, () => app.handle(request))
  }
}
