import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { Activity, ArrowLeft, Clock3, RotateCw, Video } from "lucide-react";
import { apiRequest } from "../lib/api";
import { Button } from "./ui/button";

type MetricsRange = "24h" | "7d" | "30d";
type JobTypeMetrics = {
  type: "ingest" | "render";
  counts: Record<"waiting" | "active" | "completed" | "failed", number>;
  queueLatencyMs: { p50: number | null; p95: number | null; samples: number };
  processingTimeMs: { p50: number | null; p95: number | null; samples: number };
};
type MetricsData = {
  range: MetricsRange;
  since: string;
  generatedAt: string;
  jobTypes: JobTypeMetrics[];
};

function formatDuration(value: number | null): string {
  if (value === null) return "—";
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

export function MetricsPage({ onBack }: { onBack: () => void }) {
  const [range, setRange] = useState<MetricsRange>("7d");
  const [metrics, setMetrics] = useState<MetricsData>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void apiRequest<MetricsData>(`/api/metrics?range=${range}`, {
      signal: controller.signal
    })
      .then(setMetrics)
      .catch((requestError: unknown) => {
        if (controller.signal.aborted) return;
        setError(requestError instanceof Error ? requestError.message : "Could not load metrics.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [range, refreshKey]);

  const chartData = useMemo(() => (metrics?.jobTypes ?? []).map((jobType) => ({
    type: jobType.type === "ingest" ? "Media ingest" : "Video render",
    p50: jobType.queueLatencyMs.p50 ?? 0,
    p95: jobType.queueLatencyMs.p95 ?? 0,
    waiting: jobType.counts.waiting,
    active: jobType.counts.active,
    completed: jobType.counts.completed,
    failed: jobType.counts.failed
  })), [metrics]);
  const renderMetrics = metrics?.jobTypes.find((jobType) => jobType.type === "render");
  const totalJobs = metrics?.jobTypes.reduce(
    (total, jobType) => total + Object.values(jobType.counts).reduce((sum, count) => sum + count, 0),
    0
  ) ?? 0;

  return (
    <main className="metrics-page">
      <header className="metrics-header">
        <div>
          <Button variant="outline" className="metrics-back" onClick={onBack}>
            <ArrowLeft size={15} /> Workspace
          </Button>
          <div className="section-kicker">SYSTEM OVERVIEW</div>
          <h1>Job metrics</h1>
          <p>Queue health and render performance from BullMQ events.</p>
        </div>
        <label className="metrics-range">
          <span>Time range</span>
          <select value={range} onChange={(event) => setRange(event.target.value as MetricsRange)}>
            <option value="24h">Last 24 hours</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>
        </label>
      </header>

      {error ? (
        <div className="metrics-empty" role="alert">
          <Activity size={26} />
          <strong>Metrics are unavailable</strong>
          <span>{error}</span>
          <Button variant="outline" onClick={() => setRefreshKey((current) => current + 1)}>
            <RotateCw size={14} /> Retry
          </Button>
        </div>
      ) : loading && !metrics ? (
        <div className="metrics-summary-grid" aria-label="Loading metrics">
          {Array.from({ length: 4 }, (_, index) => (
            <div className="metric-card metric-skeleton" key={index}>
              <span className="skeleton skeleton-title" />
              <span className="skeleton skeleton-meta" />
            </div>
          ))}
        </div>
      ) : metrics ? (
        <>
          <section className="metrics-summary-grid" aria-label="Job performance summary">
            <article className="metric-card">
              <span><Activity size={15} /> Jobs in range</span>
              <strong>{totalJobs.toLocaleString()}</strong>
              <small>Across ingest and render queues</small>
            </article>
            <article className="metric-card">
              <span><Clock3 size={15} /> Render queue p95</span>
              <strong>{formatDuration(renderMetrics?.queueLatencyMs.p95 ?? null)}</strong>
              <small>Time waiting before a render starts</small>
            </article>
            <article className="metric-card">
              <span><Video size={15} /> Render time p50</span>
              <strong>{formatDuration(renderMetrics?.processingTimeMs.p50 ?? null)}</strong>
              <small>{renderMetrics?.processingTimeMs.samples ?? 0} completed render samples</small>
            </article>
            <article className="metric-card">
              <span><Video size={15} /> Render time p95</span>
              <strong>{formatDuration(renderMetrics?.processingTimeMs.p95 ?? null)}</strong>
              <small>End-to-end worker processing duration</small>
            </article>
          </section>

          {totalJobs === 0 ? (
            <div className="metrics-empty">
              <Activity size={26} />
              <strong>No job activity yet</strong>
              <span>Queue latency and duration charts will appear after jobs run.</span>
            </div>
          ) : (
            <section className="metrics-chart-grid">
              <article className="metrics-chart-card">
                <div className="metrics-chart-heading">
                  <div><strong>Queue latency</strong><span>p50 and p95 · milliseconds</span></div>
                </div>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={chartData} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
                    <CartesianGrid stroke="#29283a" vertical={false} />
                    <XAxis dataKey="type" tick={{ fill: "#a6a4b8", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#77768b", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ background: "#191825", border: "1px solid #343147", borderRadius: 12 }}
                      labelStyle={{ color: "#f5f3ff" }}
                    />
                    <Legend />
                    <Bar dataKey="p50" name="p50" fill="#9b7bff" radius={[5, 5, 0, 0]} />
                    <Bar dataKey="p95" name="p95" fill="#4a9cff" radius={[5, 5, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </article>
              <article className="metrics-chart-card">
                <div className="metrics-chart-heading">
                  <div><strong>Job counts</strong><span>Lifecycle state by queue</span></div>
                </div>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={chartData} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
                    <CartesianGrid stroke="#29283a" vertical={false} />
                    <XAxis dataKey="type" tick={{ fill: "#a6a4b8", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#77768b", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ background: "#191825", border: "1px solid #343147", borderRadius: 12 }}
                      labelStyle={{ color: "#f5f3ff" }}
                    />
                    <Legend />
                    <Bar dataKey="completed" stackId="jobs" fill="#48c89b" />
                    <Bar dataKey="active" stackId="jobs" fill="#9b7bff" />
                    <Bar dataKey="waiting" stackId="jobs" fill="#4a9cff" />
                    <Bar dataKey="failed" stackId="jobs" fill="#ff718b" radius={[5, 5, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </article>
            </section>
          )}
          <p className="metrics-footnote">
            Updated {new Date(metrics.generatedAt).toLocaleTimeString()} · Range starts {new Date(metrics.since).toLocaleString()}
          </p>
        </>
      ) : null}
    </main>
  );
}
