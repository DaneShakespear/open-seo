import { useMemo, useState } from "react";
import { Copy, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { Modal } from "@/client/components/Modal";
import { buildCsv, downloadCsv } from "@/client/lib/csv";
import { captureClientEvent } from "@/client/lib/posthog";
import { getRankKeywordHistory } from "@/serverFunctions/rank-tracking";
import type { RankKeywordHistoryPoint } from "@/serverFunctions/rank-tracking";
import { LOCATIONS } from "@/client/features/keywords/locations";
import { formatLocationLabel } from "@/shared/keyword-locations";
import { csvChange, DeviceRankCell } from "./RankTrackingTableParts";
import {
  RankTrendChart,
  TrendRangeToggle,
  type TrendSeries,
} from "./RankTrackingTrendChart";
import { absentRankLabel, chartRankValue } from "./rankDisplay";

const DEVICE_STYLE: Record<
  "desktop" | "mobile",
  { label: string; color: string }
> = {
  desktop: { label: "Desktop", color: "#2563eb" },
  mobile: { label: "Mobile", color: "#14b8a6" },
};

export interface KeywordTrendTarget {
  trackingKeywordId: string;
  keyword: string;
}

export function KeywordTrendModal({
  target,
  projectId,
  configId,
  domain,
  locationCode,
  locationName,
  serpDepth,
  onClose,
}: {
  target: KeywordTrendTarget;
  projectId: string;
  configId: string;
  domain: string;
  locationCode: number;
  locationName?: string;
  serpDepth: number;
  onClose: () => void;
}) {
  const [sinceDays, setSinceDays] = useState(730);

  const { data: history, isLoading } = useQuery({
    queryKey: [
      "rankKeywordHistory",
      projectId,
      configId,
      target.trackingKeywordId,
      sinceDays,
    ],
    queryFn: () =>
      getRankKeywordHistory({
        data: {
          projectId,
          configId,
          trackingKeywordId: target.trackingKeywordId,
          sinceDays,
        },
      }),
  });

  const points = useMemo(() => history ?? [], [history]);
  const devices = useMemo(() => deriveDevices(points), [points]);

  // A single run yields one point per device, so for a both-devices config
  // `points.length` is 2 after one check. The trend only fills in once any one
  // device has 2+ checks, so gate the empty state on the per-device count.
  const maxPerDevice = useMemo(
    () =>
      devices.length === 0
        ? 0
        : Math.max(
            ...devices.map((d) => points.filter((p) => p.device === d).length),
          ),
    [points, devices],
  );

  const series: TrendSeries[] = devices.map((device) => ({
    dataKey: device,
    name: DEVICE_STYLE[device].label,
    color: DEVICE_STYLE[device].color,
    strokeDasharray: "4 3",
  }));

  const chartData = useMemo(
    () => buildChartData(points, serpDepth),
    [points, serpDepth],
  );

  const historyRows = useMemo(() => buildHistoryRows(points), [points]);

  const exportRows = () =>
    historyRows.map((r) => [
      new Date(r.checkedAt).toISOString(),
      DEVICE_STYLE[r.device].label,
      r.position ?? "",
      !r.checked
        ? "Unknown (missing check)"
        : r.outcome === "unverified"
          ? "Unverified"
          : r.outcome === "unknown"
            ? "Unknown"
            : r.outcome === "not_ranking" || r.position === null
              ? "Not found in returned organic results"
              : "Checked",
      !r.checked ? "" : csvChange(r.position, r.previousPosition, r.outcome),
    ]);

  const handleCopy = () => {
    const headers = [
      "Date",
      "Device",
      "Position",
      "Status",
      "Change vs previous",
    ];
    void navigator.clipboard.writeText(buildCsv(headers, exportRows()));
    toast.success("Copied to clipboard");
    captureClientEvent("rank_tracking:keyword_trend_copy");
  };

  const handleExport = () => {
    const headers = [
      "Date",
      "Device",
      "Position",
      "Status",
      "Change vs previous",
    ];
    downloadCsv(
      `rank-history-${slugify(target.keyword)}.csv`,
      buildCsv(headers, exportRows()),
    );
    captureClientEvent("rank_tracking:keyword_trend_export");
  };

  return (
    <Modal
      onClose={onClose}
      labelledBy="keyword-trend-title"
      maxWidth="max-w-3xl"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id="keyword-trend-title" className="text-lg font-semibold">
            {target.keyword}
          </h3>
          <p className="text-xs text-base-content/60">
            {domain} &middot;{" "}
            {locationName
              ? formatLocationLabel(locationName, 2)
              : (LOCATIONS[locationCode] ?? "US")}{" "}
            &middot; Position over time
          </p>
        </div>
        <TrendRangeToggle value={sinceDays} onChange={setSinceDays} />
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="size-5 animate-spin text-base-content/50" />
        </div>
      ) : maxPerDevice <= 1 ? (
        <EmptyState count={maxPerDevice} />
      ) : (
        <>
          <p className="text-xs text-base-content/60">
            Only observed organic positions are plotted. Gaps have no numeric
            rank; the history below distinguishes not found from missing checks.
          </p>
          <RankTrendChart
            data={chartData}
            series={series}
            serpDepth={serpDepth}
            renderTooltip={(label, entries) => (
              <ChartTooltip label={label} entries={entries} />
            )}
          />

          <div className="flex items-center justify-end gap-2">
            <button className="btn btn-ghost btn-xs gap-1" onClick={handleCopy}>
              <Copy className="size-3.5" />
              Copy
            </button>
            <button
              className="btn btn-ghost btn-xs gap-1"
              onClick={handleExport}
            >
              <Download className="size-3.5" />
              Export CSV
            </button>
          </div>

          <div className="max-h-64 overflow-auto rounded-lg border border-base-300">
            <table className="table table-sm">
              <thead className="sticky top-0 bg-base-100">
                <tr>
                  <th>Date</th>
                  {devices.length > 1 && <th>Device</th>}
                  <th>Position</th>
                  <th>Δ vs previous check</th>
                </tr>
              </thead>
              <tbody>
                {historyRows.map((r, idx) => {
                  // No prior ranking to compare against (first check, or the
                  // previous check was unranked): show the lone position as a
                  // centered neutral pill so it doesn't look like a stray number
                  // next to the "before → after" rows.
                  const noPrevious =
                    r.outcome === "ranked" &&
                    r.position !== null &&
                    r.previousOutcome !== "ranked";
                  return (
                    <tr key={`${r.device}-${r.checkedAt}-${idx}`}>
                      <td className="whitespace-nowrap text-xs">
                        {new Date(r.checkedAt).toLocaleDateString()}
                      </td>
                      {devices.length > 1 && (
                        <td className="text-xs">
                          {DEVICE_STYLE[r.device].label}
                        </td>
                      )}
                      <td>
                        {!r.checked ? (
                          <span className="text-xs text-warning">
                            Unknown (missing check)
                          </span>
                        ) : r.outcome === "ranked" && r.position != null ? (
                          <span className="font-mono text-sm">
                            {r.position}
                          </span>
                        ) : (
                          <span className="text-base-content/40 text-xs">
                            {absentRankLabel(r.outcome, serpDepth)}
                          </span>
                        )}
                      </td>
                      <td>
                        {noPrevious ? (
                          // Invisible placeholders matching the "before → after"
                          // layout so the lone pill lines up under the position
                          // badge column instead of floating.
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-6" aria-hidden />
                            <span aria-hidden className="opacity-0">
                              →
                            </span>
                            <span className="font-mono rounded bg-base-200 px-1.5 py-0.5 text-xs font-semibold text-base-content/70">
                              {r.position}
                            </span>
                          </span>
                        ) : (
                          <DeviceRankCell
                            serpDepth={serpDepth}
                            result={{
                              checked: r.checked,
                              position: r.position,
                              previousPosition: r.previousPosition,
                              rankingUrl: null,
                              serpFeatures: [],
                              outcome: r.outcome,
                              previousOutcome: r.previousOutcome,
                            }}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="flex justify-end">
        <button className="btn btn-ghost btn-sm" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

function EmptyState({ count }: { count: number }) {
  return (
    <div className="rounded-lg border border-dashed border-base-300 p-10 text-center text-sm text-base-content/60">
      {count === 0
        ? "No history yet — run a check to start tracking position over time."
        : "Only 1 check so far — the trend chart fills in after the next check."}
    </div>
  );
}

function ChartTooltip({
  label,
  entries,
}: {
  label: number;
  entries: Array<{ dataKey?: string | number; value: number | null }>;
}) {
  return (
    <div className="rounded-md border border-base-300 bg-base-100 px-3 py-2 shadow-sm space-y-0.5">
      <p className="text-xs text-base-content/60">
        {new Date(label).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })}
      </p>
      {entries.map((e) => {
        const device =
          e.dataKey === "desktop" || e.dataKey === "mobile"
            ? DEVICE_STYLE[e.dataKey].label
            : String(e.dataKey ?? "");
        return (
          <p key={String(e.dataKey)} className="text-sm font-medium">
            {device}: {e.value}
          </p>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data shaping
// ---------------------------------------------------------------------------

function deriveDevices(
  points: RankKeywordHistoryPoint[],
): Array<"desktop" | "mobile"> {
  const present = new Set(points.map((p) => p.device));
  return (["desktop", "mobile"] as const).filter((d) => present.has(d));
}

interface ChartRow extends Record<string, unknown> {
  checkedAt: number;
  desktop?: number | null;
  mobile?: number | null;
}

/**
 * Pivot observations by run timestamp. A confirmed miss sits in the bottom
 * band. Missing checks, unverified results, and legacy unknown nulls break the
 * line so they are not read as a miss.
 */
function buildChartData(
  points: RankKeywordHistoryPoint[],
  serpDepth: number,
): ChartRow[] {
  const byTime = new Map<number, ChartRow>();
  for (const p of points) {
    const ts = new Date(p.checkedAt).getTime();
    const row = byTime.get(ts) ?? { checkedAt: ts };
    row[p.device] = p.checked
      ? chartRankValue(p.position, p.outcome, serpDepth)
      : null;
    byTime.set(ts, row);
  }
  return [...byTime.values()].toSorted((a, b) => a.checkedAt - b.checkedAt);
}

interface HistoryRow {
  device: "desktop" | "mobile";
  checkedAt: string;
  position: number | null;
  previousPosition: number | null;
  checked: boolean;
  outcome: RankKeywordHistoryPoint["outcome"];
  previousOutcome: RankKeywordHistoryPoint["outcome"];
}

/**
 * One row per snapshot (newest first) with the previous-check position for the
 * same device, so the Δ column can reuse DeviceRankCell's 4-case logic.
 */
function buildHistoryRows(points: RankKeywordHistoryPoint[]): HistoryRow[] {
  const prevByDevice = new Map<
    "desktop" | "mobile",
    { position: number | null; outcome: RankKeywordHistoryPoint["outcome"] }
  >();
  const rows: HistoryRow[] = [];
  // points are oldest-first; walk forward to capture the prior position.
  for (const p of points) {
    const previous = prevByDevice.get(p.device);
    rows.push({
      device: p.device,
      checked: p.checked,
      checkedAt: p.checkedAt,
      position: p.position,
      previousPosition: previous?.position ?? null,
      outcome: p.outcome,
      previousOutcome: previous?.outcome ?? "unknown",
    });
    prevByDevice.set(p.device, { position: p.position, outcome: p.outcome });
  }
  return rows.toReversed();
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
