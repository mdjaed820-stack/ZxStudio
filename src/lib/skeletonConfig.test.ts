import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ADMIN_ORDER_ROWS,
  DEFAULT_ADMIN_PACKAGE_ROWS,
  DEFAULT_CATALOG_SKELETON_COUNT,
  DEFAULT_ORDER_SKELETON_COUNT,
  getSkeletonRange,
  shouldShowAdminOrdersSkeleton,
  shouldShowAdminPackagesSkeleton,
  shouldShowCatalogSkeleton,
  shouldShowOrdersSkeleton,
} from './skeletonConfig';

describe('skeletonConfig', () => {
  it('exposes positive default counts aligned with grid and table layouts', () => {
    assert.equal(DEFAULT_CATALOG_SKELETON_COUNT, 4);
    assert.equal(DEFAULT_ORDER_SKELETON_COUNT, 3);
    assert.equal(DEFAULT_ADMIN_ORDER_ROWS, 5);
    assert.equal(DEFAULT_ADMIN_PACKAGE_ROWS, 4);
  });

  it('determines catalog skeleton visibility from loading state', () => {
    assert.equal(shouldShowCatalogSkeleton(true), true);
    assert.equal(shouldShowCatalogSkeleton(false), false);
  });

  it('only shows order skeletons while fetching with zero loaded orders', () => {
    assert.equal(shouldShowOrdersSkeleton(true, 0), true);
    assert.equal(shouldShowOrdersSkeleton(true, 2), false);
    assert.equal(shouldShowOrdersSkeleton(false, 0), false);
  });

  it('only shows admin table skeletons while fetching with zero loaded rows', () => {
    assert.equal(shouldShowAdminOrdersSkeleton(true, 0), true);
    assert.equal(shouldShowAdminOrdersSkeleton(true, 4), false);
    assert.equal(shouldShowAdminOrdersSkeleton(false, 0), false);

    assert.equal(shouldShowAdminPackagesSkeleton(true, 0), true);
    assert.equal(shouldShowAdminPackagesSkeleton(true, 1), false);
    assert.equal(shouldShowAdminPackagesSkeleton(false, 0), false);
  });

  it('clamps getSkeletonRange deterministically between min and max bounds', () => {
    assert.deepEqual(getSkeletonRange(4), [0, 1, 2, 3]);
    assert.deepEqual(getSkeletonRange(0, 1, 8), [0]);
    assert.deepEqual(getSkeletonRange(99, 1, 6), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(getSkeletonRange(Number.NaN, 2, 5), [0, 1]);
  });
});
