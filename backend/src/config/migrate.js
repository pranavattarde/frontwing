const { runDatabaseMigrations } = require('../services/migration.service');
const { pool } = require('./db');
runDatabaseMigrations().catch(error => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
