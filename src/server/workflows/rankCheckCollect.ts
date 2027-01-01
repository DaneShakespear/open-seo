import { RankTrackingRepository } from "@/server/features/rank-tracking/repositories/RankTrackingRepository";
import { fetchRankCheckTaskResult } from "@/server/lib/dataforseo";
import type {
  createDataforseoClient,
  PostedRankCheckTask,
  RankCheckResult,
  RankCheckTaskInput,
} from "@/server/lib/dataforseo";
import type { RankTrackingConfig } from "@/types/schemas/rank-tracking";
import { isDataforseoPaymentFailureSignal } from "@/shared/rank-tracking";
import { AppError } from "@/server/lib/errors";
import { DataforseoChargedTaskError } from "@/server/lib/dataforseo/envelope";

type KeywordEntry = { id: string; keyword: string };
type RankCheckResultWithDevice = RankCheckResult & {
  device: "desktop" | "mobile";
};

export interface CheckContext {
  client: ReturnType<typeof createDataforseoClient>;
  keywords: KeywordEntry[];
  devices: RankTrackingConfig["devices"];
  serpDepth: number;
  domain: string;
  locationCode: number;
  languageCode: string;
  locationName?: string;
  runId: string;
}

export interface LiveCheckFailure {
  keywordId: string;
  keyword: string;
  device: "desktop" | "mobile";
  code: string;
  message: string;
  chargedCostUsd?: number;
}

export function describeTaskFailure(
  task: RankCheckTaskInput,
  error: unknown,
): LiveCheckFailure {
  const message = (error instanceof Error ? error.message : String(error))
    .replace(/\s+/g, " ")
    .slice(0, 300);
  return {
    keywordId: task.keywordId,
    keyword: task.keyword,
    device: task.device,
    code: error instanceof AppError ? error.code : "INTERNAL_ERROR",
    message,
    ...(error instanceof DataforseoChargedTaskError
      ? { chargedCostUsd: error.billing.costUsd }
      : {}),
  };
}

export function isAccountLevelFailure(
  code: string | null | undefined,
  message: string | null | undefined,
): boolean {
  return (
    code === "DATAFORSEO_AUTH_FAILED" ||
    isDataforseoPaymentFailureSignal(code, message)
  );
}

function mapResultsToSnapshotRows(
  runId: string,
  results: RankCheckResultWithDevice[],
) {
  return results.map((r) => ({
    runId,
    trackingKeywordId: r.keywordId,
    keyword: r.keyword,
    device: r.device,
    position: r.position,
    url: r.url,
    outcome: r.outcome,
    serpFeatures:
      r.serpFeatures.length > 0 ? JSON.stringify(r.serpFeatures) : null,
  }));
}

/** Concurrent task_get requests within a collect step. */
const TASK_GET_CONCURRENCY = 25;

/** Max task_get calls per collect round (bounds one round's fan-out). */
export const TASK_GETS_PER_COLLECT = 500;

// Collect steps may issue hundreds of task_get calls, so they get more room
// than a 2-minute timeout. Unlike the metered steps, retrying is safe and
// free: task_get isn't charged and snapshot inserts are onConflictDoNothing.
export const COLLECT_STEP_CONFIG = {
  retries: { limit: 2, delay: "10 seconds" as const },
  timeout: "5 minutes" as const,
};

export interface CollectRoundOutcome {
  /** Snapshots written this round. */
  collected: number;
  /** Tasks still in DataForSEO's queue — poll again next round. */
  stillPending: PostedRankCheckTask[];
  /** Tasks DataForSEO failed — eligible for one queued retry. */
  failed: PostedRankCheckTask[];
  /** Account-level payment failures. A retry would fail the same way. */
  paymentFailures: LiveCheckFailure[];
}

/**
 * Fetch results for queued tasks (one free task_get each), persist completed
 * snapshots, and update run progress. Transient task_get failures stay
 * pending for the next round.
 */
export async function collectQueuedRound(
  ctx: CheckContext,
  tasks: PostedRankCheckTask[],
): Promise<CollectRoundOutcome> {
  const completed: RankCheckResultWithDevice[] = [];
  const stillPending: PostedRankCheckTask[] = [];
  const failed: PostedRankCheckTask[] = [];
  const paymentFailures: LiveCheckFailure[] = [];

  for (let i = 0; i < tasks.length; i += TASK_GET_CONCURRENCY) {
    const chunk = tasks.slice(i, i + TASK_GET_CONCURRENCY);
    const settled = await Promise.allSettled(
      chunk.map((task) =>
        fetchRankCheckTaskResult({
          taskId: task.taskId,
          keywordId: task.keywordId,
          keyword: task.keyword,
          targetDomain: ctx.domain,
        }),
      ),
    );
    settled.forEach((result, index) => {
      const task = chunk[index];
      if (result.status === "rejected") {
        const failure = describeTaskFailure(task, result.reason);
        if (isAccountLevelFailure(failure.code, failure.message)) {
          paymentFailures.push(failure);
        } else {
          // Transient fetch failure — try again next round.
          console.warn(
            `[rank-check] ${ctx.runId} task_get failed:`,
            result.reason,
          );
          stillPending.push(task);
        }
      } else if (result.value.status === "pending") {
        stillPending.push(task);
      } else if (result.value.status === "failed") {
        console.warn(
          `[rank-check] ${ctx.runId} task ${task.taskId} failed: ${result.value.message}`,
        );
        if (isAccountLevelFailure(result.value.code, result.value.message)) {
          paymentFailures.push({
            keywordId: task.keywordId,
            keyword: task.keyword,
            device: task.device,
            code: result.value.code ?? "DATAFORSEO_PAYMENT_REQUIRED",
            message: result.value.message,
          });
        } else {
          failed.push(task);
        }
      } else {
        completed.push({ ...result.value.result, device: task.device });
      }
    });
  }

  if (completed.length > 0) {
    await RankTrackingRepository.insertSnapshots(
      mapResultsToSnapshotRows(ctx.runId, completed),
    );
    // Progress for the UI; finalize recounts from the DB anyway.
    const snapshots = await RankTrackingRepository.getSnapshotsForRun(
      ctx.runId,
    );
    await RankTrackingRepository.updateRun(ctx.runId, {
      keywordsChecked: new Set(snapshots.map((s) => s.trackingKeywordId)).size,
    });
  }

  return { collected: completed.length, stillPending, failed, paymentFailures };
}
