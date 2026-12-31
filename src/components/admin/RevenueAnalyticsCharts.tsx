import { BarChart3, ShoppingBag, TrendingUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  computeRevenueAnalytics,
  type CatalogProject,
  type DeploymentRecord,
} from '../../../lib/types';
import { formatBdt } from '../StatusText';

interface RevenueAnalyticsChartsProps {
  projects: CatalogProject[];
  deployments: DeploymentRecord[];
  onNavigate?: (module: 'orders' | 'packages') => void;
}

const BAR_COLORS = ['#6366f1', '#8b5cf6', '#10b981', '#0ea5e9', '#f59e0b', '#ec4899'];

function DailyTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    dataKey?: string;
    payload?: {
      orders: number;
      verifiedRevenueBdt: number;
      grossRevenueBdt: number;
    };
  }>;
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div className="rounded-xl bg-[#070910]/95 border border-white/[0.12] px-3.5 py-2.5 shadow-xl text-xs space-y-1">
      <div className="font-semibold text-white">{label}</div>
      <div className="flex items-center justify-between gap-4 text-slate-300 tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-indigo-400" aria-hidden="true" />
          Orders
        </span>
        <span className="font-mono font-semibold text-white">{row.orders}</span>
      </div>
      <div className="flex items-center justify-between gap-4 text-slate-300 tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
          Verified Revenue
        </span>
        <span className="font-mono font-semibold text-emerald-300">
          {formatBdt(row.verifiedRevenueBdt)}
        </span>
      </div>
      {row.grossRevenueBdt > row.verifiedRevenueBdt && (
        <div className="flex items-center justify-between gap-4 text-slate-400 tabular-nums pt-0.5 border-t border-white/[0.06]">
          <span>Gross Order Value</span>
          <span className="font-mono">{formatBdt(row.grossRevenueBdt)}</span>
        </div>
      )}
    </div>
  );
}

function TopProjectsTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{
    payload?: {
      name: string;
      orders: number;
      verifiedRevenueBdt: number;
      grossRevenueBdt: number;
    };
  }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div className="rounded-xl bg-[#070910]/95 border border-white/[0.12] px-3.5 py-2.5 shadow-xl text-xs space-y-1 max-w-[240px]">
      <div className="font-semibold text-white truncate">{row.name}</div>
      <div className="flex items-center justify-between gap-4 text-slate-300 tabular-nums">
        <span>Total Orders</span>
        <span className="font-mono font-semibold text-indigo-300">{row.orders}</span>
      </div>
      <div className="flex items-center justify-between gap-4 text-slate-300 tabular-nums">
        <span>Verified Revenue</span>
        <span className="font-mono font-semibold text-emerald-300">
          {formatBdt(row.verifiedRevenueBdt)}
        </span>
      </div>
      {row.grossRevenueBdt > row.verifiedRevenueBdt && (
        <div className="flex items-center justify-between gap-4 text-slate-400 tabular-nums">
          <span>Gross Orders</span>
          <span className="font-mono">{formatBdt(row.grossRevenueBdt)}</span>
        </div>
      )}
    </div>
  );
}

