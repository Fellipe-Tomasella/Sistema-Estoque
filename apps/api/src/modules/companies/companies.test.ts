import { afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { resetDatabase } from '../../../test/db'
import { createProduct, DEFAULT_PASSWORD, loggedIn } from '../../../test/factories'
import { request } from '../../../test/http'
import { services } from '../../container'
import { connectionOf, db, platformDb, platformSql } from '../../db/client'
import { runInCompany } from '../../db/company-context'
import { runMigrations } from '../../db/migrate'
import { companies } from '../../db/platform/schema'
import { auditLog, passwordResets, sessions } from '../../db/schema'
import { hashToken } from '../../shared/tokens'
import type { MemoryMailer } from '../../shared/mailer'
import { renderStorefront } from '../storefront/site/storefront-site'

setDefaultTimeout(60_000) // cria e apaga bancos de verdade

const ADMIN = { name: 'Admin Teste', email: 'admin@teste.com', password: 'senha-do-admin-123' }
const PASSWORD = 'senha-da-bia-123'
const mailer = services.mailer as MemoryMailer

let adm: string
/** Primeira loja, com a conta da Ana. */
let ana: Awaited<ReturnType<typeof loggedIn>>

const cookieOf = (res: { headers: Headers }, name: string) =>
  res.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${name}=`))!
    .split(';')[0]!

beforeEach(async () => {
  await resetDatabase()
  mailer.outbox.length = 0
  await services.adminAuth.create(ADMIN)
  adm = cookieOf(await request('POST', '/admin/login', { body: ADMIN }), 'adm')
  ana = await loggedIn()
})
afterAll(resetDatabase)

const create = (body: Record<string, unknown> = {}) =>
  request('POST', '/admin/companies', {
    cookie: adm,
    body: { name: 'Loja da Bia', ownerName: 'Bia', ownerEmail: 'Bia@Loja.com', ...body },
  })

/** Segunda empresa com a dona já logada. */
async function secondCompany() {
  const created = await create()
  expect(created.status).toBe(200)
  const token = new URL(created.body.access.url).searchParams.get('token')!
  expect((await request('POST', '/auth/reset-password', { body: { token, password: PASSWORD } })).status).toBe(200)
  const login = await request('POST', '/auth/login', { body: { email: 'bia@loja.com', password: PASSWORD } })
  expect(login.status).toBe(200)
  return { id: created.body.company.id as string, cookie: login.sessionCookie! }
}
const companyById = async (id: string) => (await services.directory.all()).find((c) => c.id === id)!
const support = (id: string, reason = 'Corrigir cadastro') =>
  request('POST', `/admin/companies/${id}/support`, { cookie: adm, body: { reason } })

describe('RN-ADM-01 criar empresa', () => {
  test('cria o banco, a conta da dona e o link de acesso (também por e-mail)', async () => {
    const res = await create()
    expect(res.body.company).toMatchObject({
      name: 'Loja da Bia',
      status: 'active',
      isPrimary: false,
      usage: { accounts: [{ name: 'Bia', email: 'bia@loja.com' }], products: 0, sales: 0, lastAccessAt: null },
    })
    expect(res.body.access).toMatchObject({ email: 'bia@loja.com', emailed: true })
    expect(mailer.outbox[0]).toMatchObject({ to: 'bia@loja.com' })
    expect(mailer.outbox[0]!.text).toContain(res.body.access.url)
    // o link não vai para o histórico
    const [entry] = await platformSql`select details::text as details from admin_log where action = 'create'`
    expect(entry!.details).not.toContain('token')
  })

  test('e-mail já usado em qualquer empresa é recusado e não deixa banco para trás', async () => {
    const before = await platformSql`select count(*)::int as n from pg_database`
    expect((await create({ ownerEmail: ana.user.email })).status).toBe(409)
    expect(await platformSql`select count(*)::int as n from pg_database`).toEqual(before)
  })

  test('clique duplo cria uma empresa só', async () => {
    const results = await Promise.all([create(), create()])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await request('GET', '/admin/companies', { cookie: adm })).body).toHaveLength(2)
    const [row] = await platformSql`select count(*)::int as n from pg_database where datname like '%\\_test\\_e\\_%'`
    expect(row!.n).toBe(1)
  })
})

describe('RN-ADM-02 cada empresa só vê os próprios dados', () => {
  test('produtos, configurações e registros por id não passam de uma para outra', async () => {
    const bia = await secondCompany()
    const product = await createProduct(ana.user.id, { name: 'Body da Ana' })

    expect((await request('GET', '/products', { cookie: ana.cookie })).body.total).toBe(1)
    expect((await request('GET', '/products', { cookie: bia.cookie })).body.total).toBe(0)
    expect((await request('GET', `/products/${product.id}`, { cookie: bia.cookie })).status).toBe(404)
    expect((await request('GET', '/settings/store', { cookie: bia.cookie })).body.storeName).toBe('Loja da Bia')
    expect((await request('GET', '/settings/store', { cookie: ana.cookie })).body.storeName).not.toBe('Loja da Bia')
  })

  test('requisições simultâneas não se misturam', async () => {
    const bia = await secondCompany()
    await createProduct(ana.user.id)
    const totals = await Promise.all(
      Array.from({ length: 40 }, async (_, i) => {
        const own = i % 2 ? bia.cookie : ana.cookie
        return (await request('GET', '/products', { cookie: own })).body.total
      }),
    )
    expect(totals).toEqual(Array.from({ length: 40 }, (_, i) => (i % 2 ? 0 : 1)))
  })

  test('trocar a empresa no começo do token não dá acesso', async () => {
    const bia = await secondCompany()
    const prefix = ana.cookie.match(/c[0-9a-f]{12}_/)![0]
    const forged = bia.cookie.replace(/c[0-9a-f]{12}_/, prefix)
    expect((await request('GET', '/auth/me', { cookie: forged })).status).toBe(401)
    expect((await request('GET', '/auth/me', { cookie: 'sid=c000000000000_x' })).status).toBe(401)
  })

  test('sessão de antes de haver várias empresas continua valendo na primeira loja', async () => {
    await db.insert(sessions).values({
      userId: ana.user.id,
      tokenHash: hashToken('token-antigo'),
      expiresAt: new Date(Date.now() + 60_000),
    })
    const res = await request('GET', '/auth/me', { cookie: 'sid=token-antigo' })
    expect(res.body).toMatchObject({ user: { email: ana.user.email }, support: null })
  })

  test('sem empresa no contexto, o banco de loja é recusado', async () => {
    expect(() => runInCompany(null, () => db.select())).toThrow('fora do contexto')
  })

  test('endereço do site é único e cada site mostra e vende só o da própria loja', async () => {
    const bia = await secondCompany()
    const put = (cookie: string, slug: string) =>
      request('PUT', '/storefront/settings', { cookie, body: { slug, enabled: true } })
    expect((await put(ana.cookie, 'loja-da-ana')).status).toBe(200)
    expect((await put(bia.cookie, 'loja-da-ana')).status).toBe(409)
    expect((await request('GET', '/storefront/settings', { cookie: bia.cookie })).body.slug).toBeNull()
    expect((await put(bia.cookie, 'loja-da-bia')).status).toBe(200)

    const product = await createProduct(ana.user.id, { name: 'Body da Ana' })
    await request('PATCH', `/products/${product.id}`, { cookie: ana.cookie, body: { showOnSite: true } })
    const visit = async (path: string) =>
      (await renderStorefront(services, new URL(`http://localhost${path}`), {}))!.text()
    expect(await visit('/loja-da-ana')).toContain('Body da Ana')
    expect(await visit('/loja-da-bia')).not.toContain('Body da Ana')

    const order = (loja: string) =>
      request('POST', `/public/orders?loja=${loja}`, {
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: {
          items: [{ variantId: product.variants[0]!.id, quantity: 1 }],
          name: 'Cliente',
          whatsapp: '11999998888',
          consent: true,
        },
      })
    expect((await order('loja-da-ana')).status).toBe(201)
    expect((await order('loja-da-bia')).status).toBeGreaterThanOrEqual(400)
    expect((await order('nao-existe')).status).toBe(422)
    expect((await request('GET', '/web-orders', { cookie: ana.cookie })).body).toHaveLength(1)
    expect((await request('GET', '/web-orders', { cookie: bia.cookie })).body).toHaveLength(0)
  })
})

