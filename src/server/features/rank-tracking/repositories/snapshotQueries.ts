import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  lte,
  max,
  min,
  or,
  isNotNull,
  sql,
} from "drizzle-orm";
import { db } from "@/db";
import {
  rankCheckRuns,
  rankSnapshots,
  rankTrackingConfigs,
  rankTrackingKeywords,
} from "@/db/schema";
import { toSqliteTimestamp } from "@/server/features/rank-tracking/rankTrackingTimestamps";

function cutoffTimestamp(sinceDays: number): string {
  return toSqliteTimestamp(
    new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000),
  );
}

/**
 * Flat per-keyword position series across completed and failed full runs,
 * ordered oldest first. `checked` distinguishes a saved observation from a
 * missing one. A saved null is not by itself a confirmed miss: `outcome` says
 * whether the check missed, could not be read, or predates that distinction.
 */
export async function getKeywordHistory(
  configId: string,
  trackingKeywordId: string,
  sinceDays: number,
) {
  const rows = await Promise.all(
    (["desktop", "mobile"] as const).map((device) =>
      db
        .select({
          device: sql<"desktop" | "mobile">`${device}`,
          checkedAt: rankCheckRuns.startedAt,
          position: rankSnapshots.position,
          outcome: rankSnapshots.outcome,
          snapshotId: rankSnapshots.id,
        })
        .from(rankCheckRuns)
        .innerJoin(
          rankTrackingConfigs,
          eq(rankCheckRuns.configId, rankTrackingConfigs.id),
        )
        .innerJoin(
          rankTrackingKeywords,
          and(
            eq(rankTrackingKeywords.configId, rankCheckRuns.configId),
            eq(rankTrackingKeywords.id, trackingKeywordId),
          ),
        )
        .leftJoin(
          rankSnapshots,
          and(
            eq(rankSnapshots.runId, rankCheckRuns.id),
            eq(rankSnapshots.trackingKeywordId, trackingKeywordId),
            eq(rankSnapshots.device, device),
          ),
        )
        .where(
          and(
            eq(rankCheckRuns.configId, configId),
            inArray(rankCheckRuns.status, ["completed", "failed"]),
            or(
              eq(rankCheckRuns.isSubsetRun, false),
              isNotNull(rankSnapshots.id),
            ),
            // A saved snapshot remains authoritative after device settings change.
            or(
              eq(rankTrackingConfigs.devices, "both"),
              eq(rankTrackingConfigs.devices, device),
              isNotNull(rankSnapshots.id),
            ),
            // Imported observations may predate keyword creation in this app.
            or(
              isNotNull(rankSnapshots.id),
              gte(rankCheckRuns.startedAt, rankTrackingKeywords.createdAt),
            ),
            gte(rankCheckRuns.startedAt, cutoffTimestamp(sinceDays)),
          ),
        )
        .orderBy(asc(rankCheckRuns.startedAt)),
    ),
  );
  return rows
    .flat()
    .map(({ snapshotId, ...row }) => ({
      ...row,
      checked: snapshotId !== null,
    }))
    .toSorted((a, b) => a.checkedAt.localeCompare(b.checkedAt));
}

