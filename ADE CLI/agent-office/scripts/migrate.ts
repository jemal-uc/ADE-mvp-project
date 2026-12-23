/**
 * Script to execute JSON-to-SQLite migration with full verification and reporting.
 */
import { AppDatabase } from '../server/src/db/database.js';
import { JsonToSqliteMigrator } from '../server/src/db/migrator.js';

async function main() {
  console.log('=== ADE HEADQUARTERS PHASE 5 MIGRATION ===');
  const db = new AppDatabase();
  const migrator = new JsonToSqliteMigrator(db);

  console.log('[1/4] Running Dry Run...');
  const dryReport = migrator.migrate({ dryRun: true });
  console.log('Dry Run Success:', dryReport.success);
  console.log('Dry Run Reconciliation:\n', JSON.stringify(dryReport.reconciliation, null, 2));

  if (!dryReport.success && dryReport.errors.length > 0) {
    console.error('Dry Run encountered errors:', dryReport.errors);
    process.exit(1);
  }

  console.log('[2/4] Running Transactional Migration...');
  const realReport = migrator.migrate({ dryRun: false });
  console.log('Migration Success:', realReport.success);
  console.log('Backup Path:', realReport.backupPath);
  console.log('Migration Reconciliation:\n', JSON.stringify(realReport.reconciliation, null, 2));

  if (!realReport.success) {
    console.error('Migration failed with errors:', realReport.errors);
    process.exit(1);
  }

  console.log('[3/4] Performing Integrity Check...');
  const integrity = db.checkIntegrity();
  console.log('PRAGMA integrity_check result:', integrity);
  if (!integrity.ok) {
    console.error('Integrity check failed!');
    process.exit(1);
  }

  console.log('[4/4] Verifying Database Stats & Hot Backup...');
  const stats = db.getStats();
  console.log('Database Stats:\n', JSON.stringify(stats, null, 2));

  const backupPath = db.backup();
  console.log('Hot Backup Created at:', backupPath);

  db.close();
  console.log('=== MIGRATION COMPLETED SUCCESSFULLY ===');
}

main().catch((err) => {
  console.error('Fatal migration error:', err);
  process.exit(1);
});
