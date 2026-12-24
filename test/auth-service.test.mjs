import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { AuthService } from '../src/auth-service.mjs';
import { createSqliteDatabase } from '../src/database.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('updates an existing artist profile name, phone, preferences, and avatar choice', async () => {
  const uploadsRoot = await mkdtemp(path.join(os.tmpdir(), 'gss-profile-test-'));
  const nativeDatabase = new Database(':memory:');
  nativeDatabase.pragma('foreign_keys = ON');
  const database = createSqliteDatabase(nativeDatabase);
  try {
    await database.exec(await readFile(path.join(projectRoot, 'db', 'migrations', '001-auth.sql'), 'utf8'));
    await database.run(`
      INSERT INTO users (id, email, password_hash, email_verified, created_at)
      VALUES ('artist-profile', 'artist@example.com', 'test-hash', 1, ?)
    `, Date.now());
    const service = new AuthService({
      database,
      secret: 'test-secret-for-profile-updates-123456',
      sendOtpEmail: async () => {},
      uploadsRoot
    });

    const updated = await service.setupProfile('artist-profile', {
      displayName: 'Nouveau pseudo',
      artistName: 'Void Artist',
      phone: '555-0101',
      preferences: JSON.stringify(['rec_mix_master']),
      avatarChoice: 'wave'
    });

    assert.equal(updated.user.displayName, 'Nouveau pseudo');
    assert.equal(updated.user.artistName, 'Void Artist');
    assert.equal(updated.user.phone, '555-0101');
    assert.deepEqual(updated.user.preferences, ['rec_mix_master']);
    assert.equal(updated.user.avatarUrl, '/avatars/wave.svg');
    assert.equal(updated.user.profileSetupCompleted, true);
  } finally {
    await database.close();
    await rm(uploadsRoot, { recursive: true, force: true });
  }
});