/** Per-run observations and expected keyword counts, including empty terminal runs. */
export async function getConfigTrend(
  configId: string,
  device: "desktop" | "mobile",
  sinceDays: number,
) {
  return db
    .select({
      runId: rankCheckRuns.id,
      checkedAt: rankCheckRuns.startedAt,
      expected: rankCheckRuns.keywordsTotal,
      status: rankCheckRuns.status,
      total: count(rankSnapshots.id),
      top3: sql<number>`sum(case when ${rankSnapshots.position} between 1 and 3 then 1 else 0 end)`,
      top4to10: sql<number>`sum(case when ${rankSnapshots.position} between 4 and 10 then 1 else 0 end)`,
      top11to20: sql<number>`sum(case when ${rankSnapshots.position} between 11 and 20 then 1 else 0 end)`,
      beyond20: sql<number>`sum(case when ${rankSnapshots.position} > 20 then 1 else 0 end)`,
      notRanking: sql<number>`sum(case when ${rankSnapshots.position} is null and ${rankSnapshots.outcome} = 'not_ranking' then 1 else 0 end)`,
      unverified: sql<number>`sum(case when ${rankSnapshots.position} is null and ${rankSnapshots.outcome} = 'unverified' then 1 else 0 end)`,
      unknown: sql<number>`sum(case when ${rankSnapshots.id} is not null and ${rankSnapshots.position} is null and (${rankSnapshots.outcome} is null or ${rankSnapshots.outcome} not in ('not_ranking', 'unverified')) then 1 else 0 end)`,
    })
    .from(rankCheckRuns)
    .leftJoin(
      rankSnapshots,
      and(
        eq(rankSnapshots.runId, rankCheckRuns.id),
        eq(rankSnapshots.device, device),
      ),
    )
    .where(
      and(
        eq(rankCheckRuns.configId, configId),
        inArray(rankCheckRuns.status, ["completed", "failed"]),
        eq(rankCheckRuns.isSubsetRun, false),
        gte(rankCheckRuns.startedAt, cutoffTimestamp(sinceDays)),
      ),
    )
    .groupBy(
      rankCheckRuns.id,
      rankCheckRuns.startedAt,
      rankCheckRuns.keywordsTotal,
      rankCheckRuns.status,
    )
    .orderBy(asc(rankCheckRuns.startedAt));
}

/**
 * Recent per-keyword positions for one device as a flat list, for the "by date"
 * history matrix. Bounded to the last `runLimit` completed runs; the client
 * pivots these into keyword rows × run (date) columns.
 */
export async function getPositionMatrix(
  configId: string,
  device: "desktop" | "mobile",
  runLimit: number,
) {
  const recentRunIds = db
    .select({ id: rankCheckRuns.id })
    .from(rankCheckRuns)
    .where(
      and(
        eq(rankCheckRuns.configId, configId),
        inArray(rankCheckRuns.status, ["completed", "failed"]),
        eq(rankCheckRuns.isSubsetRun, false),
      ),
    )
    .orderBy(desc(rankCheckRuns.startedAt))
    .limit(runLimit);

  return db
    .select({
      runId: rankCheckRuns.id,
      checkedAt: rankCheckRuns.startedAt,
      trackingKeywordId: rankSnapshots.trackingKeywordId,
      position: rankSnapshots.position,
      outcome: rankSnapshots.outcome,
    })
    .from(rankCheckRuns)
    .leftJoin(
      rankSnapshots,
      and(
        eq(rankSnapshots.runId, rankCheckRuns.id),
        eq(rankSnapshots.device, device),
      ),
    )
    .where(inArray(rankCheckRuns.id, recentRunIds))
    .orderBy(asc(rankCheckRuns.startedAt));
}

/**
 * Pick one snapshot per keyword+device from completed runs, using SQL GROUP BY
 * + self-join instead of loading all snapshots into JS memory.
 *
 * No keywordIds needed — scoped to the config via a completed-runs subquery,
 * so subset runs are included automatically.
 */
