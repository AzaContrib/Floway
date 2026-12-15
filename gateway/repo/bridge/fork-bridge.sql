-- Bridge for databases created by the pre-rebase fork corpus.
--
-- Fork deployments applied fork-only migrations (0098_upstream_model_filter_mode,
-- 0099_cmdcode_provider, 0100_repair_stringified_upstream_models,
-- 0101_opencode_provider) whose dry-land schema (provider kinds cmdcode/opencode,
-- models_cache_json, model_prefix_json, config_version, flag_overrides) diverges
-- from the upstream corpus at the same numbers, so pending upstream migrations
-- cannot apply on top. This script transforms a fork-tip database directly to the
-- post-0114 schema, then a final pass applies the fork whitelist columns' data
-- (already present) and records every migration through 0115 as applied.
--
-- Composition: an adapted 0102 rebuild (codex->chatgpt rename, no enumerated kind
-- CHECK so fork kinds survive, vertex manual-model extraction, orphan proxy
-- backoff pruning per 0101, fork model_filter_mode/enabled_public_model_ids
-- carried through), followed by verbatim upstream transforms 0103, adapted 0100,
-- 0104, 0106, 0107, 0108, 0109, 0110, 0111, 0112. Skipped as no-ops under the
-- adapted rebuild: 0098 (rename folded in), 0099 (kind CHECK only), 0105 (kind
-- CHECK replaced by the length check above), 0113/0114 (create+drop pair).
--
-- GENERATED FILE: assembled from gateway/repo/migrations/0100-0112 at bridge
-- authoring time. Those migration files are immutable once shipped, so this
-- composition does not drift; regenerate only if a listed source file changes.
-- Run inside a transaction by platforms/node applyMigrations when legacy fork
-- markers are detected; on Cloudflare D1 apply this file directly, then apply
-- any still-pending corpus migrations.

CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY);

-- Adapted from 0102_upstream_models_table.sql (see header).
-- Split upstream model catalogs and operator-authored manual models out of
-- `upstreams` into dedicated tables, and normalize `model_prefix_json` and
-- catalog refresh metadata into scalar columns on `upstreams`.
--
-- D1 rejects `ALTER TABLE ... DROP COLUMN` on older tables, and
-- `proxy_upstream_backoffs` references `upstreams(id) ON DELETE CASCADE` under
-- `PRAGMA foreign_keys = ON`. Snapshot both `proxy_upstream_backoffs` and the
-- source columns we need before rebuilding `upstreams`, then recreate and
-- repopulate the dependent tables inside the same migration transaction.

CREATE TABLE _migration_0102_proxy_upstream_backoffs AS
SELECT proxy_id, upstream_id, fail_count, expires_at, last_error, last_error_at
FROM proxy_upstream_backoffs;

CREATE TABLE _migration_0102_upstream_sources AS
SELECT id, provider, config_json, disabled_public_model_ids, models_cache_json
FROM upstreams;

DROP TABLE proxy_upstream_backoffs;

CREATE TABLE upstreams_new (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (length(provider) > 0),
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  config_json TEXT NOT NULL,
  state_json TEXT NULL,
  flag_overrides TEXT NOT NULL DEFAULT '{}',
  disabled_public_model_ids TEXT NOT NULL DEFAULT '[]',
  proxy_fallback_list_json TEXT NOT NULL DEFAULT '[]',
  model_prefix TEXT NULL,
  model_prefix_addressable TEXT NULL CHECK (model_prefix_addressable IN ('unprefixed', 'prefixed', 'both')),
  model_prefix_listed TEXT NULL CHECK (model_prefix_listed IN ('none', 'unprefixed', 'prefixed', 'both')),
  models_cache_revision INTEGER NULL,
  models_cache_fetched_at INTEGER NULL CHECK (models_cache_fetched_at IS NULL OR models_cache_fetched_at > 0),
  models_cache_error_message TEXT NULL,
  models_cache_error_at INTEGER NULL,
  models_cache_failure_count INTEGER NOT NULL DEFAULT 0 CHECK (typeof(models_cache_failure_count) = 'integer' AND models_cache_failure_count >= 0),
  hue INTEGER NOT NULL CHECK (hue >= 0 AND hue < 360),
  version INTEGER NOT NULL DEFAULT 1 CHECK (typeof(version) = 'integer' AND version >= 1),
  usage_refresh_interval_minutes INTEGER NOT NULL DEFAULT 0 CHECK (usage_refresh_interval_minutes >= 0),
  model_filter_mode TEXT NOT NULL DEFAULT 'blacklist',
  enabled_public_model_ids TEXT NOT NULL DEFAULT '[]',
  CHECK (
    (model_prefix IS NULL AND model_prefix_addressable IS NULL AND model_prefix_listed IS NULL)
    OR (
      model_prefix IS NOT NULL
      AND model_prefix_addressable IS NOT NULL
      AND model_prefix_listed IS NOT NULL
      AND (
        model_prefix_listed = 'none'
        OR model_prefix_addressable = 'both'
        OR model_prefix_listed = model_prefix_addressable
      )
    )
  ),
  CHECK (
    (models_cache_error_message IS NULL AND models_cache_error_at IS NULL AND models_cache_failure_count = 0)
    OR (models_cache_error_message IS NOT NULL AND models_cache_error_at IS NOT NULL AND models_cache_failure_count > 0)
  )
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
  model_prefix,
  model_prefix_addressable,
  model_prefix_listed,
  models_cache_revision,
  models_cache_fetched_at,
  models_cache_error_message,
  models_cache_error_at,
  models_cache_failure_count,
  hue,
  version,
  usage_refresh_interval_minutes,
  model_filter_mode,
  enabled_public_model_ids
)
SELECT
  id,
  CASE provider WHEN 'codex' THEN 'chatgpt' ELSE provider END,
  name,
  enabled,
  sort_order,
  created_at,
  updated_at,
  CASE
    WHEN provider IN ('custom', 'azure', 'ollama', 'vertex') AND json_valid(config_json)
      THEN json_remove(config_json, '$.models')
    ELSE config_json
  END,
  state_json,
  flag_overrides,
  disabled_public_model_ids,
  proxy_fallback_list_json,
  CASE
    WHEN model_prefix_json IS NOT NULL THEN json_extract(model_prefix_json, '$.prefix')
    ELSE NULL
  END,
  CASE
    WHEN model_prefix_json IS NULL THEN NULL
    WHEN EXISTS (SELECT 1 FROM json_each(model_prefix_json, '$.addressable') WHERE value = 'unprefixed')
      AND EXISTS (SELECT 1 FROM json_each(model_prefix_json, '$.addressable') WHERE value = 'prefixed')
      THEN 'both'
    WHEN EXISTS (SELECT 1 FROM json_each(model_prefix_json, '$.addressable') WHERE value = 'prefixed')
      THEN 'prefixed'
    ELSE 'unprefixed'
  END,
  CASE
    WHEN model_prefix_json IS NULL THEN NULL
    WHEN EXISTS (SELECT 1 FROM json_each(model_prefix_json, '$.listed') WHERE value = 'unprefixed')
      AND EXISTS (SELECT 1 FROM json_each(model_prefix_json, '$.listed') WHERE value = 'prefixed')
      THEN 'both'
    WHEN EXISTS (SELECT 1 FROM json_each(model_prefix_json, '$.listed') WHERE value = 'prefixed')
      THEN 'prefixed'
    WHEN EXISTS (SELECT 1 FROM json_each(model_prefix_json, '$.listed') WHERE value = 'unprefixed')
      THEN 'unprefixed'
    ELSE 'none'
  END,
  CASE
    WHEN models_cache_json IS NOT NULL
      AND json_valid(models_cache_json)
      AND json_type(models_cache_json, '$.revision') = 'integer'
      THEN CAST(json_extract(models_cache_json, '$.revision') AS INTEGER)
    ELSE NULL
  END,
  CASE
    WHEN models_cache_json IS NOT NULL
      AND json_valid(models_cache_json)
      AND json_type(models_cache_json, '$.fetchedAt') IN ('integer', 'real')
      AND json_extract(models_cache_json, '$.fetchedAt') >= 1
      THEN CAST(json_extract(models_cache_json, '$.fetchedAt') AS INTEGER)
    ELSE NULL
  END,
  CASE
    WHEN models_cache_json IS NOT NULL
      AND json_valid(models_cache_json)
      AND json_type(models_cache_json, '$.lastError') = 'object'
      AND json_type(models_cache_json, '$.lastError.message') = 'text'
      AND json_type(models_cache_json, '$.lastError.at') IN ('integer', 'real')
      THEN json_extract(models_cache_json, '$.lastError.message')
    ELSE NULL
  END,
  CASE
    WHEN models_cache_json IS NOT NULL
      AND json_valid(models_cache_json)
      AND json_type(models_cache_json, '$.lastError') = 'object'
      AND json_type(models_cache_json, '$.lastError.message') = 'text'
      AND json_type(models_cache_json, '$.lastError.at') IN ('integer', 'real')
      THEN CAST(json_extract(models_cache_json, '$.lastError.at') AS INTEGER)
    ELSE NULL
  END,
  CASE
    WHEN models_cache_json IS NOT NULL
      AND json_valid(models_cache_json)
      AND json_type(models_cache_json, '$.lastError') = 'object'
      AND json_type(models_cache_json, '$.lastError.message') = 'text'
      AND json_type(models_cache_json, '$.lastError.at') IN ('integer', 'real')
      THEN max(1, CAST(coalesce(json_extract(models_cache_json, '$.lastError.failureCount'), 1) AS INTEGER))
    ELSE 0
  END,
  hue,
  config_version,
  usage_refresh_interval_minutes,
  model_filter_mode,
  enabled_public_model_ids
