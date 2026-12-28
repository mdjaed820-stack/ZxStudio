-- Migration: 0003_release_feed_url.sql
-- Adds optional external release notes JSON feed URL to catalog_projects
-- (e.g. https://topup.buzz/api/releases) for the live Release Notes Feed Reader.

ALTER TABLE catalog_projects ADD COLUMN release_feed_url TEXT;
