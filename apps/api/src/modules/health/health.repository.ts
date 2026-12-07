import { sql } from 'drizzle-orm'
import type { platformDb } from '../../db/client'

export class HealthRepository {
  constructor(private readonly db: typeof platformDb) {}

  async ping(): Promise<void> {
    await this.db.execute(sql`select 1`)
  }
}
