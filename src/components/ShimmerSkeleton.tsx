import {
  DEFAULT_ADMIN_ORDER_ROWS,
  DEFAULT_ADMIN_PACKAGE_ROWS,
  DEFAULT_CATALOG_SKELETON_COUNT,
  DEFAULT_ORDER_SKELETON_COUNT,
  getSkeletonRange,
} from '../lib/skeletonConfig';

interface ShimmerBlockProps {
  className?: string;
  tone?: 'neutral' | 'indigo' | 'emerald';
}

export function ShimmerBlock({ className = '', tone = 'neutral' }: ShimmerBlockProps) {
  const toneClass =
    tone === 'indigo'
      ? 'awd-shimmer-indigo'
      : tone === 'emerald'
        ? 'awd-shimmer-emerald'
        : '';
  return <div aria-hidden="true" className={`awd-shimmer ${toneClass} ${className}`} />;
}

interface CatalogCardSkeletonGridProps {
  count?: number;
  label?: string;
}

export function CatalogCardSkeletonGrid({
  count = DEFAULT_CATALOG_SKELETON_COUNT,
  label = 'Loading ready apps',
}: CatalogCardSkeletonGridProps) {
  const items = getSkeletonRange(count, 1, 8);
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      data-testid="catalog-skeleton-grid"
      className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch"
    >
      <span className="sr-only">{label}</span>
      {items.map((idx) => (
        <div
          key={idx}
          className="awd-shimmer-surface rounded-2xl overflow-hidden flex flex-col justify-between"
        >
          <div>
            {/* 16:9 Cover Media Placeholder matching PackagePreview */}
            <div className="relative aspect-video w-full border-b border-white/[0.07] bg-[#0b0c12]">
              <ShimmerBlock className="h-full w-full" />
              <div className="absolute inset-x-4 bottom-3 flex items-center justify-between gap-2">
                <ShimmerBlock tone="indigo" className="h-4 w-24 rounded-md" />
                <ShimmerBlock className="h-4 w-12 rounded-md" />
              </div>
            </div>

            {/* Card Copy Header */}
            <div className="p-6 pb-0 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <ShimmerBlock tone="indigo" className="h-3.5 w-32 rounded-md" />
                <ShimmerBlock tone="emerald" className="h-3.5 w-16 rounded-md" />
              </div>
              <ShimmerBlock className="h-6 w-3/5 rounded-lg" />
              <div className="space-y-2 pt-0.5">
                <ShimmerBlock className="h-3.5 w-full rounded-md" />
                <ShimmerBlock className="h-3.5 w-4/5 rounded-md" />
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                <ShimmerBlock className="h-6 w-20 rounded-md" />
                <ShimmerBlock className="h-6 w-24 rounded-md" />
              </div>
            </div>
          </div>

          {/* Pricing + Action Footer matching CatalogView cards */}
          <div className="p-6 mt-6 pt-5 border-t border-white/[0.08] flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-2">
              <ShimmerBlock className="h-7 w-28 rounded-lg" />
              <ShimmerBlock className="h-3 w-36 rounded-md" />
            </div>
            <div className="flex items-center gap-2.5">
              <ShimmerBlock className="h-11 w-24 rounded-lg" />
              <ShimmerBlock className="h-11 w-24 rounded-lg" />
              <ShimmerBlock tone="indigo" className="h-11 w-28 rounded-lg" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

interface OrderCardSkeletonListProps {
  count?: number;
  label?: string;
}

export function OrderCardSkeletonList({
  count = DEFAULT_ORDER_SKELETON_COUNT,
  label = 'Loading your orders',
}: OrderCardSkeletonListProps) {
  const items = getSkeletonRange(count, 1, 6);
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      data-testid="orders-skeleton-list"
      className="space-y-5"
    >
      <span className="sr-only">{label}</span>
      {items.map((idx) => (
        <article
          key={idx}
          className="awd-shimmer-surface rounded-2xl p-5 sm:p-6 space-y-5"
        >
          {/* Header Row: Domain + Status Badges + Renewal Status */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <ShimmerBlock className="h-6 w-52 sm:w-64 rounded-lg" />
                <ShimmerBlock tone="emerald" className="h-5 w-20 rounded-md" />
                <ShimmerBlock tone="indigo" className="h-5 w-28 rounded-md" />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ShimmerBlock className="h-3.5 w-32 rounded-md" />
                <ShimmerBlock className="h-3.5 w-24 rounded-md" />
                <ShimmerBlock className="h-3.5 w-20 rounded-md" />
              </div>
            </div>

            <div className="flex sm:flex-col sm:items-end items-center justify-between gap-2 shrink-0">
              <div className="space-y-1.5 sm:text-right">
                <ShimmerBlock className="h-3 w-20 rounded-md sm:ml-auto" />
                <ShimmerBlock tone="emerald" className="h-4 w-28 rounded-md sm:ml-auto" />
              </div>
              <ShimmerBlock className="h-8 w-32 rounded-lg" />
            </div>
          </div>

          {/* 4-Step Lifecycle Progress Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-white/[0.06]">
            {[0, 1, 2, 3].map((stepIdx) => (
              <div key={stepIdx} className="flex items-center gap-2">
                <ShimmerBlock
                  tone={stepIdx <= 1 ? 'indigo' : 'neutral'}
                  className="h-6 w-6 rounded-full shrink-0"
                />
                <ShimmerBlock className="h-3.5 w-20 sm:w-24 rounded-md" />
              </div>
            ))}
          </div>

          {/* Footer Action Row */}
          <div className="pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <ShimmerBlock tone="indigo" className="h-9 w-28 rounded-lg" />
              <ShimmerBlock className="h-9 w-28 rounded-lg" />
              <ShimmerBlock className="h-9 w-24 rounded-lg" />
            </div>
            <ShimmerBlock className="h-8 w-24 rounded-lg" />
          </div>
        </article>
      ))}
    </div>
  );
}

interface OrderPortalSkeletonShellProps {
  label?: string;
}

export function OrderPortalSkeletonShell({
  label = 'Loading your orders workspace',
}: OrderPortalSkeletonShellProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      data-testid="orders-portal-skeleton"
      className="space-y-6"
    >
      <span className="sr-only">{label}</span>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
        <div className="space-y-2.5">
          <ShimmerBlock tone="indigo" className="h-3.5 w-32 rounded-md" />
          <ShimmerBlock className="h-8 sm:h-10 w-56 sm:w-72 rounded-lg" />
          <ShimmerBlock className="h-4 w-72 sm:w-96 rounded-md" />
        </div>
        <ShimmerBlock tone="indigo" className="h-10 w-36 rounded-xl shrink-0" />
      </div>

      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        {[0, 1, 2].map((idx) => (
          <div key={idx} className="awd-shimmer-surface rounded-2xl p-4 sm:p-5 space-y-2">
            <ShimmerBlock className="h-3 w-20 rounded-md" />
            <ShimmerBlock
              tone={idx === 1 ? 'emerald' : 'neutral'}
              className="h-7 w-12 rounded-lg"
            />
          </div>
        ))}
      </div>

      <OrderCardSkeletonList count={2} label={label} />
    </div>
  );
}

interface AdminTableSkeletonRowsProps {
  rows?: number;
}

export function AdminOrderTableSkeletonRows({
  rows = DEFAULT_ADMIN_ORDER_ROWS,
}: AdminTableSkeletonRowsProps) {
  const items = getSkeletonRange(rows, 1, 10);
  return (
    <>
      {items.map((idx) => (
        <tr
          key={idx}
          aria-hidden="true"
          data-testid={idx === 0 ? 'admin-orders-skeleton' : undefined}
          className="border-b border-white/[0.06]"
        >
          <td className="py-3.5 px-3.5 align-middle">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <ShimmerBlock className="h-4 w-44 rounded-md" />
                <ShimmerBlock tone="emerald" className="h-4 w-20 rounded-md" />
              </div>
              <ShimmerBlock className="h-3 w-52 rounded-md" />
            </div>
          </td>
          <td className="py-3.5 px-3.5 align-middle">
            <div className="space-y-1.5">
              <ShimmerBlock tone="indigo" className="h-5 w-20 rounded-md" />
              <ShimmerBlock className="h-3 w-24 rounded-md" />
            </div>
          </td>
          <td className="py-3.5 px-3.5 align-middle">
            <div className="space-y-1.5">
              <ShimmerBlock className="h-4 w-24 rounded-md" />
              <ShimmerBlock className="h-3 w-28 rounded-md" />
            </div>
          </td>
          <td className="py-3.5 px-3.5 align-middle">
            <div className="space-y-1.5">
              <ShimmerBlock className="h-4 w-24 rounded-md" />
              <ShimmerBlock className="h-3 w-20 rounded-md" />
            </div>
          </td>
          <td className="py-3.5 px-3.5 align-middle text-right">
            <div className="inline-flex items-center justify-end gap-1.5">
              <ShimmerBlock tone="indigo" className="h-7 w-16 rounded-lg" />
              <ShimmerBlock className="h-7 w-16 rounded-lg" />
            </div>
          </td>
        </tr>
      ))}
    </>
  );
}

export function AdminPackageTableSkeletonRows({
  rows = DEFAULT_ADMIN_PACKAGE_ROWS,
}: AdminTableSkeletonRowsProps) {
  const items = getSkeletonRange(rows, 1, 8);
  return (
    <>
      {items.map((idx) => (
        <tr
          key={idx}
          aria-hidden="true"
          data-testid={idx === 0 ? 'admin-packages-skeleton' : undefined}
          className="border-b border-white/[0.06]"
        >
          <td className="py-3.5 px-4">
            <div className="flex items-center gap-3">
              <ShimmerBlock className="w-16 aspect-video rounded-lg shrink-0" />
              <div className="space-y-1.5">
                <ShimmerBlock className="h-4 w-36 rounded-md" />
                <ShimmerBlock className="h-3 w-24 rounded-md" />
              </div>
            </div>
          </td>
          <td className="py-3.5 px-4 text-right">
            <ShimmerBlock className="h-4 w-8 rounded-md ml-auto" />
          </td>
          <td className="py-3.5 px-4 text-right">
            <ShimmerBlock className="h-4 w-24 rounded-md ml-auto" />
          </td>
          <td className="py-3.5 px-4">
            <ShimmerBlock tone="indigo" className="h-4 w-40 rounded-md" />
          </td>
          <td className="py-3.5 px-4">
            <ShimmerBlock className="h-4 w-14 rounded-md" />
          </td>
          <td className="py-3.5 px-4">
            <ShimmerBlock tone="emerald" className="h-5 w-16 rounded-md" />
          </td>
          <td className="py-3.5 px-4 text-right">
            <div className="inline-flex items-center justify-end gap-1.5">
              <ShimmerBlock className="h-8 w-20 rounded-lg" />
              <ShimmerBlock tone="indigo" className="h-8 w-16 rounded-lg" />
            </div>
          </td>
        </tr>
      ))}
    </>
  );
}

export function AdminPendingTrxSkeletonList() {
  return (
    <ul
      role="status"
      aria-busy="true"
      aria-label="Loading pending transactions"
      data-testid="admin-pending-trx-skeleton"
      className="divide-y divide-white/[0.06] mt-2"
    >
      {[0, 1, 2].map((idx) => (
        <li
          key={idx}
          className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="min-w-0 space-y-2 flex-1">
            <ShimmerBlock className="h-4 w-48 rounded-md" />
            <ShimmerBlock className="h-3 w-64 rounded-md" />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <ShimmerBlock tone="indigo" className="h-8 w-28 rounded-lg" />
            <ShimmerBlock className="h-8 w-16 rounded-lg" />
          </div>
        </li>
      ))}
    </ul>
  );
}

interface AdminPortalSkeletonShellProps {
  label?: string;
}

export function AdminPortalSkeletonShell({
  label = 'Loading admin control panel',
}: AdminPortalSkeletonShellProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      data-testid="admin-portal-skeleton"
      className="space-y-6"
    >
      <span className="sr-only">{label}</span>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="awd-shimmer-surface rounded-2xl p-4 sm:p-5 space-y-2.5">
            <ShimmerBlock className="h-3 w-24 rounded-md" />
            <ShimmerBlock
              tone={idx === 1 ? 'emerald' : 'neutral'}
              className="h-7 w-20 rounded-lg"
            />
            <ShimmerBlock tone="indigo" className="h-3 w-28 rounded-md" />
          </div>
        ))}
      </div>

      <div className="awd-shimmer-surface rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <ShimmerBlock className="h-4 w-44 rounded-md" />
          <ShimmerBlock tone="indigo" className="h-8 w-32 rounded-lg" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <tbody>
              <AdminOrderTableSkeletonRows rows={4} />
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
