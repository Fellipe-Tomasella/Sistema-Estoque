import { defineConfig } from 'drizzle-kit'

// Banco central (empresas e administração). As lojas usam drizzle.config.ts.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/platform/schema.ts',
  out: './src/db/platform/migrations',
  casing: 'snake_case',
  dbCredentials: { url: '' },
})
