import { randomBytes } from 'node:crypto'
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm'
import { connectionOf, type platformDb } from '../../db/client'
import { adminLog, admins, companies, companyAccounts, type Company } from '../../db/platform/schema'
import { storeSettings, storefrontSettings, users } from '../../db/schema'
import { isUniqueViolation } from '../../shared/sql'

type PlatformDb = typeof platformDb

export const newCompanyKey = () => randomBytes(6).toString('hex')

/** Números de uso de uma empresa, lidos do banco dela. */
export interface CompanyUsage {
  accounts: { name: string; email: string }[]
  lastAccessAt: string | null
  products: number
  photos: number
  sales: number
  salesLast30Days: number
  databaseBytes: number
}

/** Banco central: empresas, e-mails de acesso e histórico do painel de administração. */
export class CompaniesRepository {
  constructor(private readonly db: PlatformDb) {}

  all() {
    return this.db
      .select()
      .from(companies)
      .orderBy(desc(companies.isPrimary), asc(sql`lower(${companies.name})`))
  }

  async companyIdOfEmail(email: string) {
    const [row] = await this.db.select().from(companyAccounts).where(eq(companyAccounts.email, email))
    return row?.companyId ?? null
  }

  async slugOwner(slug: string, exceptCompanyId: string) {
    const [row] = await this.db
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.siteSlug, slug), ne(companies.id, exceptCompanyId)))
    return row?.id ?? null
  }

  insertAccount(email: string, companyId: string) {
    return this.db.insert(companyAccounts).values({ email, companyId }).onConflictDoNothing()
  }

  /** Empresa nova e o e-mail da dona juntos: se o e-mail já tem dona, nada é gravado. */
  insert(values: typeof companies.$inferInsert, email: string) {
    return this.db.transaction(async (tx) => {
      const [company] = await tx.insert(companies).values(values).returning()
      await tx.insert(companyAccounts).values({ email, companyId: company!.id })
      return company!
    })
  }

  /** Só para desfazer uma criação que falhou no meio. */
  undoInsert(companyId: string) {
    return this.db.transaction(async (tx) => {
      await tx.delete(adminLog).where(eq(adminLog.companyId, companyId))
      await tx.delete(companyAccounts).where(eq(companyAccounts.companyId, companyId))
      await tx.delete(companies).where(eq(companies.id, companyId))
    })
  }

  async update(id: string, changes: Partial<Pick<Company, 'name' | 'notes' | 'status' | 'statusReason' | 'siteSlug'>>) {
    const [company] = await this.db.update(companies).set(changes).where(eq(companies.id, id)).returning()
    return company
  }

  async log(entry: typeof adminLog.$inferInsert) {
    await this.db.insert(adminLog).values(entry)
  }

  history(companyId: string, limit = 50) {
    return this.db
      .select({
        id: adminLog.id,
        action: adminLog.action,
        details: adminLog.details,
        createdAt: adminLog.createdAt,
        adminName: admins.name,
      })
      .from(adminLog)
      .leftJoin(admins, eq(admins.id, adminLog.adminId))
      .where(eq(adminLog.companyId, companyId))
      .orderBy(desc(adminLog.createdAt))
      .limit(limit)
  }

  // Leituras no banco da empresa

  async usage(database: string): Promise<CompanyUsage> {
    const { db } = connectionOf(database)
    const [accounts, [row]] = await Promise.all([
      db.select({ name: users.name, email: users.email }).from(users).orderBy(asc(users.createdAt)),
      db.execute<Record<string, string | number | null>>(sql`select
        (select count(*)::int from products where active) as products,
        (select count(*)::int from product_images) as photos,
        (select count(*)::int from sales where status = 'confirmed') as sales,
        (select count(*)::int from sales where status = 'confirmed' and business_date > current_date - 30) as sales_30,
        pg_database_size(current_database())::float8 as bytes,
        to_char(greatest(
          (select max(last_seen_at) from sessions where support_by is null),
          (select max(created_at) from audit_log where entity = 'user' and action = 'login' and support_by is null)
        ) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as last_access`),
    ])
    return {
      accounts,
      lastAccessAt: (row!.last_access as string | null) ?? null,
      products: Number(row!.products),
      photos: Number(row!.photos),
      sales: Number(row!.sales),
      salesLast30Days: Number(row!.sales_30),
      databaseBytes: Number(row!.bytes),
    }
  }

  // Preparação (migrate.ts)

  /** A loja do DATABASE_URL vira a primeira empresa, com o nome que ela já tem nas configurações. */
  async ensurePrimary(database: string) {
    const [store] = await connectionOf(database).db.select({ name: storeSettings.storeName }).from(storeSettings)
    await this.db
      .insert(companies)
      .values({ key: newCompanyKey(), name: store?.name ?? 'Minha loja', database, isPrimary: true })
      .onConflictDoNothing()
  }

  async syncDirectory(company: Company) {
    const { db } = connectionOf(company.database)
    for (const { email } of await db.select({ email: users.email }).from(users)) {
      await this.insertAccount(email, company.id)
    }
    const [site] = await db.select({ slug: storefrontSettings.slug }).from(storefrontSettings)
    const slug = site?.slug ?? null
    if (slug === company.siteSlug) return
    try {
      await this.update(company.id, { siteSlug: slug })
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
      console.error(`Endereço de site repetido entre empresas: /${slug} (${company.name}).`)
    }
  }
}
