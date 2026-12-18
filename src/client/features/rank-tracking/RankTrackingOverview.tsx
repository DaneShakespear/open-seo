import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TooltipContentProps } from "recharts";
import { getRankConfigTrend } from "@/serverFunctions/rank-tracking";
import {
  formatDateTick,
  TrendRangeToggle,
  useChartWidth,
} from "./RankTrackingTrendChart";
import { distributionBuckets, type DistributionBucket } from "./rankDisplay";

/** Narrowed recharts tooltip payload entry (typed `any` upstream). */
interface PayloadEntry {
  dataKey?: string | number;
  value?: number | string | null;
}

export function RankTrackingOverview({
  device,
  projectId,
  configId,
  serpDepth,
}: {
  device: "desktop" | "mobile";
  projectId: string;
  configId: string;
  serpDepth: number;
}) {
  const buckets = useMemo(() => distributionBuckets(serpDepth), [serpDepth]);
  const [sinceDays, setSinceDays] = useState(730);

  const { data: trend, isLoading: trendLoading } = useQuery({
    queryKey: ["rankConfigTrend", projectId, configId, device, sinceDays],
    queryFn: () =>
      getRankConfigTrend({
        data: { projectId, configId, device, sinceDays },
      }),
  });

  const chartData = useMemo(
    () =>
      (trend ?? []).map((p) => ({
        checkedAt: new Date(p.checkedAt).getTime(),
        top3: p.top3,
        top4to10: p.top4to10,
        top11to20: p.top11to20,
        rankedDeeper: p.rankedDeeper ?? p.beyond20,
        notRanking: p.notRanking,
        unverified: p.unverified,
        total: p.total,
        expected: p.expected,
        unknown: p.unknown,
      })),
    [trend],
  );

  const { containerRef, width } = useChartWidth();
  const gaps = (trend ?? []).filter((p) => p.top3 === null);
  const counts = [...new Set((trend ?? []).map((p) => p.expected))];

  return (
    <div className="px-4 pt-4 pb-4">
      <div className="rounded-lg border border-base-300 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">Position distribution</span>
          <TrendRangeToggle value={sinceDays} onChange={setSinceDays} />
        </div>

        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {buckets.map((b) => (
            <span
              key={b.key}
              className="inline-flex items-center gap-1 text-[11px] text-base-content/60"
            >
              <span
                className="size-2 rounded-sm"
                style={{ backgroundColor: b.color }}
              />
              {b.label}
            </span>
          ))}
        </div>

        <p className="text-xs text-base-content/60">
          Organic positions only. Business panels, Maps and other SERP features
          are excluded. Requested depth is a result limit, not a guarantee of
          that many organic listings.
        </p>
        {gaps.length > 0 && (
          <p role="status" className="text-xs text-warning">
            {gaps.length} checks have missing data. Chart gaps are unknown, not
            ranking losses.
          </p>
        )}
        {counts.length > 1 && (
          <p className="text-xs text-base-content/60">
            Tracked keyword count changed ({Math.min(...counts)}–
            {Math.max(...counts)}). Counts are not a fixed cohort.
          </p>
        )}
        {trendLoading ? (
          <div className="flex items-center justify-center p-8">
            <Loader2 className="size-4 animate-spin text-base-content/50" />
          </div>
        ) : chartData.length <= 1 ? (
          <div className="rounded-lg border border-dashed border-base-300 p-8 text-center text-xs text-base-content/60">
            {chartData.length === 0
              ? "No history yet — run a check to start tracking positions over time."
              : "Only 1 check so far — the trend fills in after the next check."}
          </div>
        ) : (
          <div
            ref={containerRef}
            className="w-full min-w-0"
            style={{ height: 220 }}
          >
            {width > 0 ? (
              <AreaChart
                width={width}
                height={220}
                data={chartData}
                margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="currentColor"
                  opacity={0.1}
                  vertical={false}
                />
                <XAxis
                  dataKey="checkedAt"
                  type="number"
                  scale="time"
                  domain={["dataMin", "dataMax"]}
                  tickFormatter={formatDateTick}
                  tick={{ fontSize: 10, fill: "#888" }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={32}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 10, fill: "#888" }}
                  tickLine={false}
                  axisLine={false}
                  width={28}
                />
                <Tooltip
                  filterNull={false}
                  content={(props: TooltipContentProps<number, string>) => {
                    const { active, payload, label } = props;
                    if (
                      !active ||
                      !payload?.length ||
                      typeof label !== "number"
                    ) {
                      return null;
                    }
                    const point = chartData.find((p) => p.checkedAt === label);
                    if (point?.top3 === null)
                      return (
                        <div className="rounded border bg-base-100 p-2 text-xs">
                          {formatDateTick(label)}: Missing data ({point.total}/
                          {point.expected} observed). No ranking inferred.
                        </div>
                      );
                    const byKey = new Map(
                      payload.map((p: PayloadEntry) => [
                        String(p.dataKey),
                        typeof p.value === "number" ? p.value : 0,
                      ]),
                    );
                    return (
                      <DistributionTooltip
                        label={label}
                        byKey={byKey}
                        buckets={buckets}
                      />
                    );
                  }}
                  cursor={{ stroke: "rgba(150,150,150,0.3)" }}
                />
                {buckets.map((b) => (
                  <Area
                    key={b.key}
                    type="linear"
                    connectNulls={false}
                    dot={{ r: 2 }}
                    dataKey={b.key}
                    name={b.label}
                    stackId="positions"
                    stroke={b.color}
                    fill={b.color}
                    fillOpacity={0.7}
                    isAnimationActive={false}
                  />
                ))}
              </AreaChart>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function DistributionTooltip({
  label,
  byKey,
  buckets,
}: {
  label: number;
  byKey: Map<string, number>;
  buckets: DistributionBucket[];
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
      {buckets.map((b) => (
        <p key={b.key} className="text-xs flex items-center gap-1.5">
          <span
            className="size-2 rounded-sm"
            style={{ backgroundColor: b.color }}
          />
          <span className="text-base-content/60">{b.label}:</span>
          <span className="font-medium tabular-nums">
            {byKey.get(b.key) ?? 0}
          </span>
        </p>
      ))}
    </div>
  );
}
