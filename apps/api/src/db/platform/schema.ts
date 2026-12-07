// Banco central (um só, `<banco principal>_admin`): quem são as empresas e quem administra. Nenhum dado de loja fica aqui.
import { sql } from 'drizzle-orm'
import { boolean, check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../schema/columns'

export const companies = pgTable(
  'companies',
  {
    id: id(),
    /** 12 caracteres hexadecimais; vai no começo dos tokens para saber de qual empresa é a sessão. */
    key: text().notNull().unique(),
    name: text().notNull(),
    /** Banco de dados só desta empresa. */
    database: text().notNull().unique(),
    status: text({ enum: ['active', 'suspended'] })
      .notNull()
      .default('active'),
    statusReason: text(),
    notes: text(),
    /** Endereço do site (`/<slug>`): único entre as empresas. Cópia de `storefront_settings.slug`. */
    siteSlug: text().unique(),
    /** Domínio próprio do site, sem `www.` (RN-ADM-07). */
    domain: text().unique(),
    /** Endereços do domínio que já apontam para o servidor: vão para o Traefik. */
    domainHosts: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Respondeu com HTTPS na última conferência: passa a ser o endereço divulgado. */
    domainLive: boolean().notNull().default(false),
    /** A loja que já existia antes de haver várias empresas (banco do DATABASE_URL). */
    isPrimary: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check('companies_status_ck', sql`${table.status} in ('active', 'suspended')`),
    uniqueIndex('companies_primary_uq')
      .on(table.isPrimary)
      .where(sql`${table.isPrimary}`),
  ],
)

/** De qual empresa é cada e-mail de acesso. A senha fica no banco da empresa. */
export const companyAccounts = pgTable('company_accounts', {
  email: text().primaryKey(),
  companyId: uuid()
    .notNull()
    .references(() => companies.id),
  createdAt: createdAt(),
})

export const admins = pgTable('admins', {
  id: id(),
  name: text().notNull(),
  email: text().notNull().unique(),
  passwordHash: text().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const adminSessions = pgTable(
  'admin_sessions',
  {
    id: id(),
    adminId: uuid()
      .notNull()
      .references(() => admins.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull().unique(),
    ip: text(),
    userAgent: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.adminId)],
)

/** O que foi feito no painel de administração. Só INSERT. */
export const adminLog = pgTable(
  'admin_log',
  {
    id: id(),
    adminId: uuid().references(() => admins.id),
    companyId: uuid().references(() => companies.id),
    action: text().notNull(),
    details: jsonb(),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.companyId, table.createdAt)],
)

export type Company = typeof companies.$inferSelect
export type Admin = typeof admins.$inferSelect
