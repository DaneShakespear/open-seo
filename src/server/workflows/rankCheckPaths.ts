import type { WorkflowStep } from "cloudflare:workers";
import { MAX_TASKS_PER_POST } from "@/server/lib/dataforseo";
import type {
  PostedRankCheckTask,
  RankCheckTaskInput,
} from "@/server/lib/dataforseo";
import type { RankTrackingConfig } from "@/types/schemas/rank-tracking";
import { pgStep } from "@/server/workflows/pgStep";
import { AppError } from "@/server/lib/errors";
import {
  COLLECT_STEP_CONFIG,
  collectQueuedRound,
  describeTaskFailure,
  isAccountLevelFailure,
  TASK_GETS_PER_COLLECT,
  type CheckContext,
  type CollectRoundOutcome,
  type LiveCheckFailure,
} from "@/server/workflows/rankCheckCollect";

const SINGLE_ATTEMPT_STEP_CONFIG = {
  retries: { limit: 0, delay: "1 second" as const },
  timeout: "2 minutes" as const,
};

type KeywordEntry = { id: string; keyword: string };

export type { LiveCheckFailure };

export interface LiveCheckStats {
  checkedTasks: number;
  failures: LiveCheckFailure[];
}

/** Expand keywords into one task input per keyword/device pair. */
function expandToTaskInputs(
  keywords: KeywordEntry[],
  devices: RankTrackingConfig["devices"],
): RankCheckTaskInput[] {
  const deviceList: Array<"desktop" | "mobile"> =
    devices === "both" ? ["desktop", "mobile"] : [devices];
  return keywords.flatMap((kw) =>
    deviceList.map((device) => ({
      keyword: kw.keyword,
      keywordId: kw.id,
      device,
    })),
  );
}

// Poll cadence for queued tasks. Standard-priority tasks complete in ~5
// minutes on average, so the first check waits 4 minutes. Keep the early
// polls, then allow the provider's 45-minute target and extended processing.
const QUEUED_POLL_INTERVALS = [
  "4 minutes",
  "2 minutes",
  "2 minutes",
  "2 minutes",
  "2 minutes",
  "3 minutes",
  "5 minutes",
  "10 minutes",
  "15 minutes",
  "15 minutes",
  "15 minutes",
  "15 minutes",
] as const;

/** Per-run accounting for the queued path, in keyword/device task units. */
export interface QueuedCheckStats {
  /** Tasks accepted into DataForSEO's queue. */
  queueTasks: number;
  /** Task results collected from the queue within the polling window. */
  queueCollected: number;
  /** Failed or rejected pairs submitted for one queued retry. */
  fallbackTasks: number;
  /** Retry tasks that produced a snapshot. */
  fallbackChecked: number;
  /** Retry or leftover original tasks that failed, with provider detail. */
  fallbackFailures: LiveCheckFailure[];
}

/**
 * Check keywords via DataForSEO's standard task queue (~30% of live cost).
 * Posts every keyword/device pair as a queued task, then polls task_get for
 * up to 90 minutes, writing snapshots incrementally as tasks complete. After
 * that window, remaining original tasks get one free final collection. Tasks
 * still pending or unreadable are reported with their IDs and are not
 * repurchased. Only definitively failed or rejected pairs get one queued
 * retry. Billing happens at task_post.
 */