FROM upstreams;

DROP TABLE upstreams;
ALTER TABLE upstreams_new RENAME TO upstreams;

CREATE INDEX idx_upstreams_sort ON upstreams (sort_order, created_at);
CREATE INDEX idx_upstreams_provider_enabled_sort ON upstreams (provider, enabled, sort_order, created_at);
CREATE INDEX idx_upstreams_model_prefix ON upstreams (model_prefix) WHERE model_prefix IS NOT NULL;

CREATE TABLE proxy_upstream_backoffs (
  proxy_id      TEXT NOT NULL REFERENCES proxies(id) ON DELETE CASCADE,
  upstream_id   TEXT NOT NULL REFERENCES upstreams(id) ON DELETE CASCADE,
  fail_count    INTEGER NOT NULL DEFAULT 0,
  expires_at    INTEGER NOT NULL,
  last_error    TEXT,
  last_error_at INTEGER,
  PRIMARY KEY (proxy_id, upstream_id)
);

INSERT INTO proxy_upstream_backoffs (proxy_id, upstream_id, fail_count, expires_at, last_error, last_error_at)
SELECT proxy_id, upstream_id, fail_count, expires_at, last_error, last_error_at
FROM _migration_0102_proxy_upstream_backoffs b
WHERE EXISTS (SELECT 1 FROM proxies p WHERE p.id = b.proxy_id)
  AND EXISTS (SELECT 1 FROM upstreams u WHERE u.id = b.upstream_id);

CREATE INDEX idx_proxy_upstream_backoffs_upstream ON proxy_upstream_backoffs (upstream_id);

DROP TABLE _migration_0102_proxy_upstream_backoffs;

CREATE TABLE upstream_models (
  upstream_id       TEXT NOT NULL REFERENCES upstreams(id) ON DELETE CASCADE,
  model_id          TEXT NOT NULL,
  upstream_model_id TEXT NOT NULL,
  kind              TEXT NOT NULL,
  source            TEXT NOT NULL CHECK (source IN ('manual', 'auto')),
  disabled          INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  model_json        TEXT NOT NULL,
  PRIMARY KEY (upstream_id, model_id, kind)
);

CREATE INDEX idx_upstream_models_model_id ON upstream_models (model_id, disabled, kind);
CREATE INDEX idx_upstream_models_upstream_active ON upstream_models (upstream_id, disabled, model_id);

CREATE TABLE upstream_manual_models (
  upstream_id       TEXT NOT NULL REFERENCES upstreams(id) ON DELETE CASCADE,
  position          INTEGER NOT NULL CHECK (typeof(position) = 'integer' AND position >= 0),
  upstream_model_id TEXT NOT NULL,
  public_model_id   TEXT NOT NULL,
  kind              TEXT NOT NULL,
  config_json       TEXT NOT NULL,
  PRIMARY KEY (upstream_id, position)
);

-- Expand persisted routable models from the legacy models_cache_json snapshot
-- so existing deployments come up warm without a cold-start refresh burst.
INSERT OR IGNORE INTO upstream_models (
  upstream_id,
  model_id,
  upstream_model_id,
  kind,
  source,
  disabled,
  model_json
)
SELECT
  s.id,
  json_extract(m.value, '$.id'),
  json_extract(m.value, '$.upstreamModelId'),
  json_extract(m.value, '$.kind'),
  CASE
    WHEN s.provider = 'azure' THEN 'manual'
    WHEN s.provider IN ('custom', 'ollama', 'vertex')
      AND json_valid(s.config_json)
      AND json_type(s.config_json, '$.models') = 'array'
      AND EXISTS (
        SELECT 1
        FROM json_each(s.config_json, '$.models') cm
        WHERE json_extract(cm.value, '$.upstreamModelId') = json_extract(m.value, '$.upstreamModelId')
      )
      THEN 'manual'
    ELSE 'auto'
  END,
  CASE
    WHEN json_valid(s.disabled_public_model_ids)
      AND json_type(s.disabled_public_model_ids) = 'array'
      AND EXISTS (
        SELECT 1
        FROM json_each(s.disabled_public_model_ids) d
        WHERE d.value = json_extract(m.value, '$.id')
      )
      THEN 1
    ELSE 0
  END,
  m.value
FROM _migration_0102_upstream_sources s,
  json_each(s.models_cache_json, '$.models') m
WHERE s.models_cache_json IS NOT NULL
  AND json_valid(s.models_cache_json)
  AND json_type(s.models_cache_json, '$.fetchedAt') IN ('integer', 'real')
  AND json_extract(s.models_cache_json, '$.fetchedAt') >= 1
  AND json_type(s.models_cache_json, '$.models') = 'array'
  AND json_type(m.value, '$.id') = 'text'
  AND json_extract(m.value, '$.id') != ''
  AND json_type(m.value, '$.upstreamModelId') = 'text'
  AND json_type(m.value, '$.kind') = 'text'
ORDER BY s.id, CAST(m.key AS INTEGER);

INSERT INTO upstream_manual_models (
  upstream_id,
  position,
  upstream_model_id,
  public_model_id,
  kind,
  config_json
)
SELECT
  s.id,
  CAST(m.key AS INTEGER),
  json_extract(m.value, '$.upstreamModelId'),
  CASE
    WHEN json_type(m.value, '$.publicModelId') = 'text'
      AND trim(json_extract(m.value, '$.publicModelId')) != ''
      THEN trim(json_extract(m.value, '$.publicModelId'))
    ELSE json_extract(m.value, '$.upstreamModelId')
  END,
  coalesce(json_extract(m.value, '$.kind'), 'chat'),
  m.value
FROM _migration_0102_upstream_sources s,
  json_each(s.config_json, '$.models') m
WHERE s.provider IN ('custom', 'azure', 'ollama', 'vertex')
  AND json_valid(s.config_json)
  AND json_type(s.config_json, '$.models') = 'array'
  AND json_type(m.value, '$.upstreamModelId') = 'text';

DROP TABLE _migration_0102_upstream_sources;

-- ===== 0103_rename_upstream_kind_and_search_backend.sql (verbatim unless noted) =====
-- Rename AI upstream column `upstreams.provider` -> `upstreams.kind` (and its
-- index), migrate cached `upstream_models.model_json` key `$.providerData` ->
-- `$.upstreamData`, and rename web search columns `search_config.provider` and
-- `search_usage.provider` -> `backend`.

DROP INDEX idx_upstreams_provider_enabled_sort;
ALTER TABLE upstreams RENAME COLUMN provider TO kind;
CREATE INDEX idx_upstreams_kind_enabled_sort ON upstreams (kind, enabled, sort_order, created_at);

UPDATE upstream_models
SET model_json = json_set(
  json_remove(model_json, '$.providerData'),
  '$.upstreamData',
  model_json -> '$.providerData'
)
WHERE json_type(model_json, '$.providerData') IS NOT NULL;

ALTER TABLE search_config RENAME COLUMN provider TO backend;
ALTER TABLE search_usage RENAME COLUMN provider TO backend;

-- ===== 0100_custom_protocol_auth.sql (adapted: kind/version column names) (verbatim unless noted) =====
-- Custom inference calls derive authentication from the protocol each call
-- uses. The `/models` catalog endpoint has no such protocol, so its fetch
-- configuration carries a separate auth style. An empty apiKey means the
-- shared credential is unset, replacing the removed upstream-wide `none` mode.
--
-- Move the old upstream-wide authStyle into modelsFetch before removing the
-- top-level field. Rows without modelsFetch default to bearer catalog fetches,
-- matching the pre-toggle behavior. `config_version` moves so any in-flight
-- model refresh cannot overwrite a catalog derived from the old configuration.
UPDATE upstreams
SET
  config_json = json_remove(
    json_set(
      config_json,
      '$.apiKey',
      CASE
        WHEN json_type(config_json, '$.authStyle') = 'none' THEN ''
        WHEN json_type(config_json, '$.apiKey') = 'null' THEN ''
        WHEN json_type(config_json, '$.apiKey') IS NULL THEN ''
        ELSE json_extract(config_json, '$.apiKey')
      END,
      '$.modelsFetch',
      json_object(
        'enabled',
        json(CASE
          WHEN json_type(config_json, '$.modelsFetch.enabled') = 'true' THEN 'true'
          ELSE 'false'
        END),
        'authStyle',
        json_quote(CASE
          WHEN json_extract(config_json, '$.modelsFetch.authStyle') = 'x-api-key' THEN 'x-api-key'
          WHEN json_extract(config_json, '$.modelsFetch.authStyle') = 'anthropic' THEN 'x-api-key'
          WHEN json_extract(config_json, '$.authStyle') = 'anthropic' THEN 'x-api-key'
          ELSE 'bearer'
        END),
        'endpoint',
        json_extract(config_json, '$.modelsFetch.endpoint')
      )
    ),
    '$.authStyle'
  ),
  version = version + 1
WHERE kind = 'custom'
  AND (
    json_type(config_json, '$.authStyle') IS NOT NULL
    OR json_type(config_json, '$.apiKey') IS NULL
    OR json_type(config_json, '$.modelsFetch') IS NULL
    OR json_type(config_json, '$.modelsFetch.authStyle') IS NULL
  );

