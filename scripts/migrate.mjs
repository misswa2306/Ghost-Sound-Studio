import 'dotenv/config';
import { migratePostgresDatabase, openDatabase } from '../src/database.mjs';
import { readConfig } from '../src/config.mjs';

const config = readConfig();
if (config.DATABASE_URL || config.DATABASE_URL_UNPOOLED) {
  await migratePostgresDatabase(config);
  console.log('PostgreSQL schema is ready.');
} else {
  const database = await openDatabase(config);
  await database.close();
  console.log('SQLite schema is ready.');
}
