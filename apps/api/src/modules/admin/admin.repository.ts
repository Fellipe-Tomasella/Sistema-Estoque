import { and, eq, gt, ne } from 'drizzle-orm'
import type { platformDb } from '../../db/client'
import { admins, adminSessions } from '../../db/platform/schema'

/** Contas e sessões do painel de administração (banco central). */
export class AdminRepository {
  constructor(private readonly db: typeof platformDb) {}

  async findByEmail(email: string) {
    const [admin] = await this.db.select().from(admins).where(eq(admins.email, email))
    return admin
  }
  async hasAdmins() {
    return (await this.db.select({ id: admins.id }).from(admins).limit(1)).length > 0
  }
  async insert(values: typeof admins.$inferInsert) {
    const [admin] = await this.db.insert(admins).values(values).returning()
    return admin!
  }
  async insertSession(values: typeof adminSessions.$inferInsert) {
    await this.db.insert(adminSessions).values(values)
  }
  async findSession(tokenHash: string, now: Date) {
    const [row] = await this.db
      .select({ admin: admins, sessionId: adminSessions.id })
      .from(adminSessions)
      .innerJoin(admins, eq(admins.id, adminSessions.adminId))
      .where(and(eq(adminSessions.tokenHash, tokenHash), gt(adminSessions.expiresAt, now)))
    return row
  }
  async deleteSession(id: string) {
    await this.db.delete(adminSessions).where(eq(adminSessions.id, id))
  }
  async setPassword(adminId: string, passwordHash: string, keepSessionId: string | null) {
    await this.db.transaction(async (tx) => {
      await tx.update(admins).set({ passwordHash }).where(eq(admins.id, adminId))
      await tx
        .delete(adminSessions)
        .where(and(eq(adminSessions.adminId, adminId), keepSessionId ? ne(adminSessions.id, keepSessionId) : undefined))
    })
  }
}