-- ===== 0104_drop_vendor_kimi_flag.sql (verbatim unless noted) =====
-- Drop the `vendor-kimi` flag. Flat `cached_tokens` normalization now runs
-- unconditionally inside the OpenAI Chat Completions usage normalizer, so
-- `vendor-kimi` is removed from the flag catalog (packages/upstream/src/flags.ts).
--
-- Three passes cover every persisted location that can carry a flag id:
--   1. upstreams.flag_overrides
--   2. upstream_manual_models.config_json.flagOverrides
--   3. upstream_models.model_json.{enabledFlags, flagOverrides}

-- Pass 1: upstream-level flag_overrides.
UPDATE upstreams
SET flag_overrides = json_remove(flag_overrides, '$."vendor-kimi"')
WHERE json_valid(flag_overrides)
  AND json_type(flag_overrides, '$."vendor-kimi"') IS NOT NULL;

-- Pass 2: manual model overrides (upstream_manual_models.config_json.flagOverrides).
UPDATE upstream_manual_models
SET config_json = json_remove(config_json, '$.flagOverrides."vendor-kimi"')
WHERE json_valid(config_json)
  AND json_type(config_json, '$.flagOverrides."vendor-kimi"') IS NOT NULL;

-- Pass 3a: cached model effective flags (upstream_models.model_json.enabledFlags).
UPDATE upstream_models
SET model_json = json_set(
  model_json,
  '$.enabledFlags',
  json(
    COALESCE(
      (
        SELECT json_group_array(flag.value)
        FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) AS flag
        WHERE flag.value != 'vendor-kimi'
      ),
      '[]'
    )
  )
)
WHERE json_valid(model_json)
  AND json_type(model_json, '$.enabledFlags') = 'array'
  AND EXISTS (
    SELECT 1
    FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) AS flag
    WHERE flag.value = 'vendor-kimi'
  );

-- Pass 3b: cached model per-model flagOverrides (upstream_models.model_json.flagOverrides).
UPDATE upstream_models
SET model_json = json_remove(model_json, '$.flagOverrides."vendor-kimi"')
WHERE json_valid(model_json)
  AND json_type(model_json, '$.flagOverrides."vendor-kimi"') IS NOT NULL;

-- ===== 0106_drop_usage_model_key.sql (verbatim unless noted) =====
-- Drop the redundant `model_key` column from `usage` and `usage_requests`.
-- `model` already records the unprefixed public catalog id for every upstream,
-- matching `performance_summary` (which dropped `model_key` in migration 0050).
--
-- Rows that previously differed only by `model_key` (for example merged Copilot
-- variants sharing one public model id within the same hour and selector) are
-- folded into a single bucket. When merged rows carry mixed or differing
-- `unit_price` snapshots, the latest non-NULL snapshot (by rowid) is retained.
--
-- Fast path vs exact decimal fallback:
-- - `usage` is aggregated in one pass into `usage_new`. Single-row groups keep
--   their exact `quantity` string untouched; colliding groups whose rows are
--   all <= 12-digit ASCII integers with <= 9,000 rows are summed exactly via
--   `TOTAL(...)` (bounded below 9 * 10^15 < 2^53, so IEEE-754 addition is
--   exact and can never raise SQLite's `integer overflow` even when other
--   groups in the same query carry values above 2^63).
-- - Any colliding group containing fractional quantities (such as audio
--   seconds), integers wider than 12 digits, or more than 9,000 rows receives
--   a sentinel tracked by a tiny partial index and is patched via exact
--   base-10^9 decimal arithmetic with an indexed lookup back into `usage`.
-- - Every `CASE ... END` in the `SELECT` list carries an explicit `AS` alias so
--   Wrangler's `unstable_splitSqlQuery` (which fails to close `CASE` blocks
--   followed directly by `,`) splits every statement cleanly.

CREATE TABLE usage_new (
  key_id TEXT NOT NULL,
  model TEXT NOT NULL,
  upstream TEXT,
  hour TEXT NOT NULL,
  pricing_selector TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(pricing_selector) AND json_type(pricing_selector) = 'object'),
  metric TEXT NOT NULL CHECK (length(metric) > 0),
  quantity TEXT NOT NULL CHECK (length(quantity) > 0),
  unit_price TEXT
);

CREATE INDEX _tmp_usage_new_exact_decimal
  ON usage_new (quantity)
  WHERE quantity = '__EXACT_DECIMAL_PENDING__';

INSERT INTO usage_new (
  key_id, model, upstream, hour, pricing_selector, metric, quantity, unit_price
)
SELECT
  key_id,
  model,
  NULLIF(COALESCE(upstream, ''), '') AS upstream,
  hour,
  pricing_selector,
  metric,
  CASE
    WHEN COUNT(*) = 1 THEN MIN(quantity)
    WHEN MAX(quantity GLOB '*[^0-9]*') = 0
      AND MAX(length(quantity)) <= 12
      AND COUNT(*) <= 9000
      THEN CAST(
        CAST(
          TOTAL(
            IIF(
              quantity NOT GLOB '*[^0-9]*' AND length(quantity) <= 12,
              CAST(quantity AS INTEGER),
              0
            )
          ) AS INTEGER
        ) AS TEXT
      )
    ELSE '__EXACT_DECIMAL_PENDING__'
  END AS quantity,
  CASE
    WHEN COUNT(*) = 1 THEN MIN(unit_price)
    ELSE substr(
      MAX(IIF(unit_price IS NOT NULL, printf('%020d', rowid) || unit_price, NULL)),
      21
    )
  END AS unit_price
FROM usage
GROUP BY key_id, model, COALESCE(upstream, ''), hour, pricing_selector, metric;

WITH RECURSIVE
colliding_groups AS MATERIALIZED (
  SELECT
    rowid AS target_rowid,
    key_id,
    model,
    COALESCE(upstream, '') AS upstream_key,
    hour,
    pricing_selector,
    metric
  FROM usage_new
  WHERE quantity = '__EXACT_DECIMAL_PENDING__'
),
colliding_rows AS MATERIALIZED (
  SELECT
    g.target_rowid AS group_id,
    u.quantity,
    CASE
      WHEN instr(u.quantity, '.') > 0 THEN substr(u.quantity, 1, instr(u.quantity, '.') - 1)
      ELSE u.quantity
    END AS int_part,
    CASE
      WHEN instr(u.quantity, '.') > 0 THEN substr(u.quantity, instr(u.quantity, '.') + 1)
      ELSE ''
    END AS frac_part
  FROM colliding_groups AS g
  CROSS JOIN usage AS u
  WHERE u.key_id = g.key_id
    AND u.model = g.model
    AND COALESCE(u.upstream, '') = g.upstream_key
    AND u.hour = g.hour
    AND u.pricing_selector = g.pricing_selector
    AND u.metric = g.metric
),
group_scale AS MATERIALIZED (
  SELECT
    group_id,
    MAX(length(int_part)) AS max_int,
    MAX(length(frac_part)) AS max_frac,
    (MAX(length(int_part)) + MAX(length(frac_part)) + 8) / 9 AS limb_count
  FROM colliding_rows
  GROUP BY group_id
),
scaled_rows AS (
  SELECT
    r.group_id,
    s.limb_count,
    s.max_frac,
    replace(printf('%*s', s.limb_count * 9 - length(r.int_part) - s.max_frac, ''), ' ', '0')
      || r.int_part
      || r.frac_part
      || replace(printf('%*s', s.max_frac - length(r.frac_part), ''), ' ', '0') AS padded_digits
  FROM colliding_rows AS r
  JOIN group_scale AS s ON s.group_id = r.group_id
),
limb_indices(group_id, limb_index, limb_count) AS (
  SELECT group_id, 0, limb_count
  FROM group_scale
  UNION ALL
  SELECT group_id, limb_index + 1, limb_count
  FROM limb_indices
  WHERE limb_index + 1 < limb_count
),
limb_sums AS MATERIALIZED (
  SELECT
    li.group_id,
    li.limb_index,
    SUM(
      CAST(
        substr(sr.padded_digits, (sr.limb_count - 1 - li.limb_index) * 9 + 1, 9)
        AS INTEGER
      )
    ) AS limb_sum
  FROM limb_indices AS li
  JOIN scaled_rows AS sr ON sr.group_id = li.group_id
  GROUP BY li.group_id, li.limb_index
),
carry_fold(group_id, limb_index, limb_count, carry, digits) AS (
  SELECT
    s.group_id,
    0,
    s.limb_count,
    ls.limb_sum / 1000000000,
    printf('%09d', ls.limb_sum % 1000000000)
  FROM group_scale AS s
  JOIN limb_sums AS ls ON ls.group_id = s.group_id AND ls.limb_index = 0
  UNION ALL
  SELECT
    cf.group_id,
    cf.limb_index + 1,
    cf.limb_count,
    (ls.limb_sum + cf.carry) / 1000000000,
    printf('%09d', (ls.limb_sum + cf.carry) % 1000000000) || cf.digits
  FROM carry_fold AS cf
  JOIN limb_sums AS ls ON ls.group_id = cf.group_id AND ls.limb_index = cf.limb_index + 1
  WHERE cf.limb_index + 1 < cf.limb_count
),
raw_totals AS (
  SELECT
    cf.group_id,
    s.max_frac,
    CASE WHEN cf.carry > 0 THEN CAST(cf.carry AS TEXT) || cf.digits ELSE cf.digits END AS full_digits
  FROM carry_fold AS cf
  JOIN group_scale AS s ON s.group_id = cf.group_id
  WHERE cf.limb_index = cf.limb_count - 1
),
formatted_totals AS (
  SELECT
    group_id,
    CASE
      WHEN max_frac = 0 THEN COALESCE(NULLIF(ltrim(full_digits, '0'), ''), '0')
      WHEN rtrim(substr(full_digits, length(full_digits) - max_frac + 1), '0') = ''
        THEN COALESCE(NULLIF(ltrim(substr(full_digits, 1, length(full_digits) - max_frac), '0'), ''), '0')
      ELSE
        COALESCE(NULLIF(ltrim(substr(full_digits, 1, length(full_digits) - max_frac), '0'), ''), '0')
        || '.'
        || rtrim(substr(full_digits, length(full_digits) - max_frac + 1), '0')
    END AS total_quantity
  FROM raw_totals
)
UPDATE usage_new
SET quantity = formatted_totals.total_quantity
FROM formatted_totals
WHERE usage_new.rowid = formatted_totals.group_id;

