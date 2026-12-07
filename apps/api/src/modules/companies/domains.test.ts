import { domainHosts, normalizeDomain } from '@hyperstore/shared'
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { resetDatabase } from '../../../test/db'
import { createProduct, loggedIn } from '../../../test/factories'
import { handle, request } from '../../../test/http'
import { services } from '../../container'
import { platformDb, platformSql } from '../../db/client'
import { CompaniesRepository } from './companies.repository'
import type { DnsResult, DomainProbe } from './domain-probe'
import { DomainsService, siteUrlOf } from './domains.service'

const IP = '203.0.113.10'
const DOMAIN = 'jooliv.com.br'
const WWW = `www.${DOMAIN}`
const ADMIN = { name: 'Admin Teste', email: 'admin@teste.com', password: 'senha-do-admin-123' }

/** Rede de mentira: o teste decide o que o DNS e o HTTPS respondem. */
const dns: Record<string, DnsResult> = {}
let httpsOk = false
const probe: DomainProbe = {
  dns: async (host) => dns[host] ?? { state: 'missing' },
  https: async () => httpsOk,
}
const domains = new DomainsService(new CompaniesRepository(platformDb), services.directory, probe, IP)

let adm: string
let ana: Awaited<ReturnType<typeof loggedIn>>
let id: string
const primary = async () => (await services.directory.primary())!
const setDomain = (domain: string | null, company = id) =>
  request('PUT', `/admin/companies/${company}/domain`, { cookie: adm, body: { domain } })
const visit = (url: string, init?: RequestInit) => handle(new Request(url, init))

beforeEach(async () => {
  await resetDatabase()
  services.directory.refresh()
  for (const key of Object.keys(dns)) delete dns[key]
  httpsOk = false
  await services.adminAuth.create(ADMIN)
  const login = await request('POST', '/admin/login', { body: ADMIN })
  adm = login.headers.getSetCookie()[0]!.split(';')[0]!
  ana = await loggedIn()
  id = (await primary()).id
})
afterAll(resetDatabase)

/** Site no ar em /jooliv e o domínio já apontado, com HTTPS. */
async function liveSite() {
  await request('PUT', '/storefront/settings', {
    cookie: ana.cookie,
    body: { enabled: true, slug: 'jooliv', title: 'Jooliv' },
  })
  const product = await createProduct(ana.user.id, { name: 'Body Renda' })
  await request('PATCH', `/products/${product.id}`, { cookie: ana.cookie, body: { showOnSite: true } })
  await setDomain(DOMAIN)
  dns[DOMAIN] = dns[WWW] = { state: 'ok' }
  httpsOk = true
  await domains.check(id)
  return product
}

describe('RN-ADM-07 cadastrar o domínio', () => {
  test('aceita o endereço colado do navegador e guarda sem www', () => {
    expect(normalizeDomain(' https://www.Jooliv.com.br/colecao?x=1 ')).toBe(DOMAIN)
    for (const bad of ['', 'jooliv', '10.0.0.1', 'a b.com', 'x`).com', 'localhost'])
      expect(normalizeDomain(bad)).toBeNull()
    expect(domainHosts(DOMAIN)).toEqual([DOMAIN, WWW])
    expect(domainHosts('loja.jooliv.com')).toEqual(['loja.jooliv.com'])
  })

  test('recusa inválido, o endereço do sistema e domínio de outra empresa; registra no histórico', async () => {
    expect((await setDomain('jooliv')).status).toBe(400)
    const [other] = await platformSql`insert into companies (id, key, name, database, domain)
      values (gen_random_uuid(), 'aaaaaaaaaaaa', 'Outra', 'banco_que_nao_existe', 'outra.com') returning id`
    expect((await setDomain('www.outra.com')).status).toBe(409)
    await platformSql`delete from companies where id = ${other!.id}`

    const saved = await setDomain(`www.${DOMAIN}`)
    expect(saved.body).toMatchObject({ domain: DOMAIN, live: false, hosts: [{ host: DOMAIN, pointed: false }, {}] })
    expect((await setDomain(null)).body.domain).toBeNull()
    const history = (await request('GET', `/admin/companies/${id}`, { cookie: adm })).body.history
    expect(history.map((h: { action: string }) => h.action)).toEqual(['domain_remove', 'domain'])
  })

  test('só o painel de administração mexe nisso', async () => {
    expect(
      (await request('PUT', `/admin/companies/${id}/domain`, { cookie: ana.cookie, body: { domain: DOMAIN } })).status,
    ).toBe(401)
  })
})

