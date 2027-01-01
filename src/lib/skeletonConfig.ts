export const DEFAULT_CATALOG_SKELETON_COUNT = 4;
export const DEFAULT_ORDER_SKELETON_COUNT = 3;
export const DEFAULT_ADMIN_ORDER_ROWS = 5;
export const DEFAULT_ADMIN_PACKAGE_ROWS = 4;

export function shouldShowCatalogSkeleton(isLoading: boolean): boolean {
  return Boolean(isLoading);
}

export function shouldShowOrdersSkeleton(isLoading: boolean, existingCount: number): boolean {
  return Boolean(isLoading) && existingCount <= 0;
}

export function shouldShowAdminOrdersSkeleton(isLoading: boolean, existingCount: number): boolean {
  return Boolean(isLoading) && existingCount <= 0;
}

export function shouldShowAdminPackagesSkeleton(isLoading: boolean, existingCount: number): boolean {
  return Boolean(isLoading) && existingCount <= 0;
}

export function getSkeletonRange(count: number, min = 1, max = 12): number[] {
  const safeMin = Math.max(1, Math.floor(min));
  const safeMax = Math.max(safeMin, Math.floor(max));
  const normalized = Number.isFinite(count) ? Math.floor(count) : safeMin;
  const clamped = Math.min(safeMax, Math.max(safeMin, normalized));
  return Array.from({ length: clamped }, (_, index) => index);
}
