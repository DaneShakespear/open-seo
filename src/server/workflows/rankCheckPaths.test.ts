import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowStep } from "cloudflare:workers";
import { AppError } from "@/server/lib/errors";
import { runQueuedCheck } from "./rankCheckPaths";

const mocks = vi.hoisted(() => ({
  insertSnapshots: vi.fn(),
  updateRun: vi.fn(),
  getSnapshotsForRun: vi.fn(async () => [{ trackingKeywordId: "kw_1" }]),
  fetchRankCheckTaskResult: vi.fn(),
}));

vi.mock(
  "@/server/features/rank-tracking/repositories/RankTrackingRepository",
  () => ({ RankTrackingRepository: mocks }),
);
vi.mock("@/server/lib/dataforseo", () => ({
  fetchRankCheckTaskResult: mocks.fetchRankCheckTaskResult,
  MAX_TASKS_PER_POST: 100,
}));
vi.mock("@/server/workflows/pgStep", () => ({
  pgStep: (
    _step: unknown,
    _name: string,
    _config: unknown,
    fn: () => unknown,
  ) => fn(),
}));

const completedResult = {
  status: "completed" as const,
  result: {
    keywordId: "kw_1",
    keyword: "alpha",
    position: 3,
    url: "https://example.com/",
    serpFeatures: ["organic"],
  },
};

function queuedContext(rankCheckTaskPost: ReturnType<typeof vi.fn>) {
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the mocked SERP methods are used
    client: { serp: { rankCheckTaskPost } } as never,
    keywords: [{ id: "kw_1", keyword: "alpha" }],
    devices: "desktop" as const,
    serpDepth: 20,
    domain: "example.com",
    locationCode: 2840,
    languageCode: "en",
    runId: "run_1",
  };
}

describe("queued collection window", () => {
  beforeEach(() => {
    mocks.insertSnapshots.mockResolvedValue(undefined);
    mocks.updateRun.mockResolvedValue(undefined);
  });

  it("collects a delayed paid task after 15 minutes without buying a fallback", async () => {
    let polls = 0;
    mocks.fetchRankCheckTaskResult.mockImplementation(async () =>
      ++polls <= 8 ? { status: "pending" } : completedResult,
    );
    const task = {
      keywordId: "kw_1",
      keyword: "alpha",
      device: "desktop",
      taskId: "paid-task",
    };
    const rankCheckTaskPost = vi.fn(async () => [task]);
    const sleep = vi.fn(async () => undefined);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- workflow is run with mocked steps
    const stats = await runQueuedCheck({ sleep } as unknown as WorkflowStep, {
      ...queuedContext(rankCheckTaskPost),
    });
    expect(stats.queueCollected).toBe(1);
    expect(stats.fallbackTasks).toBe(0);
    expect(sleep).toHaveBeenCalledTimes(9);
    expect(rankCheckTaskPost).toHaveBeenCalledTimes(1);
  });

  it("collects a still-pending original task for free instead of retrying it", async () => {
    mocks.fetchRankCheckTaskResult.mockResolvedValue({ status: "pending" });
    const task = {
      keywordId: "kw_1",
      keyword: "alpha",
      device: "desktop",
      taskId: "paid-task",
    };
    const rankCheckTaskPost = vi.fn(async () => [task]);
    const sleep = vi.fn(async () => undefined);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- workflow is run with mocked steps
    const stats = await runQueuedCheck({ sleep } as unknown as WorkflowStep, {
      ...queuedContext(rankCheckTaskPost),
    });

    expect(rankCheckTaskPost).toHaveBeenCalledTimes(1);
    expect(stats.fallbackTasks).toBe(0);
    expect(stats.fallbackFailures).toEqual([
      expect.objectContaining({
        keywordId: "kw_1",
        device: "desktop",
        message:
          "Original DataForSEO task paid-task is still pending; collect it for free later.",
      }),
    ]);
  });

  it("does not repurchase an original task when collection stays unreadable", async () => {
    mocks.fetchRankCheckTaskResult.mockRejectedValue(
      new Error("task_get unavailable"),
    );
    const task = {
      keywordId: "kw_1",
      keyword: "alpha",
      device: "desktop",
      taskId: "paid-task",
    };
    const rankCheckTaskPost = vi.fn(async () => [task]);
    const sleep = vi.fn(async () => undefined);

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- workflow is run with mocked steps
    const stats = await runQueuedCheck({ sleep } as unknown as WorkflowStep, {
      ...queuedContext(rankCheckTaskPost),
    });

    expect(rankCheckTaskPost).toHaveBeenCalledTimes(1);
    expect(stats.fallbackTasks).toBe(0);
    expect(stats.fallbackFailures[0]?.message).toContain("paid-task");
  });

  it("retries a definitively failed pair once through the queue", async () => {
    mocks.fetchRankCheckTaskResult.mockImplementation(
      async (input: { taskId: string }) =>
        input.taskId === "retry-task"
          ? completedResult
          : {
              status: "failed",
              message: "Internal SE Server Error",
              code: "40101",
            },
    );
    const rankCheckTaskPost = vi
      .fn()
      .mockResolvedValueOnce([
        {
          keywordId: "kw_1",
          keyword: "alpha",
          device: "desktop",
          taskId: "original-task",
        },
      ])
      .mockResolvedValueOnce([
        {
          keywordId: "kw_1",
          keyword: "alpha",
          device: "desktop",
          taskId: "retry-task",
        },
      ]);
    const sleep = vi.fn(async () => undefined);

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- workflow is run with mocked steps
    const stats = await runQueuedCheck({ sleep } as unknown as WorkflowStep, {
      ...queuedContext(rankCheckTaskPost),
    });

    expect(rankCheckTaskPost).toHaveBeenCalledTimes(2);
    expect(stats.fallbackTasks).toBe(1);
    expect(stats.fallbackChecked).toBe(1);
    expect(stats.fallbackFailures).toEqual([]);
  });

  it("does not retry after a payment or authentication error", async () => {
    const rankCheckTaskPost = vi.fn(async () => {
      throw new AppError(
        "DATAFORSEO_PAYMENT_REQUIRED",
        "DataForSEO payment required",
      );
    });
    const sleep = vi.fn(async () => undefined);

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- workflow is run with mocked steps
    const stats = await runQueuedCheck({ sleep } as unknown as WorkflowStep, {
      ...queuedContext(rankCheckTaskPost),
    });

    expect(rankCheckTaskPost).toHaveBeenCalledTimes(1);
    expect(stats.fallbackTasks).toBe(0);
    expect(stats.fallbackFailures).toEqual([
      expect.objectContaining({
        keywordId: "kw_1",
        code: "DATAFORSEO_PAYMENT_REQUIRED",
      }),
    ]);
  });

  it("does not retry after an authentication error", async () => {
    const rankCheckTaskPost = vi.fn(async () => {
      throw new AppError("DATAFORSEO_AUTH_FAILED", "DataForSEO HTTP 401");
    });
    const sleep = vi.fn(async () => undefined);

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- workflow is run with mocked steps
    const stats = await runQueuedCheck({ sleep } as unknown as WorkflowStep, {
      ...queuedContext(rankCheckTaskPost),
    });

    expect(rankCheckTaskPost).toHaveBeenCalledTimes(1);
    expect(stats.fallbackFailures).toEqual([
      expect.objectContaining({
        keywordId: "kw_1",
        code: "DATAFORSEO_AUTH_FAILED",
      }),
    ]);
  });
});
