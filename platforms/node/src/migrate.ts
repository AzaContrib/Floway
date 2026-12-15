import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { forkBridgeSql, migrationsDir } from '@floway-dev/gateway-repo/migrations-dir';
import type { SqlDatabase } from '@floway-dev/platform';

const DEFAULT_MIGRATIONS_DIR = fileURLToPath(migrationsDir);

// Migration names that exist only in the pre-rebase fork corpus. A database
// carrying any of them was created by the fork schema (provider kinds
// cmdcode/opencode, models_cache_json, ...), which the upstream corpus at the
// same numbers cannot apply on top of: enumerate-kind CHECK rebuilds reject
// fork rows and later rebuilds would drop the fork whitelist columns. Such
// databases run `fork-bridge.sql` first, which transforms the schema to the
// post-0114 shape and records migrations 0098-0115 as applied; the normal
// pending-file loop then applies only genuinely future migrations.
const FORK_ONLY_MIGRATIONS = new Set([
  '0098_upstream_model_filter_mode.sql',
  '0099_cmdcode_provider.sql',
  '0100_repair_stringified_upstream_models.sql',
  '0101_opencode_provider.sql',
]);

// Applies every pending migration, recording each one's name in a
// `_migrations` table so reruns are no-ops. Each file's full contents go
// through SqlDatabase.exec() rather than a hand-rolled statement split,
// because the migration corpus contains:
//   * trailing comment-only chunks that a `;` split turns into empty
//     statements, which `prepare()` rejects with "statement has been
//     finalized";
//   * `CREATE TRIGGER ... BEGIN ... END;` blocks whose embedded `;` characters
//     are part of the trigger body, which a regex split cannot honour.
// `exec()` is sqlite's native multi-statement entry point — the same one D1
// uses to apply migrations server-side.
//
// We bracket each file with our own BEGIN/COMMIT so a mid-file failure rolls
// the whole file back; without that bracket, the partial DDL from earlier
// statements would persist after a later one threw.
export const applyMigrations = async (db: SqlDatabase, dir: string = DEFAULT_MIGRATIONS_DIR): Promise<void> => {
  await db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY)');

  const readApplied = async (): Promise<Set<string>> => {
    const appliedRows = await db.prepare('SELECT name FROM _migrations').all<{ name: string }>();
    return new Set(appliedRows.results.map(r => r.name));
  };
  let applied = await readApplied();

  if ([...applied].some(name => FORK_ONLY_MIGRATIONS.has(name))) {
    const upstreamsCols = await db.prepare('PRAGMA table_info(upstreams)').all<{ name: string }>();
    if (upstreamsCols.results.some(col => col.name === 'models_cache_json')) {
      const bridgeSql = await readFile(fileURLToPath(forkBridgeSql), 'utf8');
      await db.exec('BEGIN');
      try {
        await db.exec(bridgeSql);
        await db.exec('COMMIT');
      } catch (e) {
        try { await db.exec('ROLLBACK'); } catch { /* txn already auto-rolled-back */ }
        throw e;
      }
      applied = await readApplied();
    }
  }

  const files = (await readdir(dir)).filter(f => f.endsWith('.sql')).toSorted();
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(join(dir, file), 'utf8');

    await db.exec('BEGIN');
    try {
      await db.exec(sql);
      await db.prepare('INSERT INTO _migrations (name) VALUES (?)').bind(file).run();
      await db.exec('COMMIT');
    } catch (e) {
      // SQLite auto-rolls-back on hard errors (SQLITE_FULL, SQLITE_IOERR,
      // …) — the explicit ROLLBACK then throws "no transaction is active"
      // and would shadow the real DDL/IO failure in the operator's logs.
      // Swallow it so the genuine cause survives.
      try { await db.exec('ROLLBACK'); } catch { /* txn already auto-rolled-back */ }
      throw e;
    }
  }
};