describe('RN-ADM-07 conferir o apontamento', () => {
  test('só vai para o Traefik o que aponta para o servidor; só é divulgado depois do HTTPS', async () => {
    await setDomain(DOMAIN)
    expect(await domains.traefikConfig('http://hyperstore-app:3000')).toEqual({})

    dns[DOMAIN] = { state: 'other', found: ['198.51.100.1'] }
    expect((await domains.check(id)).hosts[0]).toMatchObject({ pointed: false, dns: { found: ['198.51.100.1'] } })
    expect(await domains.traefikConfig('http://hyperstore-app:3000')).toEqual({})

    dns[DOMAIN] = { state: 'ok' }
    expect(await domains.check(id)).toMatchObject({ live: false, hosts: [{ pointed: true }, { pointed: false }] })
    const config = JSON.stringify(await domains.traefikConfig('http://hyperstore-app:3000'))
    expect(config).toContain(`Host(\`${DOMAIN}\`)`)
    expect(config).not.toContain(WWW)
    expect(config).toContain('"url":"http://hyperstore-app:3000"')
    expect(siteUrlOf(await primary(), 'jooliv')).toBe(`${process.env.APP_ORIGIN}/jooliv`)

    httpsOk = true
    await domains.checkPending()
    expect(siteUrlOf(await primary(), 'jooliv')).toBe(`https://${DOMAIN}`)
  })

  test('DNS sem resposta não derruba domínio que já funcionava; trocar o domínio recomeça', async () => {
    await liveSite()
    dns[DOMAIN] = dns[WWW] = { state: 'unknown' }
    expect((await domains.check(id)).hosts.every((h) => h.pointed)).toBe(true)
    expect((await setDomain('nova.com')).body).toMatchObject({
      live: false,
      hosts: [{ pointed: false }, { pointed: false }],
    })
  })

  test('a lista para o Traefik não abre para quem vem da internet', async () => {
    await liveSite()
    const inside = await visit('http://hyperstore-app:3000/api/traefik')
    expect(JSON.stringify(await inside.json())).toContain(DOMAIN)
    const headers = { 'x-forwarded-for': '1.2.3.4' }
    expect((await visit('http://hyperstore-app:3000/api/traefik', { headers })).status).toBe(404)
    expect((await visit('http://painel.exemplo.com/api/traefik')).status).toBe(404)
    expect((await visit(`http://${DOMAIN}/api/traefik`)).status).toBe(404)
  })
})

describe('RN-ADM-07 o site no domínio da loja', () => {
  test('abre na raiz, com links sem o nome da loja; o endereço antigo continua e indica o domínio', async () => {
    await liveSite()
    const home = await visit(`http://${DOMAIN}/`)
    expect(home.status).toBe(200)
    const body = await home.text()
    expect(body).toContain('Jooliv')
    expect(body).toContain(`rel="canonical" href="https://${DOMAIN}"`)
    expect(body).toContain('href="/sacola"')
    expect(body.includes('href="/jooliv')).toBe(false)
    expect((await visit(`http://${DOMAIN}/sacola`)).status).toBe(200)
    expect((await visit(`http://${DOMAIN}/nada`)).status).toBe(404)
    expect((await visit(`http://${DOMAIN}/%E0%A4%A`)).status).toBe(404)
    expect((await request('GET', '/storefront/address', { cookie: ana.cookie })).body.siteUrl).toBe(`https://${DOMAIN}`)
  })

  test('www leva para o endereço principal', async () => {
    await liveSite()
    const res = await visit(`http://${WWW}/sacola?x=1`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`https://${DOMAIN}/sacola?x=1`)
  })

  test('o painel, o login e a administração não abrem no domínio da loja', async () => {
    await liveSite()
    expect((await visit(`http://${DOMAIN}/api/settings/store`, { headers: { cookie: ana.cookie } })).status).toBe(404)
    expect((await visit(`http://${DOMAIN}/api/admin/companies`, { headers: { cookie: adm } })).status).toBe(404)
    expect((await visit(`http://${DOMAIN}/login`)).status).toBe(404)
  })

  test('pedido pelo domínio entra na loja certa; de outra origem é recusado', async () => {
    const product = await liveSite()
    const variantId = product.variants[0]!.id
    const order = (origin: string) =>
      visit(`http://${DOMAIN}/api/public/orders?loja=outra-loja`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), origin },
        body: JSON.stringify({
          items: [{ variantId, quantity: 1 }],
          name: 'Cliente',
          whatsapp: '11999998888',
          consent: true,
        }),
      })
    expect((await order('https://site-estranho.com')).status).toBe(403)
    const res = await order(`https://${DOMAIN}`)
    const body = await res.text()
    expect({ status: res.status, body }).toMatchObject({ status: 201 })
    expect((await request('GET', '/web-orders', { cookie: ana.cookie })).body).toHaveLength(1)
  })

  test('empresa suspensa ou site desligado: “fora do ar”', async () => {
    await liveSite()
    await request('PUT', '/storefront/settings', { cookie: ana.cookie, body: { enabled: false } })
    expect((await visit(`http://${DOMAIN}/`)).status).toBe(503)
    await request('PUT', '/storefront/settings', { cookie: ana.cookie, body: { enabled: true } })
    expect((await visit(`http://${DOMAIN}/`)).status).toBe(200)
    await request('POST', `/admin/companies/${id}/suspend`, { cookie: adm, body: { reason: null } })
    expect((await visit(`http://${DOMAIN}/`)).status).toBe(503)
  })
})
