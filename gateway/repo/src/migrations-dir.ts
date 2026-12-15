export const migrationsDir = new URL('../migrations/', import.meta.url);

// One-shot transform for databases created by the pre-rebase fork corpus
// (fork-only migration names below). Lives outside `migrations/` so the
// corpus walk never picks it up as a numbered migration.
export const forkBridgeSql = new URL('../bridge/fork-bridge.sql', import.meta.url);
