import { PANEL_PATHS } from '@hyperstore/shared'
import { runInCompany } from '../../../db/company-context'
import type { Services } from '../../../container'
import type { Company } from '../../../db/platform/schema'
import { SESSION_COOKIE } from '../../../shared/auth.plugin'
import { hostOf } from '../../../shared/hosts'
import { SITE_HEADER } from '../../companies/domain-probe'
import { siteUrlOf } from '../../companies/domains.service'
import {
  cartPage,
  homePage,
  notFoundPage,
  offlinePage,
  privacyPage,
  productPage,
  productPath,
  type SiteContext,
} from './pages'

const UUID = /^[0-9a-f-]{36}$/

const page = (body: { value: string }, status = 200) =>
  new Response(body.value, {
    status,
    // o site muda quando a dona mexe no estoque ou nos produtos: sem cache longo
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' },
  })

/**
 * Site público em `/<nome-da-loja>` (docs/11 §2): início (com `?categoria=`) e `/p/<id>/<nome>`.
 * Devolve null quando o caminho não é do site, para o painel (SPA) responder.
 * Site desligado: só quem está logada vê, como pré-visualização.
 */
export async function renderStorefront(
  services: Services,
  url: URL,
  cookies: Record<string, string | undefined>,
): Promise<Response | null> {
  const [slug, ...rest] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (!slug || slug.includes('.') || (PANEL_PATHS as readonly string[]).includes(slug)) return null

  // RN-ADM-02/03: o endereço diz de qual empresa é o site; empresa suspensa fica fora do ar
  const company = await services.directory.bySlug(slug)
  if (!company || company.status === 'suspended') return null
  return runInCompany(company, () => renderSite(services, url, cookies, company, `/${slug}`, rest))
}

/** Site no domínio próprio da loja (RN-ADM-07): as mesmas páginas, a partir da raiz. */
export async function renderDomainSite(services: Services, request: Request, company: Company): Promise<Response> {
  const url = new URL(request.url)
  if (url.pathname === '/robots.txt') {
    return new Response('User-agent: *\nAllow: /\n', { headers: { 'content-type': 'text/plain', [SITE_HEADER]: '1' } })
  }
  // `www.` e o domínio sem ele são o mesmo site: um endereço só, para a sacola não se dividir
  const main = company.domainLive ? siteUrlOf(company) : null
  if (main && new URL(main).hostname !== hostOf(request)) {
    return Response.redirect(`${main}${url.pathname}${url.search}`, 302)
  }
  let path: string[]
  try {
    path = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  } catch {
    path = ['?']
  }
  const response =
    company.status === 'active' && company.siteSlug
      ? await runInCompany(company, () => renderSite(services, url, {}, company, '', path))
      : null
  return response ?? page(offlinePage(), 503)
}

async function renderSite(
  services: Services,
  url: URL,
  cookies: Record<string, string | undefined>,
  company: Company,
  base: string,
  rest: string[],
): Promise<Response | null> {
  const site = await services.storefront.site(company.siteSlug!)
  if (!site) return null
  const preview = !site.settings.enabled
  if (preview && !(await services.auth.authenticate(cookies[SESSION_COOKIE]))) return null

  const categories = [...new Set(site.products.map((p) => p.category).filter((c): c is string => Boolean(c)))].sort()
  const siteUrl = siteUrlOf(company)!
  const ctx: SiteContext = { settings: site.settings, title: site.title, base, siteUrl, preview, categories }
  if (rest.length === 0) return page(homePage(ctx, site.products, url.searchParams.get('categoria')))

  if (rest.length === 1 && rest[0] === 'sacola') return page(cartPage(ctx))
  if (rest.length === 1 && rest[0] === 'privacidade') return page(privacyPage(ctx))
  if (rest[0] === 'p' && rest[1] && UUID.test(rest[1])) {
    const product = await services.storefront.product(rest[1])
    if (product && !(site.settings.hideSoldOut && product.soldOut)) {
      // nome do produto mudou: redireciona para o endereço atual (links antigos continuam valendo)
      const canonical = productPath(ctx, product)
      if (url.pathname !== canonical) return new Response(null, { status: 301, headers: { location: canonical } })
      return page(productPage(ctx, product))
    }
  }
  return page(notFoundPage(ctx), 404)
}
