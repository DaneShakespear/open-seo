import { describe, expect, it } from "vitest";
import { toRankConfigTrendPoint, reportedRunStatus } from "./rankReporting";
const row = {
  runId: "run",
  checkedAt: "2026-10-08 00:00:00",
  expected: 43,
  total: 43,
  top3: 1,
  top4to10: 2,
  top11to20: 3,
  notRanking: 35,
  unverified: 0,
  unknown: 0,
  beyond20: 2,
};
describe("rank reporting", () => {
  it("leaves zero-result and partial checks unknown instead of zero ranks", () => {
    for (const total of [0, 42]) {
      expect(toRankConfigTrendPoint({ ...row, total })).toMatchObject({
        top3: null,
        notRanking: null,
        unknown: 43 - total,
      });
    }
  });
  it("separates checked-not-found from positions beyond twenty", () => {
    expect(toRankConfigTrendPoint(row)).toMatchObject({
      total: 43,
      expected: 43,
      unknown: 0,
      notRanking: 35,
      beyond20: 2,
    });
  });
  it("reports legacy empty success as failed without mutating its stored record", () => {
    const run = { status: "completed" as const, keywordsChecked: 0 };
    expect(reportedRunStatus(run)).toBe("failed");
    expect(run.status).toBe("completed");
    expect(reportedRunStatus({ ...run, keywordsChecked: 43 })).toBe(
      "completed",
    );
    expect(reportedRunStatus({ status: "running", keywordsChecked: 0 })).toBe(
      "running",
    );
  });
});
