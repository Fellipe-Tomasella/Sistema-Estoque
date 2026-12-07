import { env } from '../config/env'

const panelHost = new URL(env.appOrigin).hostname

/** Nome (sem porta) pelo qual o visitante chegou. */
export const hostOf = (request: Request) => new URL(request.url).hostname.replace(/\.$/, '')

/** O endereço é do painel (APP_ORIGIN), e não o domínio de uma loja. */
export const isPanelHost = (host: string) => host === panelHost
