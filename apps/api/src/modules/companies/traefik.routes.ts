import { Elysia } from 'elysia'
import { NotFoundError } from '../../shared/errors'
import { servicesPlugin } from '../../shared/services.plugin'

/**
 * O Traefik consulta `http://hyperstore-app:3000/api/traefik` pela rede do Docker. Quem vem da internet passa pelo
 * próprio Traefik, que acrescenta `X-Forwarded-*`, e recebe 404: a lista de domínios não é pública.
 */
export const traefikRoutes = new Elysia({ prefix: '/traefik' })
  .use(servicesPlugin)
  .get('/', ({ request, services }) => {
    const url = new URL(request.url)
    const proxied = ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip'].some((h) => request.headers.has(h))
    if (proxied || url.hostname.includes('.')) throw new NotFoundError('Rota não encontrada.')
    return services.domains.traefikConfig(url.origin)
  })