export function RevenueAnalyticsCharts({
  projects,
  deployments,
  onNavigate,
}: RevenueAnalyticsChartsProps) {
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30>(14);

  const analytics = useMemo(
    () => computeRevenueAnalytics(projects, deployments, rangeDays),
    [projects, deployments, rangeDays]
  );

  const hasDeployments = deployments.some((d) => d.status !== 'cancelled_ns_expired');

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
      {/* Left: Daily Order Volume & Revenue Trend */}
      <section
        aria-label="Daily order volume and revenue analytics"
        className="xl:col-span-7 awd-surface rounded-2xl p-5 flex flex-col justify-between gap-4 min-w-0"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-white/[0.08]">
          <div>
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-white">Daily Order Volume &amp; Revenue</h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              {analytics.periodOrders} order{analytics.periodOrders === 1 ? '' : 's'} ·{' '}
              <span className="text-emerald-300 font-medium">
                {formatBdt(analytics.periodVerifiedRevenueBdt)}
              </span>{' '}
              verified in last {rangeDays} days
              {analytics.periodOrders > 0 && ` · Avg ${formatBdt(analytics.avgOrderValueBdt)}`}
            </p>
          </div>

          <div
            role="group"
            aria-label="Analytics date range"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#070910] border border-white/[0.08] self-start sm:self-auto shrink-0"
          >
            {([7, 14, 30] as const).map((days) => {
              const active = rangeDays === days;
              return (
                <button
                  key={days}
                  type="button"
                  onClick={() => setRangeDays(days)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-medium transition-colors tabular-nums ${
                    active
                      ? 'awd-btn-primary text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {days}D
                </button>
              );
            })}
          </div>
        </div>

        {!hasDeployments ? (
          <div className="h-64 flex flex-col items-center justify-center text-center px-4">
            <ShoppingBag className="h-8 w-8 text-slate-600 mb-2" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-300">No order volume yet</p>
            <p className="text-xs text-slate-400 mt-1 max-w-sm">
              Daily order counts and verified BDT revenue curves will appear here automatically as orders arrive.
            </p>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('packages')}
                className="mt-3 h-8 px-3 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-indigo-300"
              >
                Manage Packages →
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={analytics.dailySeries}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="awdVerifiedRevFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                    minTickGap={16}
                  />
                  <YAxis
                    yAxisId="orders"
                    allowDecimals={false}
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={36}
                  />
                  <YAxis
                    yAxisId="rev"
                    orientation="right"
                    tick={{ fill: '#6ee7b7', fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={54}
                    tickFormatter={(val: number) =>
                      val >= 1000 ? `${Math.round(val / 100) / 10}k` : `${val}`
                    }
                  />
                  <Tooltip
                    content={<DailyTooltip />}
                    cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                  />
                  <Bar
                    yAxisId="orders"
                    dataKey="orders"
                    name="Orders"
                    fill="#6366f1"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={24}
                  />
                  <Area
                    yAxisId="rev"
                    type="monotone"
                    dataKey="verifiedRevenueBdt"
                    name="Verified Revenue"
                    stroke="#10b981"
                    strokeWidth={2}
                    fill="url(#awdVerifiedRevFill)"
                    activeDot={{ r: 4, fill: '#10b981', stroke: '#0b0c12', strokeWidth: 2 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11px] text-slate-400">
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500" aria-hidden="true" />
                  Daily Orders (left axis)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden="true" />
                  Verified Revenue BDT (right axis)
                </span>
              </div>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('orders')}
                  className="text-indigo-300 hover:text-indigo-200 font-medium"
                >
                  Inspect orders →
                </button>
              )}
            </div>
          </>
        )}
      </section>

      {/* Right: Top-Selling Projects Chart */}
      <section
        aria-label="Top-selling projects analytics"
        className="xl:col-span-5 awd-surface rounded-2xl p-5 flex flex-col justify-between gap-4 min-w-0"
      >
        <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-white/[0.08]">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-white">Top-Selling Projects</h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              Ranked by verified BDT sales &amp; order count
            </p>
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('packages')}
              className="text-xs font-medium text-indigo-300 hover:text-indigo-200 whitespace-nowrap"
            >
              All apps →
            </button>
          )}
        </div>

        {analytics.topProjects.length === 0 ? (
          <div className="h-64 flex flex-col items-center justify-center text-center px-4">
            <BarChart3 className="h-8 w-8 text-slate-600 mb-2" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-300">No project sales recorded</p>
            <p className="text-xs text-slate-400 mt-1 max-w-xs">
              Once customers place orders, your top-performing apps and revenue shares will rank here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="h-48 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics.topProjects}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
                >
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                    tickFormatter={(val: number) =>
                      val >= 1000 ? `${Math.round(val / 100) / 10}k` : `${val}`
                    }
                  />
                  <YAxis
                    type="category"
                    dataKey="shortName"
                    width={108}
                    tick={{ fill: '#cbd5e1', fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    content={<TopProjectsTooltip />}
                    cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                  />
                  <Bar dataKey="verifiedRevenueBdt" radius={[0, 5, 5, 0]} maxBarSize={20}>
                    {analytics.topProjects.map((entry, idx) => (
                      <Cell key={entry.projectId} fill={BAR_COLORS[idx % BAR_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <ul className="divide-y divide-white/[0.06] text-xs pt-1 border-t border-white/[0.06]">
              {analytics.topProjects.slice(0, 3).map((item, idx) => (
                <li
                  key={item.projectId}
                  className="py-2 flex items-center justify-between gap-2 tabular-nums"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: BAR_COLORS[idx % BAR_COLORS.length] }}
                      aria-hidden="true"
                    />
                    <span className="text-slate-200 font-medium truncate">{item.name}</span>
                  </span>
                  <span className="font-mono text-slate-300 shrink-0">
                    {item.orders} ord ·{' '}
                    <span className="text-emerald-300">{formatBdt(item.verifiedRevenueBdt)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