export async function runQueuedCheck(
  step: WorkflowStep,
  ctx: CheckContext,
): Promise<QueuedCheckStats> {
  const taskInputs = expandToTaskInputs(ctx.keywords, ctx.devices);

  // Post all tasks to the queue, <=100 per request, one metered step each.
  // A failed chunk must not abort the run — earlier chunks were already
  // charged at DataForSEO, so their results have to be collected. The failed
  // chunk's pairs are eligible for one queued retry unless the failure is
  // payment or authentication.
  let pending: PostedRankCheckTask[] = [];
  const fallback: RankCheckTaskInput[] = [];
  const paymentFailures: LiveCheckFailure[] = [];
  for (let i = 0; i < taskInputs.length; i += MAX_TASKS_PER_POST) {
    const chunk = taskInputs.slice(i, i + MAX_TASKS_PER_POST);
    const postIndex = Math.floor(i / MAX_TASKS_PER_POST);
    let posted: PostedRankCheckTask[];
    try {
      posted = await pgStep(
        step,
        `post-tasks-${postIndex}`,
        SINGLE_ATTEMPT_STEP_CONFIG,
        async () =>
          ctx.client.serp.rankCheckTaskPost({
            tasks: chunk,
            targetDomain: ctx.domain,
            locationCode: ctx.locationCode,
            languageCode: ctx.languageCode,
            locationName: ctx.locationName,
            depth: ctx.serpDepth,
          }),
      );
    } catch (error) {
      console.warn(
        `[rank-check] ${ctx.runId} post-tasks-${postIndex} failed:`,
        error,
      );
      const message = error instanceof Error ? error.message : String(error);
      const code = error instanceof AppError ? error.code : undefined;
      if (isAccountLevelFailure(code, message)) {
        paymentFailures.push(
          ...chunk.map((task) => describeTaskFailure(task, error)),
        );
        continue;
      }
      fallback.push(...chunk);
      continue;
    }
    pending.push(...posted);
    if (posted.length < chunk.length) {
      const acceptedKeys = new Set(
        posted.map((t) => `${t.keywordId}:${t.device}`),
      );
      fallback.push(
        ...chunk.filter((t) => !acceptedKeys.has(`${t.keywordId}:${t.device}`)),
      );
    }
  }

  const stats: QueuedCheckStats = {
    queueTasks: pending.length,
    queueCollected: 0,
    fallbackTasks: 0,
    fallbackChecked: 0,
    fallbackFailures: paymentFailures,
  };

  // Poll until everything is collected or the ~90 minute window closes. A
  // collect failure (past its retries) leaves that round's tasks pending for
  // the next round instead of failing the run; the posted tasks are already
  // paid for.
  for (
    let round = 0;
    round < QUEUED_POLL_INTERVALS.length && pending.length > 0;
    round++
  ) {
    await step.sleep(`wait-${round}`, QUEUED_POLL_INTERVALS[round]);

    // Cap task_gets per round so one collect step stays well inside the
    // per-invocation subrequest limit at the 1000-keyword config ceiling.
    const batch = pending.slice(0, TASK_GETS_PER_COLLECT);
    const overflow = pending.slice(TASK_GETS_PER_COLLECT);

    let outcome: CollectRoundOutcome;
    try {
      outcome = await pgStep(
        step,
        `collect-${round}`,
        COLLECT_STEP_CONFIG,
        () => collectQueuedRound(ctx, batch),
      );
    } catch (error) {
      console.warn(`[rank-check] ${ctx.runId} collect-${round} failed:`, error);
      continue;
    }

    stats.queueCollected += outcome.collected;
    pending = [...outcome.stillPending, ...overflow];
    fallback.push(...outcome.failed);
    stats.fallbackFailures.push(...outcome.paymentFailures);
  }

  // Free final collection first: do not buy another search for an original
  // paid task that is still pending or temporarily unreadable.
  const retryCandidates: RankCheckTaskInput[] = [...fallback];
  for (let i = 0; i < pending.length; i += TASK_GETS_PER_COLLECT) {
    const batch = pending.slice(i, i + TASK_GETS_PER_COLLECT);
    let outcome: CollectRoundOutcome | null = null;
    try {
      outcome = await pgStep(
        step,
        `final-free-collect-${i / TASK_GETS_PER_COLLECT}`,
        COLLECT_STEP_CONFIG,
        () => collectQueuedRound(ctx, batch),
      );
    } catch (error) {
      console.warn(
        `[rank-check] ${ctx.runId} final free collection failed:`,
        error,
      );
    }
    if (outcome) {
      stats.queueCollected += outcome.collected;
      retryCandidates.push(...outcome.failed);
      stats.fallbackFailures.push(...outcome.paymentFailures);
    }
    for (const task of outcome ? outcome.stillPending : batch) {
      stats.fallbackFailures.push({
        keywordId: task.keywordId,
        keyword: task.keyword,
        device: task.device,
        code: "UPSTREAM_UNAVAILABLE",
        message: `Original DataForSEO task ${task.taskId} is still pending; collect it for free later.`,
      });
    }
  }

  stats.fallbackTasks = retryCandidates.length;
  if (retryCandidates.length === 0) return stats;
  // Payment or authentication failures must not trigger further paid work.
  if (
    stats.fallbackFailures.some((failure) =>
      isAccountLevelFailure(failure.code, failure.message),
    )
  ) {
    for (const task of retryCandidates) {
      stats.fallbackFailures.push({
        keywordId: task.keywordId,
        keyword: task.keyword,
        device: task.device,
        code: "UPSTREAM_UNAVAILABLE",
        message:
          "Queued retry stopped because DataForSEO reported an account or payment error.",
      });
    }
    return stats;
  }

  // One asynchronous retry, only for the keyword/device pairs that failed.
  let retries: PostedRankCheckTask[] = [];
  for (let i = 0; i < retryCandidates.length; i += MAX_TASKS_PER_POST) {
    const chunk = retryCandidates.slice(i, i + MAX_TASKS_PER_POST);
    try {
      const posted = await pgStep(
        step,
        `retry-post-tasks-${i / MAX_TASKS_PER_POST}`,
        SINGLE_ATTEMPT_STEP_CONFIG,
        async () =>
          ctx.client.serp.rankCheckTaskPost({
            tasks: chunk,
            targetDomain: ctx.domain,
            locationCode: ctx.locationCode,
            languageCode: ctx.languageCode,
            locationName: ctx.locationName,
            depth: ctx.serpDepth,
          }),
      );
      retries.push(...posted);
      const accepted = new Set(posted.map((t) => `${t.keywordId}:${t.device}`));
      for (const task of chunk) {
        if (!accepted.has(`${task.keywordId}:${task.device}`)) {
          stats.fallbackFailures.push({
            keywordId: task.keywordId,
            keyword: task.keyword,
            device: task.device,
            code: "UPSTREAM_UNAVAILABLE",
            message: "DataForSEO did not accept the queued retry.",
          });
        }
      }
    } catch (error) {
      stats.fallbackFailures.push(
        ...chunk.map((task) => describeTaskFailure(task, error)),
      );
      // An ambiguous post may have been charged. Do not submit it again.
      break;
    }
  }

  // If a retry post threw, report any later chunks that were never submitted.
  const reported = new Set(
    stats.fallbackFailures.map((f) => `${f.keywordId}:${f.device}`),
  );
  const retried = new Set(retries.map((t) => `${t.keywordId}:${t.device}`));
  for (const task of retryCandidates) {
    const key = `${task.keywordId}:${task.device}`;
    if (!reported.has(key) && !retried.has(key)) {
      stats.fallbackFailures.push({
        keywordId: task.keywordId,
        keyword: task.keyword,
        device: task.device,
        code: "UPSTREAM_UNAVAILABLE",
        message:
          "Queued retry was not submitted after an earlier submission error.",
      });
    }
  }

  for (
    let round = 0;
    round < QUEUED_POLL_INTERVALS.length && retries.length > 0;
    round++
  ) {
    await step.sleep(`retry-wait-${round}`, QUEUED_POLL_INTERVALS[round]);
    const next: PostedRankCheckTask[] = [];
    for (let i = 0; i < retries.length; i += TASK_GETS_PER_COLLECT) {
      const batch = retries.slice(i, i + TASK_GETS_PER_COLLECT);
      try {
        const outcome = await pgStep(
          step,
          `retry-collect-${round}-${i / TASK_GETS_PER_COLLECT}`,
          COLLECT_STEP_CONFIG,
          () => collectQueuedRound(ctx, batch),
        );
        stats.fallbackChecked += outcome.collected;
        stats.fallbackFailures.push(...outcome.paymentFailures);
        next.push(...outcome.stillPending);
        for (const task of outcome.failed) {
          stats.fallbackFailures.push({
            keywordId: task.keywordId,
            keyword: task.keyword,
            device: task.device,
            code: "UPSTREAM_UNAVAILABLE",
            message: `DataForSEO queued retry task ${task.taskId} failed.`,
          });
        }
      } catch (error) {
        console.warn(
          `[rank-check] ${ctx.runId} retry collection failed:`,
          error,
        );
        next.push(...batch);
      }
    }
    retries = next;
  }
  for (const task of retries) {
    stats.fallbackFailures.push({
      keywordId: task.keywordId,
      keyword: task.keyword,
      device: task.device,
      code: "UPSTREAM_UNAVAILABLE",
      message: `DataForSEO queued retry task ${task.taskId} is still pending; collect it for free later.`,
    });
  }
  return stats;
}
