import 'dotenv/config';
import { Pool, types } from 'pg';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const postgresMigrations = [
  '001-auth.sql',
  '002-bookings.sql',
  '003-booking-workflow.sql',
  '004-remove-email-verification-codes.sql',
  '005-booking-google-calendar.sql'
];

export function resolveProjectPath(inputPath) {
  return path.isAbsolute(inputPath) ? inputPath : path.resolve(projectRoot, inputPath);
}

function createSqliteFacade(nativeDatabase, serialize = (operation) => Promise.resolve().then(operation)) {
  return {
    dialect: 'sqlite',
    get(sql, ...params) {
      return serialize(() => nativeDatabase.prepare(sql).get(...params));
    },
    all(sql, ...params) {
      return serialize(() => nativeDatabase.prepare(sql).all(...params));
    },
    run(sql, ...params) {
      return serialize(() => nativeDatabase.prepare(sql).run(...params));
    },
    exec(sql) {
      return serialize(() => nativeDatabase.exec(sql));
    }
  };
}

export function createSqliteDatabase(nativeDatabase) {
  let queue = Promise.resolve();
  const serialize = (operation) => {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  };
  const database = createSqliteFacade(nativeDatabase, serialize);
  database.transaction = (callback) => serialize(async () => {
    nativeDatabase.exec('BEGIN IMMEDIATE');
    const transaction = createSqliteFacade(nativeDatabase);
    try {
      const result = await callback(transaction);
      nativeDatabase.exec('COMMIT');
      return result;
    } catch (error) {
      nativeDatabase.exec('ROLLBACK');
      throw error;
    }
  });
  database.close = () => serialize(() => nativeDatabase.close());
  return database;
}

function postgresPlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

function createPostgresFacade(connection, release = () => {}) {
  return {
    dialect: 'postgres',
    async get(sql, ...params) {
      const result = await connection.query(postgresPlaceholders(sql), params);
      return result.rows[0];
    },
    async all(sql, ...params) {
      const result = await connection.query(postgresPlaceholders(sql), params);
      return result.rows;
    },
    async run(sql, ...params) {
      const result = await connection.query(postgresPlaceholders(sql), params);
      return { changes: result.rowCount };
    },
    async exec(sql) {
      return connection.query(sql);
    },
    async transaction(callback) {
      const client = await connection.connect();
      try {
        await client.query('BEGIN');
        const transaction = createPostgresFacade({
          query: (...args) => client.query(...args)
        });
        const result = await callback(transaction);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    close: release
  };
}

export function createPostgresDatabase(connectionString, createPool = (options) => new Pool(options)) {
  const pool = createPool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 10_000,
    types: {
      getTypeParser(oid, format) {
        return oid === 20 ? Number : types.getTypeParser(oid, format);
      }
    }
  });
  pool.on('error', (error) => console.error('Erreur de connexion PostgreSQL :', error));
  return createPostgresFacade(pool, () => pool.end());
}

async function migratePostgres(database) {
  await database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY NOT NULL,
      applied_at BIGINT NOT NULL
    )
  `);
  for (const migrationName of postgresMigrations) {
    const applied = await database.get(
      'SELECT 1 FROM schema_migrations WHERE version = ?',
      migrationName
    );
    if (applied) continue;

    const migrationPath = path.join(projectRoot, 'db', 'migrations', 'postgres', migrationName);
    const migration = readFileSync(migrationPath, 'utf8');
    await database.transaction(async (transaction) => {
      await transaction.exec(migration);
      await transaction.run(
        'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?) ON CONFLICT(version) DO NOTHING',
        migrationName,
        Date.now()
      );
    });
  }
}

export async function migratePostgresDatabase(config = readConfig(), createDatabase = createPostgresDatabase) {
  const migrationUrl = config.DATABASE_URL_UNPOOLED || config.DATABASE_URL;
  if (!migrationUrl) {
    throw new Error('Configure DATABASE_URL_UNPOOLED (ou une DATABASE_URL directe) pour appliquer les migrations PostgreSQL.');
  }
  if (new URL(migrationUrl).hostname.includes('-pooler')) {
    throw new Error('Les migrations PostgreSQL exigent une connexion directe, sans suffixe -pooler.');
  }

  const database = createDatabase(migrationUrl);
  try {
    await migratePostgres(database);
  } finally {
    await database.close();
  }
}

export async function openDatabase(config = readConfig(), createDatabase = createPostgresDatabase) {
  if (config.DATABASE_URL) {
    return createDatabase(config.DATABASE_URL);
  }

  const databasePath = resolveProjectPath(config.DATABASE_PATH);
  mkdirSync(path.dirname(databasePath), { recursive: true });

  const { default: Database } = await import('better-sqlite3');
  const nativeDatabase = new Database(databasePath);
  nativeDatabase.pragma('journal_mode = WAL');
  nativeDatabase.pragma('foreign_keys = ON');
  nativeDatabase.pragma('busy_timeout = 5000');

  for (const migrationName of ['001-auth.sql', '002-bookings.sql']) {
    const migrationPath = path.join(projectRoot, 'db', 'migrations', migrationName);
    nativeDatabase.exec(readFileSync(migrationPath, 'utf8'));
  }
  const workflowMigration = path.join(projectRoot, 'db', 'migrations', '003-booking-workflow.sql');
  if (!nativeDatabase.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'booking_status_logs'").get()) {
    nativeDatabase.transaction(() => {
      nativeDatabase.exec(readFileSync(workflowMigration, 'utf8'));
    }).immediate();
  }
  const verificationCodesMigration = path.join(
    projectRoot,
    'db',
    'migrations',
    '004-remove-email-verification-codes.sql'
  );
  nativeDatabase.exec(readFileSync(verificationCodesMigration, 'utf8'));
  const bookingColumns = nativeDatabase.prepare('PRAGMA table_info(bookings)').all();
  if (!bookingColumns.some((column) => column.name === 'google_event_id')) {
    const googleCalendarMigration = path.join(
      projectRoot,
      'db',
      'migrations',
      '005-booking-google-calendar.sql'
    );
    nativeDatabase.exec(readFileSync(googleCalendarMigration, 'utf8'));
  }
  return createSqliteDatabase(nativeDatabase);
}

export { projectRoot };
