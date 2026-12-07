import { services } from '../src/container'
import { connectionOf, platformSql, primaryDatabase } from '../src/db/client'
import { dropDatabase } from '../src/db/provision'

/** Limpa todas as tabelas do schema public e reinicia as sequências. Usar em `beforeEach` dos testes que gravam no banco. */
export async function resetDatabase(): Promise<void> {
  const { sql } = connectionOf(primaryDatabase)
  const tables = await sql<{ name: string }[]>`
    select quote_ident(tablename) as name from pg_tables where schemaname = 'public'`
  if (tables.length > 0) {
    await sql.unsafe(`truncate ${tables.map((t) => t.name).join(', ')} restart identity cascade`)
  }
  const sequences = await sql<{ name: string }[]>`
    select quote_ident(sequence_name) as name from information_schema.sequences where sequence_schema = 'public'`
  for (const { name } of sequences) await sql.unsafe(`alter sequence ${name} restart`)

  // banco central: sobra só a primeira empresa
  await platformSql`truncate company_accounts, admin_log, admin_sessions, admins`
  const others = await platformSql<
    { database: string }[]
  >`delete from companies where not is_primary returning database`
  for (const { database } of others) await dropDatabase(database)
  await platformSql`update companies set site_slug = null, status = 'active', status_reason = null, notes = null,
    domain = null, domain_hosts = '{}', domain_live = false`
  services.directory.refresh()
}