describe('RN-ADM-03 suspender e reativar', () => {
  test('bloqueia na hora o login, as sessões abertas e o site; reativar devolve tudo', async () => {
    const bia = await secondCompany()
    await request('PUT', '/storefront/settings', { cookie: bia.cookie, body: { slug: 'loja-da-bia', enabled: true } })
    const login = () => request('POST', '/auth/login', { body: { email: 'bia@loja.com', password: PASSWORD } })
    const site = () => renderStorefront(services, new URL('http://localhost/loja-da-bia'), {})

    const suspended = await request('POST', `/admin/companies/${bia.id}/suspend`, {
      cookie: adm,
      body: { reason: 'Mensalidade' },
    })
    expect(suspended.body).toMatchObject({ status: 'suspended', statusReason: 'Mensalidade' })
    expect((await request('GET', '/products', { cookie: bia.cookie })).status).toBe(403)
    const refused = await login()
    expect(refused.status).toBe(403)
    expect(refused.body.error.message).toContain('suspenso')
    // senha errada não revela que a loja existe e está suspensa
    const wrong = await request('POST', '/auth/login', { body: { email: 'bia@loja.com', password: 'errada-123' } })
    expect(wrong.status).toBe(401)
    expect(await site()).toBeNull()
    // a outra loja não é afetada
    expect((await request('GET', '/products', { cookie: ana.cookie })).status).toBe(200)

    await request('POST', `/admin/companies/${bia.id}/reactivate`, { cookie: adm })
    expect((await request('GET', '/products', { cookie: bia.cookie })).status).toBe(200)
    expect((await login()).status).toBe(200)
    expect((await site())!.status).toBe(200)
  })
})

