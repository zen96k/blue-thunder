import { asc } from "drizzle-orm"
import type { Db } from "../../database/client.ts"
import { sources } from "../../database/schema/sources.ts"
import { parseSourceId, type Source } from "../domain/source.ts"

/** 全ての取得先を登録順に返す。 */
export const listSources = async ({ db }: { db: Db }): Promise<Source[]> => {
  const rows = await db
    .select({ id: sources.id, slug: sources.slug, feedUrl: sources.feedUrl })
    .from(sources)
    .orderBy(asc(sources.id))
  return rows.map(({ id, slug, feedUrl }) => ({
    id: parseSourceId({ id }),
    slug,
    feedUrl,
  }))
}
