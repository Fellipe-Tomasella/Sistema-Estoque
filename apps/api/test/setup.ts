// Carregado antes de todos os testes da API: aplica migrations no banco de teste (DATABASE_URL_TEST).
import { afterAll, beforeAll } from 'bun:test'
import { services } from '../src/container'
import { closeConnections } from '../src/db/client'
import { useCompanyOutsideRequests } from '../src/db/company-context'
import { runMigrations } from '../src/db/migrate'

beforeAll(async () => {
  await runMigrations()
  // testes chamam services e `db` fora de requisições: usam a primeira empresa
  useCompanyOutsideRequests((await services.directory.primary())!)
})

afterAll(async () => {
  await closeConnections()
})