describe('RN-ADM-04 link de acesso', () => {
  test('a dona cria outra senha pelo link; a antiga vale até lá', async () => {
    const { id } = await secondCompany()
    const link = await request('POST', `/admin/companies/${id}/access-link`, {
      cookie: adm,
      body: { email: 'bia@loja.com' },
    })
    const login = (password: string) => request('POST', '/auth/login', { body: { email: 'bia@loja.com', password } })
    expect((await login(PASSWORD)).status).toBe(200)
    const token = new URL(link.body.url).searchParams.get('token')!
    await request('POST', '/auth/reset-password', { body: { token, password: 'outra-senha-456' } })
    expect((await login(PASSWORD)).status).toBe(401)
    expect((await login('outra-senha-456')).status).toBe(200)
  })

  test('só para conta da própria empresa', async () => {
    const { id } = await secondCompany()
    const res = await request('POST', `/admin/companies/${id}/access-link`, {
      cookie: adm,
      body: { email: ana.user.email },
    })
    expect(res.status).toBe(400)
    expect(await db.select().from(passwordResets)).toHaveLength(0)
  })
})

describe('RN-ADM-05 acesso de suporte', () => {
  test('entra sem a senha, marcado, com prazo, e tudo fica registrado', async () => {
    const bia = await secondCompany()
    const opened = await support(bia.id)
    expect(opened.status).toBe(200)
    const cookie = opened.sessionCookie!
    const me = await request('GET', '/auth/me', { cookie })
    expect(me.body).toMatchObject({
      user: { email: 'bia@loja.com' },
      support: { by: ADMIN.name, company: 'Loja da Bia' },
    })
    const left = Date.parse(me.body.support.expiresAt) - Date.now()
    expect(left).toBeLessThanOrEqual(2 * 60 * 60_000)

    await request('PUT', '/settings/store', { cookie, body: { city: 'Cuiabá' } })
    const entries = await runInCompany(await companyById(bia.id), () => db.select().from(auditLog))
    expect(entries.find((e) => e.action === 'support_access')).toMatchObject({
      reason: 'Corrigir cadastro',
      supportBy: ADMIN.name,
    })
    expect(entries.filter((e) => e.entity === 'store_settings').at(-1)!.supportBy).toBe(ADMIN.name)
    const detail = await request('GET', `/admin/companies/${bia.id}`, { cookie: adm })
    expect(detail.body.history[0]).toMatchObject({ action: 'support', adminName: ADMIN.name })
    // sair do suporte não derruba a dona
    await request('POST', '/auth/logout', { cookie })
    expect((await request('GET', '/auth/me', { cookie })).status).toBe(401)
    expect((await request('GET', '/auth/me', { cookie: bia.cookie })).status).toBe(200)
  })

  test('não troca a senha nem derruba os aparelhos da dona, e exige motivo', async () => {
    const bia = await secondCompany()
    expect((await support(bia.id, '   ')).status).toBe(400)
    const cookie = (await support(bia.id)).sessionCookie!
    expect((await request('POST', '/auth/logout-all', { cookie })).status).toBe(403)
    const change = { current: PASSWORD, next: 'trocada-pelo-suporte' }
    expect((await request('POST', '/auth/change-password', { cookie, body: change })).status).toBe(403)
  })

  test('funciona com a empresa suspensa e vence no prazo', async () => {
    const bia = await secondCompany()
    await request('POST', `/admin/companies/${bia.id}/suspend`, { cookie: adm, body: {} })
    const cookie = (await support(bia.id)).sessionCookie!
    expect((await request('GET', '/products', { cookie })).status).toBe(200)
    const { database } = await companyById(bia.id)
    await connectionOf(database).sql`update sessions set expires_at = now() where support_by is not null`
    expect((await request('GET', '/products', { cookie })).status).toBe(401)
  })
})

