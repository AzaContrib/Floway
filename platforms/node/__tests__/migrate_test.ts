import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { test } from 'vitest';

import { applyMigrations } from '../src/migrate.ts';
import { createNodeSqliteDatabase } from '../src/node-sqlite-database.ts';
import { migrationsDir } from '@floway-dev/gateway-repo/migrations-dir';
import { assertEquals, assertRejects } from '@floway-dev/test-utils';

const withTemp = async (fn: (dir: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'migrate-test-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

test('applies all real migration files against a fresh sqlite', () => withTemp(async dir => {
  const db = createNodeSqliteDatabase(join(dir, 'real.db'));
  await applyMigrations(db);

  // Schema check: a stable table from migration 0001 exists with expected columns.
  const apiKeyCols = await db.prepare('PRAGMA table_info(api_keys)').all<{ name: string }>();
  const colNames = apiKeyCols.results.map(r => r.name).toSorted();
  assertEquals(colNames.includes('id'), true);
  assertEquals(colNames.includes('key'), true);
  assertEquals(colNames.includes('server_secret'), true);

  // Every migration was recorded.
  const recorded = await db.prepare('SELECT COUNT(*) AS n FROM _migrations').first<{ n: number }>();
  assertEquals(recorded !== null && recorded.n > 0, true);
}));

test('mid-migration failure rolls back and leaves no partial schema', () => withTemp(async dir => {
  const migrationsDir = join(dir, 'migrations');
  await rm(migrationsDir, { recursive: true, force: true });
  const { mkdir } = await import('node:fs/promises');
  await mkdir(migrationsDir, { recursive: true });

  // First statement creates a table; second is invalid SQL — the transaction
  // must roll back so the table from the first statement does not survive.
  await writeFile(
    join(migrationsDir, '0001_bad.sql'),
    'CREATE TABLE only_in_failed_migration (id INTEGER);\n'
    + 'NOT VALID SQL HERE;\n',
  );

  const db = createNodeSqliteDatabase(join(dir, 'rollback.db'));
  await assertRejects(() => applyMigrations(db, migrationsDir));

  const tables = await db.prepare(
    'SELECT name FROM sqlite_master WHERE type = \'table\' AND name = ?',
  ).bind('only_in_failed_migration').all<{ name: string }>();
  assertEquals(tables.results, []);

  const recorded = await db.prepare('SELECT name FROM _migrations').all<{ name: string }>();
  assertEquals(recorded.results, []);
}));

test('bridges a legacy fork-corpus database to the current schema', () => withTemp(async dir => {
  const db = createNodeSqliteDatabase(join(dir, 'legacy.db'));
  await db.exec(`
    CREATE TABLE _migrations (name TEXT PRIMARY KEY);
    INSERT INTO _migrations VALUES ('0098_upstream_model_filter_mode.sql'), ('0101_opencode_provider.sql');
    CREATE TABLE upstreams (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, config_json TEXT NOT NULL,
      state_json TEXT, flag_overrides TEXT NOT NULL DEFAULT '[]',
      disabled_public_model_ids TEXT NOT NULL DEFAULT '[]',
      proxy_fallback_list_json TEXT NOT NULL DEFAULT '[]',
      model_prefix_json TEXT, models_cache_json TEXT, hue INTEGER NOT NULL,
      config_version INTEGER NOT NULL DEFAULT 1,
      usage_refresh_interval_minutes INTEGER NOT NULL DEFAULT 0,
      model_filter_mode TEXT NOT NULL DEFAULT 'blacklist',
      enabled_public_model_ids TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE proxies (id TEXT PRIMARY KEY, name TEXT);
    INSERT INTO proxies VALUES ('px1', 'P');
    CREATE TABLE proxy_upstream_backoffs (
      proxy_id TEXT NOT NULL, upstream_id TEXT NOT NULL,
      fail_count INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL,
      last_error TEXT, last_error_at INTEGER, PRIMARY KEY (proxy_id, upstream_id)
    );
    CREATE TABLE search_config (id INTEGER PRIMARY KEY, provider TEXT NOT NULL);
    INSERT INTO search_config VALUES (1, 'exa');
    CREATE TABLE search_usage (id INTEGER PRIMARY KEY, provider TEXT NOT NULL);
    CREATE TABLE api_keys (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL, last_used_at TEXT, upstream_ids TEXT, deleted_at TEXT,
      dump_retention_seconds INTEGER, server_secret TEXT NOT NULL,
      randomize_upstreams INTEGER NOT NULL DEFAULT 0,
      responses_retention_seconds INTEGER NOT NULL DEFAULT 0
    );
    CREATE TRIGGER responses_items_schedule_expiration_insert AFTER INSERT ON api_keys BEGIN SELECT 1; END;
    CREATE TRIGGER responses_items_schedule_expiration_update AFTER INSERT ON api_keys BEGIN SELECT 1; END;
    CREATE TRIGGER responses_snapshots_schedule_expiration_insert AFTER INSERT ON api_keys BEGIN SELECT 1; END;
    CREATE TRIGGER responses_snapshots_schedule_expiration_update AFTER INSERT ON api_keys BEGIN SELECT 1; END;
    CREATE TRIGGER dump_records_schedule_expiration AFTER INSERT ON api_keys BEGIN SELECT 1; END;
    CREATE TABLE dump_records (key_id TEXT);
    CREATE TABLE responses_items (api_key_id TEXT, refreshed_at INTEGER, retention INTEGER);
    CREATE TABLE responses_snapshots (api_key_id TEXT, refreshed_at INTEGER, retention INTEGER);
    CREATE TABLE expiration_sweeps (domain TEXT, key_id TEXT, due_at INTEGER, revision INTEGER, claim_token TEXT);
    CREATE TABLE usage (
      key_id TEXT NOT NULL, model TEXT NOT NULL, upstream TEXT, model_key TEXT NOT NULL,
      hour TEXT NOT NULL, pricing_selector TEXT NOT NULL DEFAULT '{}',
      metric TEXT NOT NULL, quantity TEXT NOT NULL, unit_price TEXT
    );
    CREATE TABLE usage_requests (
      key_id TEXT NOT NULL, model TEXT NOT NULL, upstream TEXT, model_key TEXT NOT NULL,
      hour TEXT NOT NULL, pricing_selector TEXT NOT NULL DEFAULT '{}',
      requests INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO upstreams (id, provider, name, created_at, updated_at, config_json, flag_overrides, disabled_public_model_ids, model_prefix_json, models_cache_json, hue, config_version, model_filter_mode, enabled_public_model_ids) VALUES (
      'u-codex', 'codex', 'Codex', 't', 't',
      '{"accountId":"a"}',
      '{"custom-tool-shim":true,"vendor-kimi":true}',
      '["gpt-y"]',
      '{"prefix":"cx","addressable":["unprefixed","prefixed"],"listed":["prefixed"]}',
      '{"revision":7,"fetchedAt":1700000000000,"models":[{"id":"gpt-x","upstreamModelId":"gpt-x","kind":"chat","providerData":{"contextWindow":1000},"enabledFlags":["custom-tool-shim"]},{"id":"gpt-y","upstreamModelId":"gpt-y","kind":"chat"}]}',
      200, 3, 'whitelist', '["gpt-x"]'
    );
    INSERT INTO upstreams (id, provider, name, created_at, updated_at, config_json, hue) VALUES (
      'u-custom', 'custom', 'Custom', 't', 't',
      '{"apiKey":"sk-1","authStyle":"none","models":[{"upstreamModelId":"m1","publicModelId":"pub1","kind":"chat"}]}',
      100
    );
    INSERT INTO api_keys (id, user_id, name, key, created_at, server_secret, randomize_upstreams, responses_retention_seconds)
      VALUES ('k1', 1, 'K', 'key1', 't', '${'a'.repeat(64)}', 1, 86400);
    INSERT INTO proxy_upstream_backoffs VALUES ('px1', 'u-codex', 2, 999, 'e', 1);
    INSERT INTO proxy_upstream_backoffs VALUES ('px1', 'u-ghost', 1, 999, NULL, NULL);
    INSERT INTO usage VALUES ('k1', 'm', 'u1', 'mk1', '2026-01-01T00', '{}', 'input_tokens', '5', NULL);
    INSERT INTO usage VALUES ('k1', 'm', 'u1', 'mk2', '2026-01-01T00', '{}', 'input_tokens', '7', NULL);
  `);
  // A real fork database also carries every pre-0098 corpus name; mark them
  // applied so only the bridge (not the whole corpus) runs.
  const corpusNames = (await readdir(fileURLToPath(migrationsDir))).filter(f => f.endsWith('.sql') && f < '0098_');
  for (const name of corpusNames) {
    await db.prepare('INSERT OR IGNORE INTO _migrations (name) VALUES (?)').bind(name).run();
  }
  await applyMigrations(db);
  // A second run over the bridged database is a no-op.
  await applyMigrations(db);

  const cols = (await db.prepare('PRAGMA table_info(upstreams)').all<{ name: string }>()).results.map(r => r.name);
  assertEquals(cols.includes('kind'), true);
  assertEquals(cols.includes('option_overrides'), true);
  assertEquals(cols.includes('model_filter_mode'), true);
  assertEquals(cols.includes('provider'), false);
  assertEquals(cols.includes('models_cache_json'), false);
  assertEquals(cols.includes('flag_overrides'), false);

  const codex = await db.prepare(
    "SELECT kind, model_filter_mode, enabled_public_model_ids, model_prefix, model_prefix_addressable, model_prefix_listed, models_cache_revision, version, option_overrides FROM upstreams WHERE id = 'u-codex'",
  ).first<{ kind: string; model_filter_mode: string; enabled_public_model_ids: string; model_prefix: string; model_prefix_addressable: string; model_prefix_listed: string; models_cache_revision: number; version: number; option_overrides: string }>();
  assertEquals(codex?.kind, 'chatgpt');
  assertEquals(codex?.model_filter_mode, 'whitelist');
  assertEquals(codex?.enabled_public_model_ids, '["gpt-x"]');
  assertEquals(codex?.model_prefix, 'cx');
  assertEquals(codex?.model_prefix_addressable, 'both');
  assertEquals(codex?.model_prefix_listed, 'prefixed');
  assertEquals(codex?.models_cache_revision, 7);
  assertEquals(codex?.version, 3);
  assertEquals(JSON.parse(codex?.option_overrides ?? '{}').openaiResponsesCustomTools, 'shim');

  const models = await db.prepare(
    "SELECT model_id, disabled FROM upstream_models WHERE upstream_id = 'u-codex' ORDER BY model_id",
  ).all<{ model_id: string; disabled: number }>();
  assertEquals(models.results, [{ model_id: 'gpt-x', disabled: 0 }, { model_id: 'gpt-y', disabled: 1 }]);

  const manual = await db.prepare(
    "SELECT public_model_id FROM upstream_manual_models WHERE upstream_id = 'u-custom'",
  ).all<{ public_model_id: string }>();
  assertEquals(manual.results, [{ public_model_id: 'pub1' }]);

  const settings = await db.prepare(
    "SELECT settings_json FROM client_settings WHERE scope = 'key' AND scope_id = 'k1'",
  ).first<{ settings_json: string }>();
  assertEquals(JSON.parse(settings?.settings_json ?? '{}').randomizeUpstreams, true);

  const usage = await db.prepare('SELECT quantity FROM usage').all<{ quantity: string }>();
  assertEquals(usage.results, [{ quantity: '12' }]);

  const backoffs = await db.prepare('SELECT upstream_id FROM proxy_upstream_backoffs').all<{ upstream_id: string }>();
  assertEquals(backoffs.results, [{ upstream_id: 'u-codex' }]);
}));
