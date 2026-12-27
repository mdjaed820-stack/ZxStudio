-- Multi-Version Release Tag Selector Migration (Cloudflare D1 / SQLite)
-- Migration: 0002_product_releases.sql
--
-- Safe, idempotent migration: never drops tables or overwrites existing records.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS product_releases (
  id              TEXT PRIMARY KEY,
  product_id      TEXT NOT NULL,
  version_label   TEXT NOT NULL,
  release_tag     TEXT NOT NULL,
  price_bdt       INTEGER NOT NULL DEFAULT 0 CHECK (price_bdt >= 0),
  changelog_short TEXT NOT NULL DEFAULT '',
  is_latest       INTEGER NOT NULL DEFAULT 0 CHECK (is_latest IN (0, 1)),
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (product_id) REFERENCES catalog_projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_product_releases_product
  ON product_releases (product_id, is_latest DESC, created_at DESC);

-- Track which release version/tag was purchased on each deployment order
ALTER TABLE deployments ADD COLUMN product_release_id TEXT;
ALTER TABLE deployments ADD COLUMN release_tag TEXT;
ALTER TABLE deployments ADD COLUMN version_label TEXT;
