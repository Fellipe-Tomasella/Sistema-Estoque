import { domainHosts, normalizeDomain } from '@hyperstore/shared'
import { env } from '../../config/env'
import type { Admin, Company } from '../../db/platform/schema'
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from '../../shared/errors'
import { isPanelHost } from '../../shared/hosts'
import { isUniqueViolation } from '../../shared/sql'
import type { CompaniesRepository } from './companies.repository'
import type { CompanyDirectory } from './company-directory'
import type { DnsResult, DomainProbe } from './domain-probe'

/** Endereço principal entre os que já apontam para cá: sem `www.` quando possível. */
const mainHost = (company: Company) =>
  company.domainHosts.includes(company.domain!) ? company.domain : (company.domainHosts[0] ?? null)

/** Endereço público do site: o domínio próprio só depois de no ar com HTTPS; antes, o caminho no sistema. */
export function siteUrlOf(company: Company, slug = company.siteSlug) {
  const host = company.domain && company.domainLive ? mainHost(company) : null
  if (host) return `https://${host}`
  return slug ? `${env.appOrigin}/${slug}` : null
}

/** Domínio próprio do site de cada empresa (RN-ADM-07). */
export class DomainsService {
  constructor(
    private readonly repo: CompaniesRepository,
    private readonly directory: CompanyDirectory,
    private readonly probe: DomainProbe,
    private readonly serverIp: string | undefined,
  ) {}

  async set(id: string, input: string | null, admin: Admin) {
    const company = await this.find(id)
    const domain = input?.trim() ? normalizeDomain(input) : null
    if (input?.trim() && !domain) {
      throw new ValidationError('Informe um domínio válido, como sualoja.com.br.', { field: 'domain' })
    }
    if (domain && (isPanelHost(domain) || isPanelHost(`www.${domain}`))) {
      throw new ValidationError('Este é o endereço do próprio sistema. Informe o domínio da loja.', { field: 'domain' })
    }
    if (domain === company.domain) return this.status(id)
    try {
      await this.repo.update(id, { domain, domainHosts: [], domainLive: false })
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError('Este domínio já é de outra empresa.', { field: 'domain' })
      throw error
    }
    this.directory.refresh()
    await this.repo.log({
      adminId: admin.id,
      companyId: id,
      action: domain ? 'domain' : 'domain_remove',
      details: { domain: domain ?? company.domain },
    })
    return this.status(id)
  }

  /** Situação guardada, sem consultar a rede. */
  async status(id: string) {
    return this.toDto(await this.find(id))
  }

  /**
   * Confere o apontamento e o HTTPS agora. Só o que aponta para cá vai para o Traefik: pedir certificado antes disso
   * falha e gasta o limite de tentativas do Let's Encrypt. DNS sem resposta não derruba um domínio que já funciona.
   */
  async check(id: string) {
    const company = await this.find(id)
    if (!company.domain) throw new BusinessRuleError('Esta empresa ainda não tem domínio próprio.')
    const serverIp = this.serverIp
    if (!serverIp) throw new BusinessRuleError('Falta informar o IP do servidor (SERVER_IP) na stack.')

    const results = await Promise.all(
      domainHosts(company.domain).map(async (host) => ({ host, dns: await this.probe.dns(host, serverIp) })),
    )
    const hosts = results
      .filter((r) => r.dns.state === 'ok' || (r.dns.state === 'unknown' && company.domainHosts.includes(r.host)))
      .map((r) => r.host)
    const main = mainHost({ ...company, domainHosts: hosts })
    const live = main ? await this.probe.https(main) : false
    // se o domínio foi trocado enquanto conferia, este resultado não vale mais
    await this.repo.saveDomainCheck(id, company.domain, hosts, live)
    this.directory.refresh()
    return this.toDto(await this.find(id), new Map(results.map((r) => [r.host, r.dns])))
  }

  /** De tempos em tempos (index.ts): domínios que ainda não entraram no ar, sem precisar deixar o painel aberto. */
  async checkPending() {
    if (!this.serverIp) return
    for (const company of await this.repo.all()) {
      if (!company.domain || company.domainLive) continue
      await this.check(company.id).catch((error) => console.error(`Domínio ${company.domain}: não conferido`, error))
    }
  }

  /**
   * Configuração dinâmica do Traefik (provider HTTP): uma rota por empresa, com certificado automático. `serviceUrl` é
   * o endereço pelo qual o próprio Traefik chegou aqui. O redirecionamento de http fica junto.
   */
  async traefikConfig(serviceUrl: string) {
    const routers: Record<string, unknown> = {}
    for (const company of await this.repo.all()) {
      if (!company.domainHosts.length) continue
      const rule = company.domainHosts.map((h) => `Host(\`${h}\`)`).join(' || ')
      const name = `hyperstore-site-${company.key}`
      routers[name] = {
        rule,
        entryPoints: [env.traefik.entryPoint],
        service: 'hyperstore-sites',
        tls: { certResolver: env.traefik.certResolver },
      }
      routers[`${name}-http`] = {
        rule,
        entryPoints: [env.traefik.httpEntryPoint],
        service: 'hyperstore-sites',
        middlewares: ['hyperstore-https'],
      }
    }
    // o Traefik recusa seções vazias
    if (!Object.keys(routers).length) return {}
    return {
      http: {
        routers,
        middlewares: { 'hyperstore-https': { redirectScheme: { scheme: 'https', permanent: true } } },
        services: { 'hyperstore-sites': { loadBalancer: { servers: [{ url: serviceUrl }] } } },
      },
    }
  }

  private async find(id: string) {
    const company = (await this.repo.all()).find((c) => c.id === id)
    if (!company) throw new NotFoundError('Empresa não encontrada.')
    return company
  }

  private toDto(company: Company, results?: Map<string, DnsResult>) {
    return {
      domain: company.domain,
      live: company.domainLive,
      serverIp: this.serverIp ?? null,
      siteUrl: siteUrlOf(company),
      /** `pointed` é o que está guardado; `dns` só vem quando acabou de conferir. */
      hosts: (company.domain ? domainHosts(company.domain) : []).map((host) => ({
        host,
        pointed: company.domainHosts.includes(host),
        dns: results?.get(host) ?? null,
      })),
    }
  }
}