export async function getSnapshotsForConfig(
  configId: string,
  opts: { beforeDate?: string; order: "latest" | "earliest" },
) {
  const completedRunIds = db
    .select({ id: rankCheckRuns.id })
    .from(rankCheckRuns)
    .where(
      and(
        eq(rankCheckRuns.configId, configId),
        eq(rankCheckRuns.status, "completed"),
      ),
    );

  const aggFn = opts.order === "latest" ? max : min;

  const conditions = [inArray(rankSnapshots.runId, completedRunIds)];
  if (opts.beforeDate) {
    conditions.push(lte(rankSnapshots.checkedAt, opts.beforeDate));
  }

  const grouped = db
    .select({
      trackingKeywordId: rankSnapshots.trackingKeywordId,
      device: rankSnapshots.device,
      targetCheckedAt: aggFn(rankSnapshots.checkedAt).as("target_checked_at"),
    })
    .from(rankSnapshots)
    .where(and(...conditions))
    .groupBy(rankSnapshots.trackingKeywordId, rankSnapshots.device)
    .as("grouped");

  return db
    .select({
      id: rankSnapshots.id,
      runId: rankSnapshots.runId,
      trackingKeywordId: rankSnapshots.trackingKeywordId,
      keyword: rankSnapshots.keyword,
      device: rankSnapshots.device,
      position: rankSnapshots.position,
      url: rankSnapshots.url,
      serpFeatures: rankSnapshots.serpFeatures,
      outcome: rankSnapshots.outcome,
      checkedAt: rankSnapshots.checkedAt,
    })
    .from(rankSnapshots)
    .innerJoin(
      grouped,
      and(
        eq(rankSnapshots.trackingKeywordId, grouped.trackingKeywordId),
        eq(rankSnapshots.device, grouped.device),
        eq(rankSnapshots.checkedAt, grouped.targetCheckedAt),
      ),
    )
    .where(inArray(rankSnapshots.runId, completedRunIds));
}

export async function getLatestSnapshotsForKeywords(configId: string) {
  return getSnapshotsForConfig(configId, { order: "latest" });
}

export async function getSnapshotsBeforeDate(
  configId: string,
  beforeDate: string,
) {
  return getSnapshotsForConfig(configId, { beforeDate, order: "latest" });
}

export async function getEarliestSnapshotsForKeywords(
  configId: string,
  keywordIds: string[],
) {
  if (keywordIds.length === 0) return [];

  const completedRunIds = db
    .select({ id: rankCheckRuns.id })
    .from(rankCheckRuns)
    .where(
      and(
        eq(rankCheckRuns.configId, configId),
        eq(rankCheckRuns.status, "completed"),
      ),
    );

  // D1 caps bound parameters at 100 per statement. The query binds N keyword
  // IDs plus 4 params from the completedRunIds subquery (referenced twice).
  // (Postgres allows far more, but the chunking is harmless there.)
  const CHUNK_SIZE = 90;
  const allResults: Awaited<ReturnType<typeof getSnapshotsForConfig>> = [];

  for (let i = 0; i < keywordIds.length; i += CHUNK_SIZE) {
    const chunk = keywordIds.slice(i, i + CHUNK_SIZE);

    const grouped = db
      .select({
        trackingKeywordId: rankSnapshots.trackingKeywordId,
        device: rankSnapshots.device,
        targetCheckedAt: min(rankSnapshots.checkedAt).as("target_checked_at"),
      })
      .from(rankSnapshots)
      .where(
        and(
          inArray(rankSnapshots.runId, completedRunIds),
          inArray(rankSnapshots.trackingKeywordId, chunk),
        ),
      )
      .groupBy(rankSnapshots.trackingKeywordId, rankSnapshots.device)
      .as("grouped");

    const rows = await db
      .select({
        id: rankSnapshots.id,
        runId: rankSnapshots.runId,
        trackingKeywordId: rankSnapshots.trackingKeywordId,
        keyword: rankSnapshots.keyword,
        device: rankSnapshots.device,
        position: rankSnapshots.position,
        url: rankSnapshots.url,
        serpFeatures: rankSnapshots.serpFeatures,
        outcome: rankSnapshots.outcome,
        checkedAt: rankSnapshots.checkedAt,
      })
      .from(rankSnapshots)
      .innerJoin(
        grouped,
        and(
          eq(rankSnapshots.trackingKeywordId, grouped.trackingKeywordId),
          eq(rankSnapshots.device, grouped.device),
          eq(rankSnapshots.checkedAt, grouped.targetCheckedAt),
        ),
      )
      .where(inArray(rankSnapshots.runId, completedRunIds));

    allResults.push(...rows);
  }

  return allResults;
}
