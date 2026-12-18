import type * as SnapshotQueriesModule from "./snapshotQueries";
import { createClient, type Client } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { toRankConfigTrendPoint } from "../rankReporting";
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
let client: Client;
let queries: typeof SnapshotQueriesModule;
beforeAll(async () => {
  client = createClient({ url: "file::memory:" });
  vi.doMock("@/db", () => ({ db: drizzle(client) }));
  await client.executeMultiple(`
    CREATE TABLE rank_tracking_configs (id TEXT PRIMARY KEY, devices TEXT);
    CREATE TABLE rank_tracking_keywords (id TEXT PRIMARY KEY, config_id TEXT, created_at TEXT);
    CREATE TABLE rank_check_runs (id TEXT PRIMARY KEY, config_id TEXT, status TEXT, keywords_total INTEGER, is_subset_run INTEGER, started_at TEXT);
    CREATE TABLE rank_snapshots (id INTEGER PRIMARY KEY, run_id TEXT, tracking_keyword_id TEXT, device TEXT, position INTEGER, outcome TEXT, checked_at TEXT);
    INSERT INTO rank_tracking_configs VALUES ('cfg', 'both');
    INSERT INTO rank_tracking_keywords VALUES ('kw', 'cfg', '2026-01-01 00:00:00');
    INSERT INTO rank_check_runs VALUES
      ('imported', 'cfg', 'completed', 1, 0, '2025-12-25 00:00:00'),
      ('before', 'cfg', 'completed', 1, 0, '2026-10-08 00:00:00'),
      ('legacy-empty', 'cfg', 'completed', 1, 0, '2026-10-15 00:00:00'),
      ('failed', 'cfg', 'failed', 1, 0, '2026-10-22 00:00:00'),
      ('after', 'cfg', 'completed', 1, 0, '2026-11-17 00:00:00'),
      ('subset', 'cfg', 'completed', 1, 1, '2026-11-18 00:00:00'),
      ('other', 'other', 'completed', 1, 0, '2026-11-19 00:00:00');
    INSERT INTO rank_snapshots VALUES
      (0, 'imported', 'kw', 'desktop', 6, NULL, '2025-12-25 00:01:00'),
      (1, 'before', 'kw', 'desktop', 3, NULL, '2026-10-08 00:01:00'),
      (2, 'after', 'kw', 'desktop', NULL, NULL, '2026-11-17 00:01:00'),
      (3, 'subset', 'kw', 'desktop', 2, NULL, '2026-11-18 00:01:00'),
      (4, 'other', 'kw', 'desktop', 1, NULL, '2026-11-19 00:01:00');
  `);
  queries = await import("./snapshotQueries");
});
afterAll(() => client.close());
describe("rank reporting SQL", () => {
  it("retains failed and falsely completed dates, excludes subsets and other configs", async () => {
    const rows = (await queries.getConfigTrend("cfg", "desktop", 730)).map(
      toRankConfigTrendPoint,
    );
    expect(rows.map((r) => r.runId)).toEqual([
      "imported",
      "before",
      "legacy-empty",
      "failed",
      "after",
    ]);
    expect(rows.map((r) => r.top3)).toEqual([0, 1, null, null, 0]);
    expect(rows.map((r) => r.notRanking)).toEqual([0, 0, null, null, 0]);
    expect(rows.map((r) => r.unknown)).toEqual([0, 0, 1, 1, 1]);
  });
  it("keeps empty history columns, including the completely missing device", async () => {
    const desktop = await queries.getPositionMatrix("cfg", "desktop", 3);
    expect(desktop.map((r) => r.runId)).toEqual([
      "legacy-empty",
      "failed",
      "after",
    ]);
    expect(desktop[0].trackingKeywordId).toBeNull();
    expect(desktop[2]).toMatchObject({
      trackingKeywordId: "kw",
      position: null,
    });
    const mobile = await queries.getPositionMatrix("cfg", "mobile", 3);
    expect(mobile).toHaveLength(3);
    expect(mobile.every((r) => r.trackingKeywordId === null)).toBe(true);
  });
  it("distinguishes checked null from missing keyword/device observations", async () => {
    const rows = await queries.getKeywordHistory("cfg", "kw", 730);
    expect(
      rows
        .filter((r) => r.device === "desktop")
        .map((r) => [r.position, r.checked]),
    ).toEqual([
      [6, true],
      [3, true],
      [null, false],
      [null, false],
      [null, true],
      [2, true],
    ]);
    expect(
      rows.filter((r) => r.device === "mobile").map((r) => r.checked),
    ).toEqual([false, false, false, false]);
  });
});