DROP INDEX _tmp_usage_new_exact_decimal;
DROP TABLE usage;
ALTER TABLE usage_new RENAME TO usage;
CREATE UNIQUE INDEX idx_usage_metric_identity
  ON usage (key_id, model, COALESCE(upstream, ''), hour, pricing_selector, metric);
CREATE INDEX idx_usage_metric_hour ON usage (hour);
CREATE INDEX idx_usage_metric_key_hour ON usage (key_id, hour);

CREATE TABLE usage_requests_new (
  key_id TEXT NOT NULL,
  model TEXT NOT NULL,
  upstream TEXT,
  hour TEXT NOT NULL,
  pricing_selector TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(pricing_selector) AND json_type(pricing_selector) = 'object'),
  requests INTEGER NOT NULL DEFAULT 0
);

INSERT INTO usage_requests_new (
  key_id, model, upstream, hour, pricing_selector, requests
)
SELECT
  key_id,
  model,
  NULLIF(COALESCE(upstream, ''), ''),
  hour,
  pricing_selector,
  SUM(requests)
FROM usage_requests
GROUP BY key_id, model, COALESCE(upstream, ''), hour, pricing_selector;

DROP TABLE usage_requests;
ALTER TABLE usage_requests_new RENAME TO usage_requests;
CREATE UNIQUE INDEX idx_usage_requests_identity
  ON usage_requests (key_id, model, COALESCE(upstream, ''), hour, pricing_selector);
CREATE INDEX idx_usage_requests_hour ON usage_requests (hour);
CREATE INDEX idx_usage_requests_key_hour ON usage_requests (key_id, hour);

-- ===== 0107_rename_custom_tool_shim_flag.sql (verbatim unless noted) =====
-- Rename `openai-responses-custom-tool-shim` to `custom-tool-shim`, unifying
-- custom-tool lowering across both OpenAI Responses and OpenAI Chat Completions
-- targets, and backfill cached `upstream_models` rows whose default changed to
-- enabled (`custom`, `ollama`, `vertex`, and Chat-only `copilot` models).

UPDATE upstreams
SET flag_overrides = json_set(
  json_remove(flag_overrides, '$."openai-responses-custom-tool-shim"'),
  '$."custom-tool-shim"',
  json(CASE WHEN json_extract(flag_overrides, '$."openai-responses-custom-tool-shim"') = 1 THEN 'true' ELSE 'false' END)
)
WHERE json_type(flag_overrides, '$."openai-responses-custom-tool-shim"') IS NOT NULL;

UPDATE upstream_manual_models
SET config_json = json_set(
  json_remove(config_json, '$.flagOverrides."openai-responses-custom-tool-shim"'),
  '$.flagOverrides."custom-tool-shim"',
  json(CASE WHEN json_extract(config_json, '$.flagOverrides."openai-responses-custom-tool-shim"') = 1 THEN 'true' ELSE 'false' END)
)
WHERE json_type(config_json, '$.flagOverrides."openai-responses-custom-tool-shim"') IS NOT NULL;

UPDATE upstream_models
SET model_json = json_set(
  model_json,
  '$.enabledFlags',
  json((
    SELECT json_group_array(
      CASE
        WHEN flag.value = 'openai-responses-custom-tool-shim' THEN 'custom-tool-shim'
        ELSE flag.value
      END
    )
    FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) AS flag
  ))
)
WHERE EXISTS (
  SELECT 1
  FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) AS flag
  WHERE flag.value = 'openai-responses-custom-tool-shim'
);

UPDATE upstream_models
SET model_json = json_set(
  json_remove(model_json, '$.flagOverrides."openai-responses-custom-tool-shim"'),
  '$.flagOverrides."custom-tool-shim"',
  json(CASE WHEN json_extract(model_json, '$.flagOverrides."openai-responses-custom-tool-shim"') = 1 THEN 'true' ELSE 'false' END)
)
WHERE json_type(model_json, '$.flagOverrides."openai-responses-custom-tool-shim"') IS NOT NULL;

UPDATE upstream_models
SET model_json = json_insert(model_json, '$.enabledFlags[#]', 'custom-tool-shim')
WHERE NOT EXISTS (
  SELECT 1
  FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) AS flag
  WHERE flag.value = 'custom-tool-shim'
)
  AND EXISTS (
    SELECT 1
    FROM upstreams AS u
    WHERE u.id = upstream_models.upstream_id
      AND u.kind IN ('custom', 'ollama', 'vertex')
      AND COALESCE(
        IIF(
          upstream_models.source = 'manual',
          (
            SELECT json_extract(umm.config_json, '$.flagOverrides."custom-tool-shim"')
            FROM upstream_manual_models AS umm
            WHERE umm.upstream_id = upstream_models.upstream_id
              AND umm.public_model_id = upstream_models.model_id
              AND umm.kind = upstream_models.kind
            LIMIT 1
          ),
          NULL
        ),
        json_extract(u.flag_overrides, '$."custom-tool-shim"'),
        1
      ) = 1
  );

UPDATE upstream_models
SET model_json = json_set(model_json, '$.flagOverrides."custom-tool-shim"', json('true'))
WHERE source = 'auto'
  AND json_type(model_json, '$.endpoints.openaiChatCompletions') IS NOT NULL
  AND json_type(model_json, '$.endpoints.openaiResponses') IS NULL
  AND EXISTS (
    SELECT 1
    FROM upstreams AS u
    WHERE u.id = upstream_models.upstream_id
      AND u.kind = 'copilot'
  );

UPDATE upstream_models
SET model_json = json_insert(model_json, '$.enabledFlags[#]', 'custom-tool-shim')
WHERE source = 'auto'
  AND json_type(model_json, '$.endpoints.openaiChatCompletions') IS NOT NULL
  AND json_type(model_json, '$.endpoints.openaiResponses') IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) AS flag
    WHERE flag.value = 'custom-tool-shim'
  )
  AND EXISTS (
    SELECT 1
    FROM upstreams AS u
    WHERE u.id = upstream_models.upstream_id
      AND u.kind = 'copilot'
  );

-- ===== 0108_api_key_enabled.sql (verbatim unless noted) =====
ALTER TABLE api_keys
ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1
CHECK (enabled IN (0, 1));

-- ===== 0109_upstream_options.sql (verbatim unless noted) =====
-- Migrate legacy boolean feature flags to strongly typed upstream options
-- (packages/upstream/src/options.ts).
--
-- Three passes cover every persisted location that carried flag data:
--   1. upstream_manual_models.config_json.flagOverrides -> $.optionOverrides
--   2. upstream_models.model_json.{enabledFlags, flagOverrides} -> $.options / $.optionOverrides
--   3. upstreams.flag_overrides -> upstreams.option_overrides (renamed column)
--
-- Child tables run before Pass 3 so they can join against the original
-- `upstreams.flag_overrides` when resolving cross-layer multi-flag groups
-- (vendorDialect, instructionRole, inlineSystem, openaiResponsesCompaction).
--
-- Sparse override objects are assembled via `json_each(json_object(...))`
-- rather than chained `UNION ALL` branches so Cloudflare D1 stays well under
-- SQLite's `SQLITE_MAX_COMPOUND_SELECT` limit.

