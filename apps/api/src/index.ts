import { Elysia } from 'elysia'
import { createApp } from './app'
import { env } from './config/env'
import { services } from './container'
import { runInCompany } from './db/company-context'
import { runMigrations } from './db/migrate'
import { createHandler } from './handler'
import { renderStorefront } from './modules/storefront/site/storefront-site'
import { staticSite } from './shared/static-site.plugin'

// Em produção o entrypoint já fez isto; aqui garante o banco central também em desenvolvimento e no E2E.
if (!env.isProduction) await runMigrations()

// Contas vindas do deploy: a dona da primeira loja (FIRST_USER_*) e quem administra o sistema (ADMIN_*).
const primary = await services.directory.primary()
const firstUser = primary && (await runInCompany(primary, () => services.auth.ensureFirstUser(env.firstUser)))
if (firstUser) console.log(`Primeira conta criada: ${firstUser.email}`)
const firstAdmin = await services.adminAuth.ensureFirst(env.firstAdmin)
if (firstAdmin) console.log(`Administrador criado: ${firstAdmin.email}`)

// Em produção o front (apps/web/dist) é servido pela própria API; em desenvolvimento quem serve é o Vite.
// O site da loja (`/<nome-da-loja>`) vem antes do painel, nos dois casos.
const app = new Elysia()
  .use(createApp())
  .use(staticSite(env.publicDir, (url, cookies) => renderStorefront(services, url, cookies)))

const server = Bun.serve({
  port: env.port,
  idleTimeout: 60, // criar uma empresa ou importar planilha pode passar dos 10 s padrão
  fetch: createHandler(app, services),
})
app.server = server as typeof app.server // `clientInfo` usa para achar o IP sem proxy

// domínios próprios à espera do DNS ou do certificado (RN-ADM-07)
setInterval(() => services.domains.checkPending().catch(console.error), 5 * 60_000)

console.log(`API rodando em http://localhost:${server.port}/api`)
