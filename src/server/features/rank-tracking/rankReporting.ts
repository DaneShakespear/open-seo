/** Read-time reporting only: preserve provider history and never infer a rank. */
export function toRankConfigTrendPoint(row: {
  runId: string;
  checkedAt: string;
  expected: number;
  total: number;
  top3: number;
  top4to10: number;
  top11to20: number;
  notFound: number;
  beyond20: number;
}) {
  const total = Number(row.total) || 0;
  const expected = Number(row.expected) || 0;
  const complete = total > 0 && total >= expected;
  return {
    runId: row.runId,
    checkedAt: row.checkedAt,
    total,
    expected,
    unknown: Math.max(0, expected - total),
    top3: complete ? Number(row.top3) || 0 : null,
    top4to10: complete ? Number(row.top4to10) || 0 : null,
    top11to20: complete ? Number(row.top11to20) || 0 : null,
    notRanking: complete ? Number(row.notFound) || 0 : null,
    beyond20: complete ? Number(row.beyond20) || 0 : null,
  };
}

export function reportedRunStatus<
  T extends {
    status: "pending" | "running" | "completed" | "failed";
    keywordsChecked: number;
  },
>(run: T): T["status"] {
  return run.status === "completed" && run.keywordsChecked === 0
    ? "failed"
    : run.status;
}
