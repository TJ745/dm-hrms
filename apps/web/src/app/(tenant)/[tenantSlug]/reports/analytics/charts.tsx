"use client";

import type { AnalyticsMonth } from "@dmhr/reports";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/**
 * The workforce dashboard charts (DESIGN_SYSTEM §2.3): fixed categorical order, at most two
 * series, one y-axis each, a legend for two series, a tooltip, and the time axis left to right
 * in Arabic too. The table view on the page carries the same numbers.
 */
type Series = { key: keyof AnalyticsMonth; label: string; slot: 1 | 2 };
export type ChartSpec = {
  id: string;
  title: string;
  kind: "bar" | "line" | "stacked";
  series: Series[];
  unit?: string;
};

const AXIS = { fontSize: 12, fill: "var(--muted-foreground)" };

export function DashboardCharts({ months, charts }: { months: AnalyticsMonth[]; charts: ChartSpec[] }) {
  const data = months.map((m) => ({ ...m, payrollCost: m.payrollCost === null ? null : Number(m.payrollCost) }));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {charts.map((c) => (
        <figure key={c.id} className="rounded-lg border bg-card p-4" aria-labelledby={`chart-${c.id}`}>
          <figcaption id={`chart-${c.id}`} className="mb-3 font-semibold">
            {c.title}
            {c.unit ? <span className="ms-1 text-muted-foreground">({c.unit})</span> : null}
          </figcaption>
          <div dir="ltr" className="h-56" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              {c.kind === "line" ? (
                <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="month" tick={AXIS} tickLine={false} axisLine={false} />
                  <YAxis tick={AXIS} tickLine={false} axisLine={false} width={44} />
                  <Tooltip />
                  {c.series.map((s) => (
                    <Line
                      key={s.key}
                      dataKey={s.key}
                      name={s.label}
                      stroke={`var(--chart-${s.slot})`}
                      strokeWidth={2}
                      dot={{ r: 4 }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              ) : (
                <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="month" tick={AXIS} tickLine={false} axisLine={false} />
                  <YAxis tick={AXIS} tickLine={false} axisLine={false} width={56} />
                  <Tooltip cursor={{ fill: "var(--muted)" }} />
                  {c.series.length > 1 ? <Legend /> : null}
                  {c.series.map((s, i) => (
                    <Bar
                      key={s.key}
                      dataKey={s.key}
                      name={s.label}
                      fill={`var(--chart-${s.slot})`}
                      stackId={c.kind === "stacked" ? "a" : undefined}
                      radius={c.kind === "stacked" && i < c.series.length - 1 ? 0 : [4, 4, 0, 0]}
                      stroke="var(--card)"
                      strokeWidth={c.kind === "stacked" ? 1 : 0}
                      maxBarSize={28}
                      isAnimationActive={false}
                    />
                  ))}
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </figure>
      ))}
    </div>
  );
}
