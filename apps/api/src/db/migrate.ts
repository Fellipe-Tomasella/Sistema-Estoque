// Prepara todos os bancos: o central (criado se não existir), o da primeira empresa e o de cada outra empresa.
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { fileURLToPath } from 'node:url'
import { env } from '../config/env'
import { CompaniesRepository } from '../modules/companies/companies.repository'
import { closeConnections, connectionOf, platformDatabase, platformDb, primaryDatabase } from './client'
import { createDatabase } from './provision'

export const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url))
const platformMigrationsFolder = fileURLToPath(new URL('./platform/migrations', import.meta.url))

export const migrateCompanyDatabase = (database: string) => migrate(connectionOf(database).db, { migrationsFolder })

export async function runMigrations(): Promise<void> {
  await createDatabase(platformDatabase)
  await migrate(platformDb, { migrationsFolder: platformMigrationsFolder })
  await migrateCompanyDatabase(primaryDatabase)

  const companies = new CompaniesRepository(platformDb)
  // produção nova começa sem nenhuma empresa; a loja do DATABASE_URL só existe se já tem conta ou veio em FIRST_USER_*
  await companies.ensurePrimary(primaryDatabase, !env.isProduction || Boolean(env.firstUser.email))
  for (const company of await companies.all()) {
    if (!company.isPrimary) await migrateCompanyDatabase(company.database)
    // e-mails e endereço do site no banco central: preenche os da loja que já existia e corrige divergência
    await companies.syncDirectory(company)
  }
}

if (import.meta.main) {
  await runMigrations()
  console.log('Migrations aplicadas.')
  await closeConnections()
}
