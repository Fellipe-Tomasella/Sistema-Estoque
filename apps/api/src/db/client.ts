// Um banco por empresa (decisão 045). `db` é sempre o banco da empresa da requisição em andamento.
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { env } from '../config/env'
import { requireCompany } from './company-context'
import * as platformSchema from './platform/schema'
import * as schema from './schema'

/** Banco do DATABASE_URL: o da primeira empresa. Os outros ficam no mesmo servidor, com este nome como prefixo. */
export const primaryDatabase = decodeURIComponent(new URL(env.databaseUrl).pathname.slice(1))
export const platformDatabase = `${primaryDatabase}_admin`
export const companyDatabase = (key: string) => `${primaryDatabase}_e_${key}`

const urlOf = (database: string) => {
  const url = new URL(env.databaseUrl)
  url.pathname = `/${encodeURIComponent(database)}`
  return url.toString()
}

function open(database: string, max: number) {
  // idle_timeout: empresa sem movimento não segura conexão do Postgres
  const sql = postgres(urlOf(database), { max, idle_timeout: 60, onnotice: () => {} })
  return { sql, db: drizzle(sql, { schema, casing: 'snake_case' }) }
}

const connections = new Map<string, ReturnType<typeof open>>()

/** Conexões de um banco de empresa (abertas no primeiro uso). */
export function connectionOf(database: string) {
  let connection = connections.get(database)
  if (!connection) connections.set(database, (connection = open(database, env.isTest ? 5 : 6)))
  return connection
}

export async function closeConnection(database: string) {
  const connection = connections.get(database)
  connections.delete(database)
  await connection?.sql.end()
}

export const platformSql = postgres(urlOf(platformDatabase), { max: 5, idle_timeout: 60, onnotice: () => {} })
export const platformDb = drizzle(platformSql, { schema: platformSchema, casing: 'snake_case' })

/** Encerra tudo (scripts e testes). */
export async function closeConnections() {
  await Promise.all([platformSql.end(), ...[...connections.keys()].map(closeConnection)])
}

export type Database = ReturnType<typeof open>['db']
/** Transação aberta por um service; repositories aceitam `Database | Tx`. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
export type DbOrTx = Database | Tx

/**
 * Os services e repositories são criados uma vez e guardam este objeto; cada uso vai para o banco da empresa do
 * contexto. Sem empresa no contexto, dá erro.
 */
export const db = new Proxy({} as Database, {
  get(_target, property) {
    const current = connectionOf(requireCompany().database).db
    const value = Reflect.get(current, property) as unknown
    return typeof value === 'function' ? value.bind(current) : value
  },
})