describe('RN-ADM-06 só quem administra entra no painel', () => {
  test('login de loja não abre o painel, e o do painel não abre a loja', async () => {
    expect((await request('GET', '/admin/companies')).status).toBe(401)
    expect((await request('GET', '/admin/companies', { cookie: ana.cookie })).status).toBe(401)
    const asAdmin = ana.cookie.replace('sid=', 'adm=')
    expect((await request('GET', '/admin/companies', { cookie: asAdmin })).status).toBe(401)
    expect((await request('GET', '/products', { cookie: adm.replace('adm=', 'sid=') })).status).toBe(401)
    const login = await request('POST', '/admin/login', { body: { email: ana.user.email, password: DEFAULT_PASSWORD } })
    expect(login.status).toBe(401)
  })

  test('5 senhas erradas bloqueiam; conta do deploy só é criada uma vez; senha mínima de 12', async () => {
    for (let i = 0; i < 5; i++) {
      await request('POST', '/admin/login', { body: { email: 'x@teste.com', password: 'errada' } })
    }
    expect((await request('POST', '/admin/login', { body: { email: 'x@teste.com', password: 'a' } })).status).toBe(429)
    expect(await services.adminAuth.ensureFirst({ ...ADMIN, email: 'outro@teste.com' })).toBeNull()
    expect(services.adminAuth.create({ ...ADMIN, email: 'b@teste.com', password: 'curta-123' })).rejects.toThrow('12')
  })

  test('trocar a senha mantém só a sessão atual', async () => {
    const other = cookieOf(await request('POST', '/admin/login', { body: ADMIN }), 'adm')
    const body = { current: ADMIN.password, next: 'nova-senha-do-admin' }
    expect((await request('POST', '/admin/change-password', { cookie: adm, body })).status).toBe(200)
    expect((await request('GET', '/admin/me', { cookie: adm })).status).toBe(200)
    expect((await request('GET', '/admin/me', { cookie: other })).status).toBe(401)
  })
})

describe('RN-ADM-08 excluir empresa', () => {
  const remove = (id: string, confirm: string) =>
    request('POST', `/admin/companies/${id}/delete`, { cookie: adm, body: { confirm } })
  const databases = async () =>
    (await platformSql`select datname from pg_database where datname like '%\\_test\\_e\\_%'`).length

  test('só com o nome certo; apaga banco, contas e acesso, e o e-mail fica livre', async () => {
    const bia = await secondCompany()
    expect((await remove(bia.id, 'Loja')).status).toBe(400)
    expect(
      (await request('POST', `/admin/companies/${bia.id}/delete`, { cookie: ana.cookie, body: { confirm: 'x' } }))
        .status,
    ).toBe(401)
    expect(await databases()).toBe(1)

    expect((await remove(bia.id, 'Loja da Bia')).status).toBe(200)
    expect(await databases()).toBe(0)
    expect((await request('GET', '/products', { cookie: bia.cookie })).status).toBe(401)
    expect((await request('GET', '/products', { cookie: ana.cookie })).status).toBe(200)
    expect((await remove(bia.id, 'Loja da Bia')).status).toBe(404)
    // sobra só o registro de que foi excluída, sem dados da dona
    const log = await platformSql`select action, details::text as details from admin_log`
    expect(log).toHaveLength(1)
    expect(log[0]!.details).not.toContain('bia@loja.com')
    expect((await create()).status).toBe(200)
  })

  test('a primeira loja também: fica vazia, não volta ao reiniciar, e dá para criar outra', async () => {
    const before = (await services.directory.primary())!
    await createProduct(ana.user.id)
    try {
      expect((await remove(before.id, before.name)).status).toBe(200)
      expect((await request('GET', '/products', { cookie: ana.cookie })).status).toBe(401)
      expect((await runInCompany(before, () => db.select().from(auditLog))).length).toBe(0)
      await runMigrations()
      services.directory.refresh()
      expect((await request('GET', '/admin/companies', { cookie: adm })).body).toEqual([])
      expect((await create({ ownerEmail: ana.user.email })).status).toBe(200)
    } finally {
      // os outros testes usam a primeira loja: volta a mesma
      await platformDb.insert(companies).values(before).onConflictDoNothing()
      services.directory.refresh()
    }
  })
})
