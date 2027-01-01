import { z } from "zod";
import { buildRankCheckResult } from "./rank-result";
import {
  SerpGoogleLocalFinderLiveAdvancedRequestInfo,
  SerpGoogleMapsLiveAdvancedRequestInfo,
  SerpGoogleOrganicLiveAdvancedRequestInfo,
  SerpGoogleOrganicTaskPostRequestInfo,
} from "dataforseo-client";
import { billedSerpApi, serpApi } from "@/server/lib/dataforseo/core";
import { createDataforseoBillingClassifier } from "@/server/lib/dataforseoBillingClassification";
import { MAX_TASKS_PER_POST } from "@/server/lib/dataforseo/shared";
import {
  assertOk,
  DataforseoChargedTaskError,
  buildTaskBilling,
  isNoResultsTask,
  isRecord,
  isTaskInProgress,
  parseTaskItems,
  type DataforseoApiResponse,
} from "@/server/lib/dataforseo/envelope";
import { AppError } from "@/server/lib/errors";
import type { RankMatchOutcome } from "@/server/lib/dataforseo/rankMatch";
import { verifyRankOrganicResults } from "@/shared/rank-tracking";

/**
 * DataForSEO caps a live `resolve_goto_urls` call at 260s. The shared SERP
 * client times out at 60s, which would abort the resolver, so rank-check live
 * calls get their own budget. Interactive SERP reads stay on the short client.
 */
const RESOLVE_GOTO_LIVE_TIMEOUT_MS = 270_000;

const classifyRankCheckBillingError = createDataforseoBillingClassifier({
  pathPrefix: "/serp/",
  billingIssueCode: "DATAFORSEO_PAYMENT_REQUIRED",
  billingIssueMessage: "DataForSEO payment required",
});

/** DataForSEO bills SERPs in pages of 10; depth outside 10-100 is rejected. */
function clampSerpDepth(depth: number): number {
  return Math.min(100, Math.max(10, depth));
}

/**
 * The installed client always serializes `stop_crawl_on_match` as null, and
 * `find_targets_in` only applies together with it. DataForSEO rejects both,
 * so rank checks crawl the requested depth and match the domain locally.
 */
function prepareOrganicRequest<T extends { toJSON(data?: object): object }>(
  request: T,
  options?: { resolveGotoUrls?: boolean; verifyOrganicResults?: boolean },
): T {
  const serialize = request.toJSON.bind(request);
  request.toJSON = (data?: object) => {
    const body = serialize(data);
    if (!isRecord(body)) {
      throw new Error("DataForSEO SERP request did not serialize to an object");
    }
    delete body.stop_crawl_on_match;
    delete body.find_targets_in;
    // The installed client has no field for this. Rank checks ask DataForSEO
    // to follow goto redirects. Interactive SERP reads leave it off: the
    // resolver can run past the shared 60s client timeout.
    if (options?.resolveGotoUrls) body.resolve_goto_urls = true;
    // Only TSB opts in explicitly; preserve other clients' existing provider defaults.
    if (options?.verifyOrganicResults) body.resolve_poisoned_results = true;
    return body;
  };
  return request;
}

