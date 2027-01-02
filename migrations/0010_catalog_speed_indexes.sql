-- 0010_catalog_speed_indexes.sql
-- Composite D1 indexes for sub-millisecond public catalog, category/tier filtering, and active release lookups.

CREATE INDEX IF NOT EXISTS idx_catalog_projects_active_sort
  ON catalog_projects (is_active, capacity_weight DESC, price_bdt DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_catalog_projects_tier_active
  ON catalog_projects (is_active, tier_name, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_product_releases_active_lookup
  ON product_releases (is_active, product_id, is_latest DESC, created_at DESC);