-- Pass 1: manual model overrides (upstream_manual_models.config_json).
UPDATE upstream_manual_models
SET config_json = (
  WITH
    m AS (SELECT json_extract(upstream_manual_models.config_json, '$.flagOverrides') AS f),
    u AS (SELECT kind, flag_overrides AS uf FROM upstreams WHERE id = upstream_manual_models.upstream_id),
    migrated AS (
      SELECT json_group_object(
        e.key,
        CASE e.type
          WHEN 'true' THEN json('true')
          WHEN 'false' THEN json('false')
          ELSE e.value
        END
      ) AS obj
      FROM m, u, json_each(json_object(
        'anthropicMessagesStripBillingAttribution',
        CASE json_extract(m.f, '$."strip-billing-attribution"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'anthropicMessagesWebSearch',
        CASE json_extract(m.f, '$."anthropic-messages-web-search-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'disableReasoningOnForcedToolChoice',
        CASE json_extract(m.f, '$."disable-reasoning-on-forced-tool-choice"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'emptyToolsToolChoiceNone',
        CASE json_extract(m.f, '$."empty-tools-tool-choice-none"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'inlineSystem',
        CASE
          WHEN json_type(m.f, '$."rewrite-mid-conv-system-to-user"') IS NULL
           AND json_type(m.f, '$."rewrite-disallowed-mid-conv-system-to-user"') IS NULL THEN NULL
          WHEN COALESCE(json_extract(m.f, '$."rewrite-mid-conv-system-to-user"'), json_extract(u.uf, '$."rewrite-mid-conv-system-to-user"'), 0) = 1 THEN 'rewrite-all'
          WHEN COALESCE(json_extract(m.f, '$."rewrite-disallowed-mid-conv-system-to-user"'), json_extract(u.uf, '$."rewrite-disallowed-mid-conv-system-to-user"'), CASE WHEN u.kind = 'claude-code' THEN 1 ELSE 0 END) = 1 THEN 'rewrite-disallowed'
          ELSE 'keep'
        END,
        'instructionRole',
        CASE
          WHEN json_type(m.f, '$."rewrite-developer-to-system"') IS NULL
           AND json_type(m.f, '$."rewrite-system-to-developer"') IS NULL THEN NULL
          WHEN COALESCE(json_extract(m.f, '$."rewrite-developer-to-system"'), json_extract(u.uf, '$."rewrite-developer-to-system"'), 0) = 1 THEN 'system'
          WHEN COALESCE(json_extract(m.f, '$."rewrite-system-to-developer"'), json_extract(u.uf, '$."rewrite-system-to-developer"'), CASE WHEN u.kind = 'chatgpt' THEN 1 ELSE 0 END) = 1 THEN 'developer'
          ELSE 'preserve'
        END,
        'openaiChatCompletionsCustomTools',
        CASE json_extract(m.f, '$."custom-tool-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesAgentMessages',
        CASE json_extract(m.f, '$."openai-responses-agent-message-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesCollaboration',
        CASE json_extract(m.f, '$."openai-responses-collaboration-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesCompaction',
        CASE
          WHEN json_type(m.f, '$."openai-responses-compact-shim"') IS NULL
           AND json_type(m.f, '$."openai-responses-compact-decrypt"') IS NULL THEN NULL
          WHEN COALESCE(json_extract(m.f, '$."openai-responses-compact-shim"'), json_extract(u.uf, '$."openai-responses-compact-shim"'), 1) = 1 THEN 'shim'
          WHEN COALESCE(json_extract(m.f, '$."openai-responses-compact-decrypt"'), json_extract(u.uf, '$."openai-responses-compact-decrypt"'), 0) = 1 THEN 'native-decrypt'
          ELSE 'native'
        END,
        'openaiResponsesCustomTools',
        CASE json_extract(m.f, '$."custom-tool-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesImageGeneration',
        CASE json_extract(m.f, '$."openai-responses-image-generation-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesNullUnresolvedFunctionCallNamespace',
        CASE json_extract(m.f, '$."openai-responses-null-unresolved-function-call-namespace"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'openaiResponsesStandaloneToolOutput',
        CASE json_extract(m.f, '$."openai-responses-standalone-tool-output-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesStore',
        CASE json_extract(m.f, '$."openai-responses-store-false"') WHEN 1 THEN 'force-false' WHEN 0 THEN 'preserve' END,
        'openaiResponsesWebSearch',
        CASE json_extract(m.f, '$."openai-responses-web-search-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'streamItemSerialization',
        CASE json_extract(m.f, '$."serialize-stream-items"') WHEN 1 THEN 'always' WHEN 0 THEN 'auto' END,
        'stripPromptCacheKey',
        CASE json_extract(m.f, '$."strip-prompt-cache-key"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'usageCachedTokensAccounting',
        CASE json_extract(m.f, '$."usage-exclusive-cached-tokens"') WHEN 1 THEN 'exclusive' WHEN 0 THEN 'auto' END,
        'vendorDialect',
        CASE
          WHEN json_type(m.f, '$."vendor-deepseek"') IS NULL
           AND json_type(m.f, '$."vendor-qwen"') IS NULL
           AND json_type(m.f, '$."vendor-mistral"') IS NULL THEN NULL
          WHEN COALESCE(json_extract(m.f, '$."vendor-deepseek"'), json_extract(u.uf, '$."vendor-deepseek"'), 0) = 1 THEN 'deepseek'
          WHEN COALESCE(json_extract(m.f, '$."vendor-qwen"'), json_extract(u.uf, '$."vendor-qwen"'), 0) = 1 THEN 'qwen'
          WHEN COALESCE(json_extract(m.f, '$."vendor-mistral"'), json_extract(u.uf, '$."vendor-mistral"'), 0) = 1 THEN 'mistral'
          ELSE 'standard'
        END
      )) AS e
      WHERE e.type != 'null'
    )
  SELECT CASE
    WHEN migrated.obj = '{}' THEN json_remove(upstream_manual_models.config_json, '$.flagOverrides')
    ELSE json_set(json_remove(upstream_manual_models.config_json, '$.flagOverrides'), '$.optionOverrides', json(migrated.obj))
  END
  FROM migrated
)
WHERE json_valid(config_json)
  AND json_type(config_json, '$.flagOverrides') = 'object';

-- Pass 2a: cached model resolved flags (upstream_models.model_json.enabledFlags -> $.options).
UPDATE upstream_models
SET model_json = json_set(
  json_remove(model_json, '$.enabledFlags'),
  '$.options',
  json_object(
    'anthropicMessagesStripBillingAttribution',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'strip-billing-attribution') THEN json('true') ELSE json('false') END,
    'anthropicMessagesWebSearch',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'anthropic-messages-web-search-shim') THEN 'shim' ELSE 'native' END,
    'disableReasoningOnForcedToolChoice',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'disable-reasoning-on-forced-tool-choice') THEN json('true') ELSE json('false') END,
    'emptyToolsToolChoiceNone',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'empty-tools-tool-choice-none') THEN json('true') ELSE json('false') END,
    'inlineSystem',
    CASE
      WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'rewrite-mid-conv-system-to-user') THEN 'rewrite-all'
      WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'rewrite-disallowed-mid-conv-system-to-user') THEN 'rewrite-disallowed'
      ELSE 'keep'
    END,
    'instructionRole',
    CASE
      WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'rewrite-developer-to-system') THEN 'system'
      WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'rewrite-system-to-developer') THEN 'developer'
      ELSE 'preserve'
    END,
    'openaiChatCompletionsCustomTools',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'custom-tool-shim') THEN 'shim' ELSE 'native' END,
    'openaiResponsesAgentMessages',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'openai-responses-agent-message-shim') THEN 'shim' ELSE 'native' END,
    'openaiResponsesCollaboration',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'openai-responses-collaboration-shim') THEN 'shim' ELSE 'native' END,
    'openaiResponsesCompaction',
    CASE
      WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'openai-responses-compact-shim') THEN 'shim'
      WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'openai-responses-compact-decrypt') THEN 'native-decrypt'
      ELSE 'native'
    END,
    'openaiResponsesCustomTools',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'custom-tool-shim') THEN 'shim' ELSE 'native' END,
    'openaiResponsesImageGeneration',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'openai-responses-image-generation-shim') THEN 'shim' ELSE 'native' END,
    'openaiResponsesNullUnresolvedFunctionCallNamespace',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'openai-responses-null-unresolved-function-call-namespace') THEN json('true') ELSE json('false') END,
    'openaiResponsesStandaloneToolOutput',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'openai-responses-standalone-tool-output-shim') THEN 'shim' ELSE 'native' END,
    'openaiResponsesStore',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'openai-responses-store-false') THEN 'force-false' ELSE 'preserve' END,
    'openaiResponsesWebSearch',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'openai-responses-web-search-shim') THEN 'shim' ELSE 'native' END,
    'streamItemSerialization',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'serialize-stream-items') THEN 'always' ELSE 'auto' END,
    'stripPromptCacheKey',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'strip-prompt-cache-key') THEN json('true') ELSE json('false') END,
    'usageCachedTokensAccounting',
    CASE WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'usage-exclusive-cached-tokens') THEN 'exclusive' ELSE 'auto' END,
    'vendorDialect',
    CASE
      WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'vendor-deepseek') THEN 'deepseek'
      WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'vendor-qwen') THEN 'qwen'
      WHEN EXISTS (SELECT 1 FROM json_each(json_extract(upstream_models.model_json, '$.enabledFlags')) WHERE value = 'vendor-mistral') THEN 'mistral'
      ELSE 'standard'
    END
  )
)
WHERE json_valid(model_json)
  AND json_type(model_json, '$.enabledFlags') = 'array';

