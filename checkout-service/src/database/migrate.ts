import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { loadConfig } from '../config';

const DIRECTORY = path.resolve(__dirname, '../../migrations');
const LOCK_ID = 727274;

/**
 * Applies the service's own migrations. Laravel still owns the shared tables;
 * these files only add to them. A file that starts with "-- no transaction" is
 * run one statement at a time, which CREATE INDEX CONCURRENTLY needs. An
 * argument limits the run to files with that prefix.
 */
async function migrate(only = '') {
  const client = new Client({ connectionString: loadConfig().databaseUrl });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query('CREATE TABLE IF NOT EXISTS service_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
    const { rows } = await client.query<{ name: string }>('SELECT name FROM service_migrations');
    const applied = new Set(rows.map((row) => row.name));

    for (const name of readdirSync(DIRECTORY).filter((file) => file.startsWith(only) && file.endsWith('.sql')).sort()) {
      if (applied.has(name)) continue;
      const sql = readFileSync(path.join(DIRECTORY, name), 'utf8');
      const record = () => client.query('INSERT INTO service_migrations (name) VALUES ($1)', [name]);
      if (sql.startsWith('-- no transaction')) {
        for (const statement of sql.split(/;\s*$/m).filter((part) => part.trim())) await client.query(statement);
        await record();
      } else {
        await client.query('BEGIN');
        await client.query(sql);
        await record();
        await client.query('COMMIT');
      }
      console.log(`applied ${name}`);
    }
  } finally {
    await client.end();
  }
}

migrate(process.argv[2]).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
