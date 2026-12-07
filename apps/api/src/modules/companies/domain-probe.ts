import { Resolver } from 'node:dns/promises'

export type DnsResult =
  /** `ok`: aponta só para o nosso servidor. `unknown`: o DNS não respondeu agora (não diz nada sobre o domínio). */
  { state: 'ok' | 'missing' | 'unknown' } | { state: 'other'; found: string[] }

export interface DomainProbe {
  dns(host: string, serverIp: string): Promise<DnsResult>
  /** O domínio já abre o nosso site com certificado válido? */
  https(host: string): Promise<boolean>
}

/** Resposta de `/robots.txt` no domínio de uma loja: prova que o HTTPS chegou até aqui. */
export const SITE_HEADER = 'x-hyperstore-site'

const NO_RECORD = new Set(['ENOTFOUND', 'ENODATA'])

export class NetworkDomainProbe implements DomainProbe {
  async dns(host: string, serverIp: string): Promise<DnsResult> {
    // servidores públicos: o DNS da VPS pode guardar por horas a resposta de antes do apontamento
    const resolver = new Resolver({ timeout: 4000, tries: 2 })
    resolver.setServers(['1.1.1.1', '8.8.8.8'])
    const lookup = async (query: Promise<string[]>) => {
      try {
        return await query
      } catch (error) {
        if (NO_RECORD.has((error as { code?: string }).code ?? '')) return []
        throw error
      }
    }
    try {
      // IPv6 também conta: se existir, o certificado é conferido por ele
      const found = (await Promise.all([lookup(resolver.resolve4(host)), lookup(resolver.resolve6(host))])).flat()
      if (!found.length) return { state: 'missing' }
      return found.every((ip) => ip === serverIp) ? { state: 'ok' } : { state: 'other', found }
    } catch {
      return { state: 'unknown' }
    }
  }

  async https(host: string) {
    try {
      const res = await fetch(`https://${host}/robots.txt`, { redirect: 'manual', signal: AbortSignal.timeout(6000) })
      return res.headers.has(SITE_HEADER)
    } catch {
      return false
    }
  }
}