-- Pass 2b: cached model per-model flagOverrides (upstream_models.model_json.flagOverrides -> $.optionOverrides).
UPDATE upstream_models
SET model_json = (
  WITH
    m AS (SELECT json_extract(upstream_models.model_json, '$.flagOverrides') AS f),
    u AS (SELECT kind, flag_overrides AS uf FROM upstreams WHERE id = upstream_models.upstream_id),
    migrated AS (
      SELECT json_group_object(
        e.key,
        CASE e.type
          WHEN 'true' THEN json('true')
          WHEN 'false' THEN json('false')
          ELSE e.value
        END
      ) AS obj
      FROM m, u, json_each(json_object(
        'anthropicMessagesStripBillingAttribution',
        CASE json_extract(m.f, '$."strip-billing-attribution"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'anthropicMessagesWebSearch',
        CASE json_extract(m.f, '$."anthropic-messages-web-search-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'disableReasoningOnForcedToolChoice',
        CASE json_extract(m.f, '$."disable-reasoning-on-forced-tool-choice"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'emptyToolsToolChoiceNone',
        CASE json_extract(m.f, '$."empty-tools-tool-choice-none"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'inlineSystem',
        CASE
          WHEN json_type(m.f, '$."rewrite-mid-conv-system-to-user"') IS NULL
           AND json_type(m.f, '$."rewrite-disallowed-mid-conv-system-to-user"') IS NULL THEN NULL
          WHEN COALESCE(json_extract(m.f, '$."rewrite-mid-conv-system-to-user"'), json_extract(u.uf, '$."rewrite-mid-conv-system-to-user"'), 0) = 1 THEN 'rewrite-all'
          WHEN COALESCE(json_extract(m.f, '$."rewrite-disallowed-mid-conv-system-to-user"'), json_extract(u.uf, '$."rewrite-disallowed-mid-conv-system-to-user"'), CASE WHEN u.kind = 'claude-code' THEN 1 ELSE 0 END) = 1 THEN 'rewrite-disallowed'
          ELSE 'keep'
        END,
        'instructionRole',
        CASE
          WHEN json_type(m.f, '$."rewrite-developer-to-system"') IS NULL
           AND json_type(m.f, '$."rewrite-system-to-developer"') IS NULL THEN NULL
          WHEN COALESCE(json_extract(m.f, '$."rewrite-developer-to-system"'), json_extract(u.uf, '$."rewrite-developer-to-system"'), 0) = 1 THEN 'system'
          WHEN COALESCE(json_extract(m.f, '$."rewrite-system-to-developer"'), json_extract(u.uf, '$."rewrite-system-to-developer"'), CASE WHEN u.kind = 'chatgpt' THEN 1 ELSE 0 END) = 1 THEN 'developer'
          ELSE 'preserve'
        END,
        'openaiChatCompletionsCustomTools',
        CASE json_extract(m.f, '$."custom-tool-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesAgentMessages',
        CASE json_extract(m.f, '$."openai-responses-agent-message-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesCollaboration',
        CASE json_extract(m.f, '$."openai-responses-collaboration-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesCompaction',
        CASE
          WHEN json_type(m.f, '$."openai-responses-compact-shim"') IS NULL
           AND json_type(m.f, '$."openai-responses-compact-decrypt"') IS NULL THEN NULL
          WHEN COALESCE(json_extract(m.f, '$."openai-responses-compact-shim"'), json_extract(u.uf, '$."openai-responses-compact-shim"'), 1) = 1 THEN 'shim'
          WHEN COALESCE(json_extract(m.f, '$."openai-responses-compact-decrypt"'), json_extract(u.uf, '$."openai-responses-compact-decrypt"'), 0) = 1 THEN 'native-decrypt'
          ELSE 'native'
        END,
        'openaiResponsesCustomTools',
        CASE json_extract(m.f, '$."custom-tool-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesImageGeneration',
        CASE json_extract(m.f, '$."openai-responses-image-generation-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesNullUnresolvedFunctionCallNamespace',
        CASE json_extract(m.f, '$."openai-responses-null-unresolved-function-call-namespace"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'openaiResponsesStandaloneToolOutput',
        CASE json_extract(m.f, '$."openai-responses-standalone-tool-output-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'openaiResponsesStore',
        CASE json_extract(m.f, '$."openai-responses-store-false"') WHEN 1 THEN 'force-false' WHEN 0 THEN 'preserve' END,
        'openaiResponsesWebSearch',
        CASE json_extract(m.f, '$."openai-responses-web-search-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
        'streamItemSerialization',
        CASE json_extract(m.f, '$."serialize-stream-items"') WHEN 1 THEN 'always' WHEN 0 THEN 'auto' END,
        'stripPromptCacheKey',
        CASE json_extract(m.f, '$."strip-prompt-cache-key"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
        'usageCachedTokensAccounting',
        CASE json_extract(m.f, '$."usage-exclusive-cached-tokens"') WHEN 1 THEN 'exclusive' WHEN 0 THEN 'auto' END,
        'vendorDialect',
        CASE
          WHEN json_type(m.f, '$."vendor-deepseek"') IS NULL
           AND json_type(m.f, '$."vendor-qwen"') IS NULL
           AND json_type(m.f, '$."vendor-mistral"') IS NULL THEN NULL
          WHEN COALESCE(json_extract(m.f, '$."vendor-deepseek"'), json_extract(u.uf, '$."vendor-deepseek"'), 0) = 1 THEN 'deepseek'
          WHEN COALESCE(json_extract(m.f, '$."vendor-qwen"'), json_extract(u.uf, '$."vendor-qwen"'), 0) = 1 THEN 'qwen'
          WHEN COALESCE(json_extract(m.f, '$."vendor-mistral"'), json_extract(u.uf, '$."vendor-mistral"'), 0) = 1 THEN 'mistral'
          ELSE 'standard'
        END
      )) AS e
      WHERE e.type != 'null'
    )
  SELECT CASE
    WHEN migrated.obj = '{}' THEN json_remove(upstream_models.model_json, '$.flagOverrides')
    ELSE json_set(json_remove(upstream_models.model_json, '$.flagOverrides'), '$.optionOverrides', json(migrated.obj))
  END
  FROM migrated
)
WHERE json_valid(model_json)
  AND json_type(model_json, '$.flagOverrides') = 'object';

-- Pass 3: upstream-level flag_overrides -> option_overrides.
UPDATE upstreams
SET flag_overrides = COALESCE(
  (
    WITH u AS (SELECT upstreams.kind AS kind, upstreams.flag_overrides AS f)
    SELECT json_group_object(
      e.key,
      CASE e.type
        WHEN 'true' THEN json('true')
        WHEN 'false' THEN json('false')
        ELSE e.value
      END
    )
    FROM u, json_each(json_object(
      'anthropicMessagesStripBillingAttribution',
      CASE json_extract(u.f, '$."strip-billing-attribution"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
      'anthropicMessagesWebSearch',
      CASE json_extract(u.f, '$."anthropic-messages-web-search-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
      'disableReasoningOnForcedToolChoice',
      CASE json_extract(u.f, '$."disable-reasoning-on-forced-tool-choice"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
      'emptyToolsToolChoiceNone',
      CASE json_extract(u.f, '$."empty-tools-tool-choice-none"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
      'inlineSystem',
      CASE
        WHEN json_type(u.f, '$."rewrite-mid-conv-system-to-user"') IS NULL
         AND json_type(u.f, '$."rewrite-disallowed-mid-conv-system-to-user"') IS NULL THEN NULL
        WHEN COALESCE(json_extract(u.f, '$."rewrite-mid-conv-system-to-user"'), 0) = 1 THEN 'rewrite-all'
        WHEN COALESCE(json_extract(u.f, '$."rewrite-disallowed-mid-conv-system-to-user"'), CASE WHEN u.kind = 'claude-code' THEN 1 ELSE 0 END) = 1 THEN 'rewrite-disallowed'
        ELSE 'keep'
      END,
      'instructionRole',
      CASE
        WHEN json_type(u.f, '$."rewrite-developer-to-system"') IS NULL
         AND json_type(u.f, '$."rewrite-system-to-developer"') IS NULL THEN NULL
        WHEN COALESCE(json_extract(u.f, '$."rewrite-developer-to-system"'), 0) = 1 THEN 'system'
        WHEN COALESCE(json_extract(u.f, '$."rewrite-system-to-developer"'), CASE WHEN u.kind = 'chatgpt' THEN 1 ELSE 0 END) = 1 THEN 'developer'
        ELSE 'preserve'
      END,
      'openaiChatCompletionsCustomTools',
      CASE json_extract(u.f, '$."custom-tool-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
      'openaiResponsesAgentMessages',
      CASE json_extract(u.f, '$."openai-responses-agent-message-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
      'openaiResponsesCollaboration',
      CASE json_extract(u.f, '$."openai-responses-collaboration-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
      'openaiResponsesCompaction',
      CASE
        WHEN json_type(u.f, '$."openai-responses-compact-shim"') IS NULL
         AND json_type(u.f, '$."openai-responses-compact-decrypt"') IS NULL THEN NULL
        WHEN COALESCE(json_extract(u.f, '$."openai-responses-compact-shim"'), 1) = 1 THEN 'shim'
        WHEN COALESCE(json_extract(u.f, '$."openai-responses-compact-decrypt"'), 0) = 1 THEN 'native-decrypt'
        ELSE 'native'
      END,
      'openaiResponsesCustomTools',
      CASE json_extract(u.f, '$."custom-tool-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
      'openaiResponsesImageGeneration',
      CASE json_extract(u.f, '$."openai-responses-image-generation-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
      'openaiResponsesNullUnresolvedFunctionCallNamespace',
      CASE json_extract(u.f, '$."openai-responses-null-unresolved-function-call-namespace"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
      'openaiResponsesStandaloneToolOutput',
      CASE json_extract(u.f, '$."openai-responses-standalone-tool-output-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
      'openaiResponsesStore',
      CASE json_extract(u.f, '$."openai-responses-store-false"') WHEN 1 THEN 'force-false' WHEN 0 THEN 'preserve' END,
      'openaiResponsesWebSearch',
      CASE json_extract(u.f, '$."openai-responses-web-search-shim"') WHEN 1 THEN 'shim' WHEN 0 THEN 'native' END,
      'streamItemSerialization',
      CASE json_extract(u.f, '$."serialize-stream-items"') WHEN 1 THEN 'always' WHEN 0 THEN 'auto' END,
      'stripPromptCacheKey',
      CASE json_extract(u.f, '$."strip-prompt-cache-key"') WHEN 1 THEN json('true') WHEN 0 THEN json('false') END,
      'usageCachedTokensAccounting',
      CASE json_extract(u.f, '$."usage-exclusive-cached-tokens"') WHEN 1 THEN 'exclusive' WHEN 0 THEN 'auto' END,
      'vendorDialect',
      CASE
        WHEN json_type(u.f, '$."vendor-deepseek"') IS NULL
         AND json_type(u.f, '$."vendor-qwen"') IS NULL
         AND json_type(u.f, '$."vendor-mistral"') IS NULL THEN NULL
        WHEN COALESCE(json_extract(u.f, '$."vendor-deepseek"'), 0) = 1 THEN 'deepseek'
        WHEN COALESCE(json_extract(u.f, '$."vendor-qwen"'), 0) = 1 THEN 'qwen'
        WHEN COALESCE(json_extract(u.f, '$."vendor-mistral"'), 0) = 1 THEN 'mistral'
        ELSE 'standard'
      END
    )) AS e
    WHERE e.type != 'null'
  ),
  '{}'
)
WHERE json_valid(flag_overrides);

ALTER TABLE upstreams RENAME COLUMN flag_overrides TO option_overrides;

-- ===== 0110_upstream_responses_state.sql (verbatim unless noted) =====
-- Maintain upstream OpenAI Responses prefix-to-response_id mappings for
-- stateful egress (`previous_response_id` chaining), isolated per
-- `(upstream_id, api_key_id)`. Rows expire solely via `expires_at` sweeps
-- (plus ancestor cascade deletes on upstream mismatch).
CREATE TABLE upstream_responses_state (
  upstream_id        TEXT    NOT NULL,
  api_key_id         TEXT    NOT NULL,
  prefix_hash        TEXT    NOT NULL,
  response_id        TEXT    NOT NULL,
  parent_prefix_hash TEXT,
  expires_at         INTEGER NOT NULL,
  PRIMARY KEY (upstream_id, api_key_id, prefix_hash)
) WITHOUT ROWID;

CREATE INDEX idx_upstream_responses_state_expires
  ON upstream_responses_state (expires_at);

-- Backfill custom upstream configs with an explicit zero retention (disabled)
-- so stored rows match the canonical `CustomUpstreamConfig` shape.
UPDATE upstreams
SET config_json = json_set(config_json, '$.openaiResponsesRetentionSeconds', 0)
WHERE kind = 'custom'
  AND json_type(config_json, '$.openaiResponsesRetentionSeconds') IS NULL;

-- ===== 0111_client_settings.sql (verbatim unless noted) =====
-- Multi-level overridable client settings across global, user, and API key
-- scopes. Only non-empty overrides have a row; resetting a scope to inherit
-- everything deletes its row so absent storage always means inheritance.
CREATE TABLE client_settings (
  scope TEXT NOT NULL CHECK (scope IN ('global', 'user', 'key')),
  scope_id TEXT NOT NULL CHECK (
    (scope = 'global' AND scope_id = 'global')
    OR (scope IN ('user', 'key') AND length(scope_id) > 0)
  ),
  settings_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (scope, scope_id)
);

-- Omit default per-key values (0 / off) when backfilling so migrated keys
-- inherit global and user overrides without pinning explicit false / 0 values.
INSERT INTO client_settings (scope, scope_id, settings_json, updated_at)
SELECT
  'key',
  id,
  iif(
    randomize_upstreams = 1 AND deleted_at IS NULL AND responses_retention_seconds > 0,
    json_object('randomizeUpstreams', json('true'), 'openaiResponsesRetentionSeconds', responses_retention_seconds),
    iif(
      randomize_upstreams = 1,
      json_object('randomizeUpstreams', json('true')),
      json_object('openaiResponsesRetentionSeconds', responses_retention_seconds)
    )
  ),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM api_keys
WHERE randomize_upstreams = 1
   OR (deleted_at IS NULL AND responses_retention_seconds > 0);

DROP TRIGGER responses_items_schedule_expiration_insert;
DROP TRIGGER responses_items_schedule_expiration_update;
DROP TRIGGER responses_snapshots_schedule_expiration_insert;
DROP TRIGGER responses_snapshots_schedule_expiration_update;
DROP TRIGGER dump_records_schedule_expiration;

CREATE TABLE api_keys_new (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  key TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  upstream_ids TEXT,
  deleted_at TEXT,
  dump_retention_seconds INTEGER,
  server_secret TEXT NOT NULL
    CHECK (length(server_secret) = 64 AND server_secret NOT GLOB '*[^0-9a-f]*')
);

INSERT INTO api_keys_new (
  id,
  user_id,
  name,
  key,
  enabled,
  created_at,
  last_used_at,
  upstream_ids,
  deleted_at,
  dump_retention_seconds,
  server_secret
)
SELECT
  id,
  user_id,
  name,
  key,
  enabled,
  created_at,
  last_used_at,
  upstream_ids,
  deleted_at,
  dump_retention_seconds,
  server_secret
FROM api_keys;

DROP TABLE api_keys;
ALTER TABLE api_keys_new RENAME TO api_keys;

CREATE INDEX idx_api_keys_user ON api_keys(user_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX idx_api_keys_server_secret ON api_keys(server_secret);
CREATE INDEX idx_api_keys_user_all ON api_keys (user_id, id);

CREATE TRIGGER dump_records_schedule_expiration
AFTER INSERT ON dump_records
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  VALUES (
    'dumps',
    NEW.key_id,
    COALESCE((
      SELECT iif(
        deleted_at IS NULL AND dump_retention_seconds IS NOT NULL,
        NEW.created_at + dump_retention_seconds * 1000 + 1,
        0
      )
      FROM api_keys WHERE id = NEW.key_id
    ), 0)
  )
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = MIN(expiration_sweeps.due_at, excluded.due_at),
    revision = expiration_sweeps.revision + 1
  WHERE expiration_sweeps.claim_token IS NOT NULL
    OR excluded.due_at < expiration_sweeps.due_at;
END;

CREATE TRIGGER responses_items_schedule_expiration_insert
AFTER INSERT ON responses_items
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  VALUES (
    'responses',
    NEW.api_key_id,
    COALESCE((
      SELECT iif(
        deleted_at IS NULL AND retention > 0,
        NEW.refreshed_at + retention * 1000 + 86400000 + 1,
        0
      )
      FROM (
        SELECT
          api_keys.deleted_at,
          COALESCE(
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'key' AND scope_id = api_keys.id),
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'user' AND scope_id = CAST(api_keys.user_id AS TEXT)),
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'global' AND scope_id = 'global'),
            0
          ) AS retention
        FROM api_keys WHERE id = NEW.api_key_id
      )
    ), 0)
  )
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = MIN(expiration_sweeps.due_at, excluded.due_at),
    revision = expiration_sweeps.revision + 1
  WHERE expiration_sweeps.claim_token IS NOT NULL
    OR excluded.due_at < expiration_sweeps.due_at;
END;

CREATE TRIGGER responses_items_schedule_expiration_update
AFTER UPDATE OF refreshed_at ON responses_items
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  VALUES (
    'responses',
    NEW.api_key_id,
    COALESCE((
      SELECT iif(
        deleted_at IS NULL AND retention > 0,
        NEW.refreshed_at + retention * 1000 + 86400000 + 1,
        0
      )
      FROM (
        SELECT
          api_keys.deleted_at,
          COALESCE(
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'key' AND scope_id = api_keys.id),
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'user' AND scope_id = CAST(api_keys.user_id AS TEXT)),
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'global' AND scope_id = 'global'),
            0
          ) AS retention
        FROM api_keys WHERE id = NEW.api_key_id
      )
    ), 0)
  )
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = MIN(expiration_sweeps.due_at, excluded.due_at),
    revision = expiration_sweeps.revision + 1
  WHERE expiration_sweeps.claim_token IS NOT NULL
    OR excluded.due_at < expiration_sweeps.due_at;
END;

CREATE TRIGGER responses_snapshots_schedule_expiration_insert
AFTER INSERT ON responses_snapshots
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  VALUES (
    'responses',
    NEW.api_key_id,
    COALESCE((
      SELECT iif(
        deleted_at IS NULL AND retention > 0,
        NEW.refreshed_at + retention * 1000 + 86400000 + 1,
        0
      )
      FROM (
        SELECT
          api_keys.deleted_at,
          COALESCE(
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'key' AND scope_id = api_keys.id),
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'user' AND scope_id = CAST(api_keys.user_id AS TEXT)),
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'global' AND scope_id = 'global'),
            0
          ) AS retention
        FROM api_keys WHERE id = NEW.api_key_id
      )
    ), 0)
  )
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = MIN(expiration_sweeps.due_at, excluded.due_at),
    revision = expiration_sweeps.revision + 1
  WHERE expiration_sweeps.claim_token IS NOT NULL
    OR excluded.due_at < expiration_sweeps.due_at;
END;

CREATE TRIGGER responses_snapshots_schedule_expiration_update
AFTER UPDATE OF refreshed_at ON responses_snapshots
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  VALUES (
    'responses',
    NEW.api_key_id,
    COALESCE((
      SELECT iif(
        deleted_at IS NULL AND retention > 0,
        NEW.refreshed_at + retention * 1000 + 86400000 + 1,
        0
      )
      FROM (
        SELECT
          api_keys.deleted_at,
          COALESCE(
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'key' AND scope_id = api_keys.id),
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'user' AND scope_id = CAST(api_keys.user_id AS TEXT)),
            (SELECT CAST(json_extract(settings_json, '$.openaiResponsesRetentionSeconds') AS INTEGER)
             FROM client_settings WHERE scope = 'global' AND scope_id = 'global'),
            0
          ) AS retention
        FROM api_keys WHERE id = NEW.api_key_id
      )
    ), 0)
  )
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = MIN(expiration_sweeps.due_at, excluded.due_at),
    revision = expiration_sweeps.revision + 1
  WHERE expiration_sweeps.claim_token IS NOT NULL
    OR excluded.due_at < expiration_sweeps.due_at;
END;

CREATE TRIGGER api_keys_schedule_responses_expiration_update
AFTER UPDATE OF deleted_at ON api_keys
WHEN OLD.deleted_at IS NOT NEW.deleted_at
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  SELECT 'responses', NEW.id, 0
  WHERE EXISTS (SELECT 1 FROM responses_items WHERE api_key_id = NEW.id)
     OR EXISTS (SELECT 1 FROM responses_snapshots WHERE api_key_id = NEW.id)
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = 0,
    revision = expiration_sweeps.revision + 1;
END;

CREATE TRIGGER api_keys_schedule_responses_expiration_delete
AFTER DELETE ON api_keys
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  SELECT 'responses', OLD.id, 0
  WHERE EXISTS (SELECT 1 FROM responses_items WHERE api_key_id = OLD.id)
     OR EXISTS (SELECT 1 FROM responses_snapshots WHERE api_key_id = OLD.id)
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = 0,
    revision = expiration_sweeps.revision + 1;
END;

CREATE TRIGGER api_keys_schedule_dumps_expiration_update
AFTER UPDATE OF dump_retention_seconds, deleted_at ON api_keys
WHEN OLD.dump_retention_seconds IS NOT NEW.dump_retention_seconds
  OR OLD.deleted_at IS NOT NEW.deleted_at
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  SELECT 'dumps', NEW.id, 0
  WHERE EXISTS (SELECT 1 FROM dump_records WHERE key_id = NEW.id)
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = 0,
    revision = expiration_sweeps.revision + 1;
END;

CREATE TRIGGER api_keys_schedule_dumps_expiration_delete
AFTER DELETE ON api_keys
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  SELECT 'dumps', OLD.id, 0
  WHERE EXISTS (SELECT 1 FROM dump_records WHERE key_id = OLD.id)
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = 0,
    revision = expiration_sweeps.revision + 1;
END;

CREATE TRIGGER client_settings_schedule_responses_expiration_insert
AFTER INSERT ON client_settings
WHEN json_extract(NEW.settings_json, '$.openaiResponsesRetentionSeconds') IS NOT NULL
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  SELECT 'responses', candidate.key_id, 0
  FROM (
    SELECT api_key_id AS key_id FROM responses_items
    UNION
    SELECT api_key_id AS key_id FROM responses_snapshots
  ) AS candidate
  LEFT JOIN api_keys ON api_keys.id = candidate.key_id
  WHERE NEW.scope = 'global'
     OR (NEW.scope = 'key' AND candidate.key_id = NEW.scope_id)
     OR (NEW.scope = 'user' AND CAST(api_keys.user_id AS TEXT) = NEW.scope_id)
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = 0,
    revision = expiration_sweeps.revision + 1;
END;

CREATE TRIGGER client_settings_schedule_responses_expiration_update
AFTER UPDATE OF settings_json ON client_settings
WHEN json_extract(OLD.settings_json, '$.openaiResponsesRetentionSeconds')
  IS NOT json_extract(NEW.settings_json, '$.openaiResponsesRetentionSeconds')
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  SELECT 'responses', candidate.key_id, 0
  FROM (
    SELECT api_key_id AS key_id FROM responses_items
    UNION
    SELECT api_key_id AS key_id FROM responses_snapshots
  ) AS candidate
  LEFT JOIN api_keys ON api_keys.id = candidate.key_id
  WHERE NEW.scope = 'global'
     OR (NEW.scope = 'key' AND candidate.key_id = NEW.scope_id)
     OR (NEW.scope = 'user' AND CAST(api_keys.user_id AS TEXT) = NEW.scope_id)
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = 0,
    revision = expiration_sweeps.revision + 1;
END;

CREATE TRIGGER client_settings_schedule_responses_expiration_delete
AFTER DELETE ON client_settings
WHEN json_extract(OLD.settings_json, '$.openaiResponsesRetentionSeconds') IS NOT NULL
BEGIN
  INSERT INTO expiration_sweeps (domain, key_id, due_at)
  SELECT 'responses', candidate.key_id, 0
  FROM (
    SELECT api_key_id AS key_id FROM responses_items
    UNION
    SELECT api_key_id AS key_id FROM responses_snapshots
  ) AS candidate
  LEFT JOIN api_keys ON api_keys.id = candidate.key_id
  WHERE OLD.scope = 'global'
     OR (OLD.scope = 'key' AND candidate.key_id = OLD.scope_id)
     OR (OLD.scope = 'user' AND CAST(api_keys.user_id AS TEXT) = OLD.scope_id)
  ON CONFLICT (domain, key_id) DO UPDATE SET
    due_at = 0,
    revision = expiration_sweeps.revision + 1;
END;

-- ===== 0112_responses_item_blobs.sql (verbatim unless noted) =====
CREATE TABLE responses_item_blobs (
  api_key_id TEXT NOT NULL,
  item_id    TEXT NOT NULL,
  blob_index INTEGER NOT NULL,
  file_key   TEXT NOT NULL UNIQUE,
  PRIMARY KEY (api_key_id, item_id, blob_index),
  CHECK (length(api_key_id) > 0),
  CHECK (length(item_id) > 0),
  CHECK (blob_index >= 0),
  CHECK (length(file_key) > 0)
) WITHOUT ROWID;

CREATE TRIGGER responses_item_blobs_validate_insert
BEFORE INSERT ON responses_item_blobs
BEGIN
  SELECT RAISE(ABORT, 'Responses item blob file was not staged for this item')
  WHERE NOT EXISTS (
    SELECT 1 FROM spilled_files
    WHERE file_key = NEW.file_key
      AND owner_kind = 'responses-item-blob'
      AND owner_key = json_array(NEW.api_key_id, NEW.item_id, NEW.blob_index)
      AND state = 'staged'
      AND claim_token IS NULL
  );
END;

CREATE TRIGGER responses_item_blobs_adopt_insert
AFTER INSERT ON responses_item_blobs
BEGIN
  UPDATE spilled_files
  SET state = 'owned', collect_after = NULL
  WHERE file_key = NEW.file_key
    AND owner_kind = 'responses-item-blob'
    AND owner_key = json_array(NEW.api_key_id, NEW.item_id, NEW.blob_index)
    AND state = 'staged'
    AND claim_token IS NULL;
END;

CREATE TRIGGER responses_item_blobs_validate_delete
BEFORE DELETE ON responses_item_blobs
BEGIN
  SELECT RAISE(ABORT, 'Owned Responses item blob file is missing')
  WHERE NOT EXISTS (
    SELECT 1 FROM spilled_files
    WHERE file_key = OLD.file_key
      AND owner_kind = 'responses-item-blob'
      AND owner_key = json_array(OLD.api_key_id, OLD.item_id, OLD.blob_index)
      AND state = 'owned'
  );
END;

CREATE TRIGGER responses_item_blobs_retire_delete
AFTER DELETE ON responses_item_blobs
BEGIN
  UPDATE spilled_files
  SET state = 'retired', collect_after = 0
  WHERE file_key = OLD.file_key AND state = 'owned';
END;

CREATE TRIGGER responses_items_delete_blobs
AFTER DELETE ON responses_items
BEGIN
  DELETE FROM responses_item_blobs
  WHERE api_key_id = OLD.api_key_id AND item_id = OLD.id;
END;

CREATE TRIGGER responses_items_replace_blobs
AFTER UPDATE OF payload_json, payload_hash ON responses_items
WHEN OLD.payload_json IS NOT NEW.payload_json OR OLD.payload_hash IS NOT NEW.payload_hash
BEGIN
  DELETE FROM responses_item_blobs
  WHERE api_key_id = OLD.api_key_id AND item_id = OLD.id;
END;


-- Record every corpus migration the bridge subsumes as applied.
INSERT OR IGNORE INTO _migrations (name) VALUES ('0098_chatgpt_provider.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0099_kimi_code_provider.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0100_custom_protocol_auth.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0101_proxy_backoff_references.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0102_upstream_models_table.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0103_rename_upstream_kind_and_search_backend.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0104_drop_vendor_kimi_flag.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0105_drop_upstream_kind_check.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0106_drop_usage_model_key.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0107_rename_custom_tool_shim_flag.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0108_api_key_enabled.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0109_upstream_options.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0110_upstream_responses_state.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0111_client_settings.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0112_responses_item_blobs.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0113_responses_upstream_links.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0114_drop_responses_upstream_links.sql');
INSERT OR IGNORE INTO _migrations (name) VALUES ('0115_upstream_model_filter_mode.sql');