// Kept as a hand-written schema: the SDK's BaseSerpApiElementItem type omits
// etv / estimated_paid_traffic_cost / backlinks_info / rank_changes, which we
// rely on. The fields survive deserialization (the SDK copies unknown keys), so
// validating here is both our type-safety guard and how we read those fields.
const serpSnapshotItemSchema = z
  .object({
    type: z.string(),
    rank_group: z.number().nullable().optional(),
    rank_absolute: z.number().nullable().optional(),
    domain: z.string().nullable().optional(),
    title: z.string().nullable().optional(),
    url: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    breadcrumb: z.string().nullable().optional(),
    etv: z.number().nullable().optional(),
    estimated_paid_traffic_cost: z.number().nullable().optional(),
    backlinks_info: z
      .object({
        referring_domains: z.number().nullable().optional(),
        backlinks: z.number().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    rank_changes: z
      .object({
        previous_rank_absolute: z.number().nullable().optional(),
        is_new: z.boolean().nullable().optional(),
        is_up: z.boolean().nullable().optional(),
        is_down: z.boolean().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

export type SerpLiveItem = z.infer<typeof serpSnapshotItemSchema>;

export async function fetchLiveSerp(input: {
  keyword: string;
  locationCode: number;
  languageCode: string;
}): Promise<DataforseoApiResponse<SerpLiveItem[]>> {
  const response = await billedSerpApi().googleOrganicLiveAdvanced([
    prepareOrganicRequest(
      new SerpGoogleOrganicLiveAdvancedRequestInfo({
        keyword: input.keyword,
        location_code: input.locationCode,
        language_code: input.languageCode,
        device: "desktop",
        os: "windows",
        depth: 100,
      }),
    ),
  ]);
  const task = assertOk(response);
  return {
    data: parseTaskItems(
      "google-organic-live-advanced",
      task,
      serpSnapshotItemSchema,
    ),
    billing: buildTaskBilling(task),
  };
}

export interface RankCheckResult {
  keywordId: string;
  keyword: string;
  position: number | null;
  url: string | null;
  serpFeatures: string[];
  /**
   * ranked: organic position for the tracked domain.
   * not_ranking: every organic result was readable and none was the domain.
   * unverified: a completed SERP still had an opaque Google wrapper (or an
   * organic row with no host), so a miss cannot be confirmed.
   * Transport and task failures are not this field — those stay a failed task.
   */
  outcome: RankMatchOutcome;
}

export async function fetchRankCheckSerp(input: {
  keyword: string;
  keywordId: string;
  locationCode: number;
  languageCode: string;
  locationName?: string;
  device: "desktop" | "mobile";
  targetDomain: string;
  depth: number;
}): Promise<DataforseoApiResponse<RankCheckResult>> {
  const depth = clampSerpDepth(input.depth);
  const locationParams = input.locationName
    ? { location_name: input.locationName }
    : { location_code: input.locationCode };
  const response = await billedSerpApi(
    classifyRankCheckBillingError,
    RESOLVE_GOTO_LIVE_TIMEOUT_MS,
  ).googleOrganicLiveAdvanced([
    prepareOrganicRequest(
      new SerpGoogleOrganicLiveAdvancedRequestInfo({
        keyword: input.keyword,
        ...locationParams,
        language_code: input.languageCode,
        device: input.device,
        os: input.device === "desktop" ? "windows" : "android",
        depth,
      }),
      {
        resolveGotoUrls: true,
        verifyOrganicResults: verifyRankOrganicResults(input.targetDomain),
      },
    ),
  ]);

  // "No Search Results" (40501) is valid for obscure/new keywords — treat as an
  // empty result set rather than failing the whole rank-tracking run.
  // 402 / 40200 is not an empty SERP: it means the DataForSEO account cannot pay.
  const partialTask =
    response?.status_code === 20000 &&
    response.tasks?.[0]?.status_code === 40106
      ? response.tasks[0]
      : null;
  const task =
    partialTask ??
    assertOk(response, {
      treatNoResultsAsEmpty: true,
      classify: classifyRankCheckBillingError,
      classifyPath: "/v3/serp/google/organic/live/advanced",
    });
  const items = parseTaskItems(
    "google-organic-live-advanced",
    task,
    serpSnapshotItemSchema,
  );

  let result: RankCheckResult;
  try {
    result = buildRankCheckResult(input, items);
  } catch (error) {
    throw new DataforseoChargedTaskError(
      error instanceof Error ? error.message : String(error),
      buildTaskBilling(task),
    );
  }
  if (partialTask && result.position === null) {
    throw new DataforseoChargedTaskError(
      partialTask.status_message ?? "Partial SERP cannot establish absence",
      buildTaskBilling(task),
    );
  }
  return {
    data: result,
    billing: buildTaskBilling(task),
  };
}

// ---------------------------------------------------------------------------
// Task-queue rank checks (manual and scheduled runs). DataForSEO's standard
// queue costs ~30% of the live endpoint; tasks complete in ~5 minutes on
// average. The flow is task_post (charged) -> poll task_get (free) -> one
// free final collection of original pending tasks -> one queued retry for
// definitively failed or rejected pairs, orchestrated by the rank check
// workflow.
// ---------------------------------------------------------------------------

export interface RankCheckTaskInput {
  keyword: string;
  keywordId: string;
  device: "desktop" | "mobile";
}

export interface PostedRankCheckTask extends RankCheckTaskInput {
  taskId: string;
}

export async function postRankCheckTasks(input: {
  tasks: RankCheckTaskInput[];
  targetDomain?: string;
  locationCode: number;
  languageCode: string;
  locationName?: string;
  depth: number;
}): Promise<DataforseoApiResponse<PostedRankCheckTask[]>> {
  if (input.tasks.length === 0 || input.tasks.length > MAX_TASKS_PER_POST) {
    throw new AppError(
      "INTERNAL_ERROR",
      `task_post accepts 1-${MAX_TASKS_PER_POST} tasks, got ${input.tasks.length}`,
    );
  }
  const depth = clampSerpDepth(input.depth);
  const locationParams = input.locationName
    ? { location_name: input.locationName }
    : { location_code: input.locationCode };
  const response = await billedSerpApi(
    classifyRankCheckBillingError,
  ).googleOrganicTaskPost(
    input.tasks.map((task) =>
      prepareOrganicRequest(
        new SerpGoogleOrganicTaskPostRequestInfo({
          keyword: task.keyword,
          ...locationParams,
          language_code: input.languageCode,
          device: task.device,
          os: task.device === "desktop" ? "windows" : "android",
          depth,
          // Echoed back on the response entry and task_get; used to map a
          // DataForSEO task id back to our keyword without relying on order.
          tag: `${task.keywordId}:${task.device}`,
        }),
        // Normal-priority queued tasks default this to true. Set it anyway so
        // a later priority change cannot silently stop unwrapping goto URLs.
        // Resolution happens while the task waits in the queue, not at post.
        {
          resolveGotoUrls: true,
          verifyOrganicResults: verifyRankOrganicResults(input.targetDomain),
        },
      ),
    ),
  );

  if (!response || response.status_code !== 20000) {
    const message = response?.status_message || "DataForSEO task_post failed";
    throw (
      classifyRankCheckBillingError(
        response?.status_code,
        message,
        "/v3/serp/google/organic/task_post",
      ) ?? new AppError("INTERNAL_ERROR", message)
    );
  }

  // One response entry per submitted task; accepted entries have status 20100
  // "Task Created" and their own cost (charged at post time). Cost is summed
  // over every entry — accepted or not — so anything DataForSEO charged is
  // metered. Rejected entries get no posted task; the workflow falls back to
  // one queued retry for any keyword/device pair missing from the result.
  const byTag = new Map(
    input.tasks.map((task) => [`${task.keywordId}:${task.device}`, task]),
  );
  const posted: PostedRankCheckTask[] = [];
  let costUsd = 0;
  let billingError: AppError | null = null;
  for (const entry of response.tasks ?? []) {
    costUsd += entry.cost ?? 0;
    const tag: unknown = entry.data?.tag;
    const task = typeof tag === "string" ? byTag.get(tag) : undefined;
    if (entry.status_code !== 20100 || !entry.id || !task) {
      billingError ??= classifyRankCheckBillingError(
        entry.status_code,
        entry.status_message ?? "",
        "/v3/serp/google/organic/task_post",
      );
      console.warn(
        `dataforseo.task_post.rejected-entry (${entry.status_code}): ${entry.status_message}`,
      );
      continue;
    }
    posted.push({ ...task, taskId: entry.id });
  }
  // A payment failure with nothing accepted is the account, not one keyword.
  // Returning an empty list let the rank check finish as a successful run
  // that stored zero snapshots.
  if (posted.length === 0 && billingError) throw billingError;

  return {
    data: posted,
    billing: {
      path: ["v3", "serp", "google", "organic", "task_post"],
      costUsd,
    },
  };
}

type RankCheckTaskOutcome =
  | { status: "pending" }
  | { status: "failed"; message: string; code?: string }
  | { status: "completed"; result: RankCheckResult };

/**
 * Collect one queued task's result. Deliberately not metered and not wrapped
 * in the billing envelope: collection is free (the task was charged at
 * task_post for the requested depth). Running task_get through the metering
 * seam would charge the customer twice.
 */
export async function fetchRankCheckTaskResult(input: {
  taskId: string;
  keywordId: string;
  keyword: string;
  targetDomain: string;
}): Promise<RankCheckTaskOutcome> {
  const response = await serpApi(
    classifyRankCheckBillingError,
  ).googleOrganicTaskGetAdvanced(input.taskId);
  const task = response?.tasks?.[0];
  if (!response || response.status_code !== 20000 || !task) {
    throw new AppError(
      "INTERNAL_ERROR",
      response?.status_message || "DataForSEO task_get failed",
    );
  }

  if (isTaskInProgress(task)) {
    return { status: "pending" };
  }

  const partial = task.status_code === 40106;
  if (task.status_code !== 20000 && !partial) {
    // "No Search Results" is valid for obscure/new keywords — same treatment
    // as the live path's treatNoResultsAsEmpty.
    if (!isNoResultsTask(task)) {
      const message =
        task.status_message || `DataForSEO task failed (${task.status_code})`;
      const classified = classifyRankCheckBillingError(
        task.status_code,
        message,
        "/v3/serp/google/organic/task_get/advanced",
      );
      return {
        status: "failed",
        message: classified?.message ?? message,
        ...(classified ? { code: classified.code } : {}),
      };
    }
    return {
      status: "completed",
      result: buildRankCheckResult(input, []),
    };
  }

  const items = parseTaskItems(
    "google-organic-task-get-advanced",
    task,
    serpSnapshotItemSchema,
  );
  const result = buildRankCheckResult(input, items);
  if (partial && result.position === null) {
    return {
      status: "failed",
      message: task.status_message ?? "Partial SERP cannot establish absence",
    };
  }
  return { status: "completed", result };
}

export async function fetchLocalSerp(input: {
  keyword: string;
  locationCoordinate?: string;
  languageCode: string;
  searchType: "maps" | "local_finder";
  device: "desktop" | "mobile";
  depth: number;
  searchPlaces?: boolean;
}): Promise<DataforseoApiResponse<Record<string, unknown>[]>> {
  const os = input.device === "desktop" ? "windows" : "android";

  // Maps and Local Finder return different SDK item models; both carry an index
  // signature, so the typed items assign cleanly to the generic row shape.
  if (input.searchType === "maps") {
    const response = await billedSerpApi().googleMapsLiveAdvanced([
      new SerpGoogleMapsLiveAdvancedRequestInfo({
        keyword: input.keyword,
        location_coordinate: input.locationCoordinate,
        language_code: input.languageCode,
        device: input.device,
        os,
        depth: input.depth,
        search_places: input.searchPlaces,
      }),
    ]);
    // 40501 = billed empty SERP; DataForSEO returns it for some coordinate-only
    // Maps and Local Finder queries (both paths below opt in).
    const task = assertOk(response, { treatNoResultsAsEmpty: true });
    return {
      data: task.result?.[0]?.items ?? [],
      billing: buildTaskBilling(task),
    };
  }

  const response = await billedSerpApi().googleLocalFinderLiveAdvanced([
    new SerpGoogleLocalFinderLiveAdvancedRequestInfo({
      keyword: input.keyword,
      location_coordinate: input.locationCoordinate,
      language_code: input.languageCode,
      device: input.device,
      os,
      depth: input.depth,
    }),
  ]);
  const task = assertOk(response, { treatNoResultsAsEmpty: true });
  return {
    data: task.result?.[0]?.items ?? [],
    billing: buildTaskBilling(task),
  };
}
