import { z } from "zod";
import { RankTrackingService } from "@/server/features/rank-tracking/services/RankTrackingService";
import { mcpResponse } from "@/server/mcp/formatters";
import { buildProjectMeta } from "@/server/mcp/context";
import {
  looseObjectOutputSchema,
  optionalMetaOutputSchema,
} from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import {
  formatMcpTable,
  readPath,
  type McpTableColumn,
} from "@/server/mcp/table";
import { projectIdSchema } from "@/server/mcp/schemas";
import { rankTrackerHealth } from "@/shared/rank-tracking";

const RANK_RESULT_COLUMNS: McpTableColumn<unknown>[] = [
  { header: "keyword", value: (row) => readPath(row, "keyword") },
  { header: "desktop", value: (row) => readPath(row, "desktop", "position") },
  {
    header: "desktop status",
    value: (row) => observationStatus(row, "desktop"),
  },
  {
    header: "desktop observed",
    value: (row) => readPath(row, "desktop", "checkedAt"),
  },
  {
    header: "prev (desktop)",
    value: (row) => readPath(row, "desktop", "previousPosition"),
  },
  { header: "mobile", value: (row) => readPath(row, "mobile", "position") },
  { header: "mobile status", value: (row) => observationStatus(row, "mobile") },
  {
    header: "mobile observed",
    value: (row) => readPath(row, "mobile", "checkedAt"),
  },
  {
    header: "prev (mobile)",
    value: (row) => readPath(row, "mobile", "previousPosition"),
  },
];

function observationStatus(row: unknown, device: "desktop" | "mobile") {
  if (readPath(row, device, "checked") === false) return "unknown";
  if (readPath(row, device, "isHistorical") === true) return "earlier check";
  const outcome = readPath(row, device, "outcome");
  if (outcome === "unverified") return "unverified";
  if (outcome === "unknown") return "unknown";
  return readPath(row, device, "position") == null
    ? "not found in returned organic results"
    : "ranked";
}

const inputSchema = {
  projectId: projectIdSchema,
  trackerId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Rank tracker config ID. If omitted, lists all rank trackers in the project.",
    ),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

export const getRankTrackerTool = {
  name: "get_rank_tracker",
  config: {
    title: "Get rank tracker",
    description:
      "Read-only access to rank tracker configs and their latest results. With `trackerId`, returns config + latest snapshot per keyword, including `trackingKeywordId` for removals. Without it, lists all trackers in the project. Uses no credits. Use create_rank_tracker when no tracker exists; then use add_rank_tracking_keywords, remove_rank_tracking_keywords, estimate_rank_tracker_cost, or run_rank_tracker to manage it. `lastSuccessfulRunAt` is the last check that stored results. `lastFailureReason` is why the latest attempt failed (`dataforseo_payment_required` when DataForSEO returns HTTP 402 or status 40200). `lastCheckedAt` on the latest run is snapshot freshness.",
    inputSchema,
    outputSchema: z
      .object({
        configs: z.array(looseObjectOutputSchema).optional(),
        config: looseObjectOutputSchema.optional(),
        results: z
          .object({
            rows: z.array(looseObjectOutputSchema),
            lastSuccessfulRunAt: z.string().nullable(),
            lastFailureReason: z.string().nullable(),
            run: z
              .object({
                id: z.string(),
                lastCheckedAt: z.string().nullable(),
                status: z.enum(["pending", "running", "completed", "failed"]),
                errorMessage: z.string().nullable(),
              })
              .nullable(),
          })
          .passthrough()
          .optional(),
        ...optionalMetaOutputSchema,
      })
      .passthrough(),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    if (!args.trackerId) {
      const configs = await RankTrackingService.getConfigs(args.projectId);
      const text =
        configs.length === 0
          ? "No rank trackers configured for this project."
          : `Rank trackers (${configs.length}):\n` +
            configs
              .map(
                (c) =>
                  `- ${c.id}  ${c.domain}  loc:${c.locationCode}  schedule:${c.scheduleInterval}`,
              )
              .join("\n");
      return mcpResponse({
        text,
        meta: buildProjectMeta(
          context,
          args.projectId,
          `/p/${args.projectId}/rank-tracking`,
        ),
        structuredContent: { configs },
      });
    }

    const { config, results } = await RankTrackingService.getTracker(
      args.trackerId,
      args.projectId,
    );
    const health = rankTrackerHealth(config);
    const text = [
      `Tracker ${config.id} (${config.domain}):`,
      `Schedule: ${config.scheduleInterval}, devices: ${config.devices}, depth: ${config.serpDepth}`,
      `Last successful run: ${health.lastSuccessfulRunAt ?? "never"}`,
      `Last failure reason: ${health.lastFailureReason ?? "none"}`,
      `Latest saved observation: ${results.run?.lastCheckedAt ?? "never"}`,
      `Latest attempt coverage: ${results.coverage.observed}/${results.coverage.expected} device results`,
      results.run?.status === "failed"
        ? `Latest run failed: ${results.run.errorMessage ?? "Unknown error"}`
        : null,
      `Keywords (${results.rows.length}):`,
      results.rows.length === 0
        ? "No keywords tracked yet."
        : formatMcpTable(results.rows, RANK_RESULT_COLUMNS),
    ]
      .filter((line): line is string => line !== null)
      .join("\n");
    return mcpResponse({
      text,
      meta: buildProjectMeta(
        context,
        args.projectId,
        `/p/${args.projectId}/rank-tracking/${args.trackerId}`,
      ),
      structuredContent: {
        config: { ...config, ...health },
        results: { ...results, ...health },
      },
    });
  }),
};
