import type { Server } from 'bun'
import { env } from '../config/env'
import { hostOf, isPanelHost } from './hosts'

/**
 * IP e navegador de quem fez a requisição (o limite de tentativas do login usa o IP).
 * Em produção a API só é alcançada pelo proxy (Traefik), que preenche `X-Real-IP`; atrás do Cloudflare,
 * `CLIENT_IP_HEADER=cf-connecting-ip` traz o IP do visitante em vez do IP do Cloudflare. O domínio próprio das lojas
 * chega direto ao Traefik: lá esse cabeçalho seria o que o visitante quisesse escrever.
 */
export function clientInfo(request: Request, server: Server<unknown> | null) {
  const header = isPanelHost(hostOf(request)) ? env.clientIpHeader : 'x-real-ip'
  return {
    ip: request.headers.get(header) ?? server?.requestIP(request)?.address ?? null,
    userAgent: request.headers.get('user-agent'),
  }
}
