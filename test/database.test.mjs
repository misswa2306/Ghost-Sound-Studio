import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  createPostgresDatabase,
  migratePostgresDatabase,
  openDatabase
} from '../src/database.mjs';
import { readConfig } from '../src/config.mjs';

test('uses SQLite and initializes the existing schema when DATABASE_URL is absent', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gss-database-test-'));
  const database = await openDatabase({
    ...readConfig({ AUTH_SECRET: 'database-test-secret-with-enough-length' }),
    DATABASE_PATH: path.join(directory, 'local.sqlite')
  });
  try {
    assert.equal(database.dialect, 'sqlite');
    assert.ok(await database.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'"));
    assert.ok(await database.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'booking_status_logs'"));
    assert.ok((await database.all('PRAGMA table_info(bookings)')).some((column) => column.name === 'google_event_id'));
  } finally {
    await database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('PostgreSQL adapter parameterizes queries and wraps transactions', async () => {
  const statements = [];
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      return {
        rows: sql.startsWith('SELECT') ? [{ value: params[0] }] : [],
        rowCount: 1
      };
    },
    release() {}
  };
  const pool = {
    on() {},
    async query(sql, params = []) {
      return client.query(sql, params);
    },
    async connect() {
      return client;
    },
    async end() {}
  };
  const database = createPostgresDatabase(
    'postgresql://gss:test@localhost:5432/gss',
    (options) => {
      assert.equal(options.connectionString, 'postgresql://gss:test@localhost:5432/gss');
      return pool;
    }
  );

  assert.equal(database.dialect, 'postgres');
  assert.deepEqual(await database.get('SELECT ? AS value', 'parameter'), { value: 'parameter' });
  await database.transaction(async (transaction) => {
    await transaction.run('UPDATE bookings SET status = ? WHERE id = ?', 'confirmed', 'booking-id');
  });
  await database.close();

  assert.deepEqual(statements, [
    { sql: 'SELECT $1 AS value', params: ['parameter'] },
    { sql: 'BEGIN', params: [] },
    { sql: 'UPDATE bookings SET status = $1 WHERE id = $2', params: ['confirmed', 'booking-id'] },
    { sql: 'COMMIT', params: [] }
  ]);
});

test('opens the PostgreSQL pool without running migrations during application startup', async () => {
  const config = readConfig({
    AUTH_SECRET: 'database-test-secret-with-enough-length',
    DATABASE_URL: 'postgresql://gss:test@ep-example-pooler.us-east-2.aws.neon.tech/gss?sslmode=require'
  });
  let factoryCalls = 0;
  const database = { dialect: 'postgres' };
  const opened = await openDatabase(config, (connectionString) => {
    factoryCalls += 1;
    assert.equal(connectionString, config.DATABASE_URL);
    return database;
  });

  assert.equal(opened, database);
  assert.equal(factoryCalls, 1);
});

test('runs explicit PostgreSQL migrations through DATABASE_URL_UNPOOLED', async () => {
  const config = readConfig({
    AUTH_SECRET: 'database-test-secret-with-enough-length',
    DATABASE_URL: 'postgresql://gss:test@ep-example-pooler.us-east-2.aws.neon.tech/gss?sslmode=require',
    DATABASE_URL_UNPOOLED: 'postgresql://gss:test@ep-example.us-east-2.aws.neon.tech/gss?sslmode=require'
  });
  const appliedVersions = new Set();
  const migrationSql = [];
  let migrationConnectionString;

  await migratePostgresDatabase(config, (connectionString) => {
    migrationConnectionString = connectionString;
    return {
      async exec() {},
      async get(_sql, version) {
        return appliedVersions.has(version) ? { version } : undefined;
      },
      async transaction(callback) {
        await callback({
          async exec(sql) {
            migrationSql.push(sql);
          },
          async run(_sql, version) {
            appliedVersions.add(version);
          }
        });
      },
      async close() {}
    };
  });

  assert.equal(migrationConnectionString, config.DATABASE_URL_UNPOOLED);
  assert.equal(appliedVersions.size, 5);
  assert.equal(migrationSql.length, 5);
  assert.match(migrationSql[0], /CREATE TABLE IF NOT EXISTS users/);
  assert.doesNotMatch(migrationSql[0], /email_otps/);
  assert.match(migrationSql[1], /CREATE TABLE IF NOT EXISTS bookings/);
  assert.match(migrationSql[2], /booking_status_logs/);
  assert.match(migrationSql[3], /UPDATE users SET email_verified = 1/);
  assert.match(migrationSql[3], /DROP TABLE IF EXISTS email_otps/);
  assert.match(migrationSql[4], /ADD COLUMN IF NOT EXISTS google_event_id TEXT/);
});

test('refuses PostgreSQL migrations through a pooled connection', async () => {
  const config = readConfig({
    AUTH_SECRET: 'database-test-secret-with-enough-length',
    DATABASE_URL: 'postgresql://gss:test@ep-example-pooler.us-east-2.aws.neon.tech/gss?sslmode=require'
  });

  await assert.rejects(
    () => migratePostgresDatabase(config, () => assert.fail('must not connect through the pooler')),
    /connexion directe/
  );
});
