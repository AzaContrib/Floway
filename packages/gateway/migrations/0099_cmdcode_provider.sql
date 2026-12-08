-- Add the `cmdcode` provider kind to the upstream CHECK constraint.
--
-- SQLite CHECK constraints are immutable, so the table is rebuilt following the
-- same pattern as 0038_claude_code_provider.sql and 0074_upstream_hue.sql. All
-- columns added after 0074 are carried through: config_version (0085),
-- usage_refresh_interval_minutes (0089), and model_filter_mode /
-- enabled_public_model_ids (0098).

CREATE TABLE upstreams_new (
  id                             TEXT PRIMARY KEY,
  provider                       TEXT NOT NULL CHECK (provider IN ('copilot', 'custom', 'azure', 'codex', 'claude-code', 'ollama', 'cmdcode')),
  name                           TEXT NOT NULL,
  enabled                        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  sort_order                     INTEGER NOT NULL DEFAULT 0,
  created_at                     TEXT NOT NULL,
  updated_at                     TEXT NOT NULL,
  config_json                    TEXT NOT NULL,
  state_json                     TEXT NULL,
  flag_overrides                 TEXT NOT NULL DEFAULT '[]',
  disabled_public_model_ids      TEXT NOT NULL DEFAULT '[]',
  proxy_fallback_list_json       TEXT NOT NULL DEFAULT '[]',
  model_prefix_json              TEXT NULL,
  models_cache_json              TEXT NULL,
  hue                            INTEGER NOT NULL CHECK (hue >= 0 AND hue < 360),
  config_version                 INTEGER NOT NULL DEFAULT 1
    CHECK (typeof(config_version) = 'integer' AND config_version >= 1),
  usage_refresh_interval_minutes INTEGER NOT NULL DEFAULT 0 CHECK (usage_refresh_interval_minutes >= 0),
  model_filter_mode              TEXT NOT NULL DEFAULT 'blacklist',
  enabled_public_model_ids       TEXT NOT NULL DEFAULT '[]'
);

INSERT INTO upstreams_new (
  id,
  provider,
  name,
  enabled,
  sort_order,
  created_at,
  updated_at,
  config_json,
  state_json,
  flag_overrides,
  disabled_public_model_ids,
  proxy_fallback_list_json,
  model_prefix_json,
  models_cache_json,
  hue,
  config_version,
  usage_refresh_interval_minutes,
  model_filter_mode,
  enabled_public_model_ids
)
SELECT
  id,
  provider,
  name,
  enabled,
  sort_order,
  created_at,
  updated_at,
  config_json,
  state_json,
  flag_overrides,
  disabled_public_model_ids,
  proxy_fallback_list_json,
  model_prefix_json,
  models_cache_json,
  hue,
  config_version,
  usage_refresh_interval_minutes,
  model_filter_mode,
  enabled_public_model_ids
FROM upstreams;

DROP TABLE upstreams;
ALTER TABLE upstreams_new RENAME TO upstreams;
CREATE INDEX idx_upstreams_sort ON upstreams (sort_order, created_at);
CREATE INDEX idx_upstreams_provider_enabled_sort
  ON upstreams (provider, enabled, sort_order, created_at);
