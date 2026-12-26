import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import argon2 from 'argon2';
import sharp from 'sharp';
import { AuthService } from '../src/auth-service.mjs';
import { createSqliteDatabase } from '../src/database.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function createAuthFixture({ adminEmails = [] } = {}) {
  const nativeDatabase = new Database(':memory:');
  nativeDatabase.pragma('foreign_keys = ON');
  const database = createSqliteDatabase(nativeDatabase);
  await database.exec(await readFile(path.join(projectRoot, 'db', 'migrations', '001-auth.sql'), 'utf8'));
  return {
    database,
    service: new AuthService({
      database,
      secret: 'test-secret-for-authentication-123456',
      adminEmails
    }),
    async cleanup() {
      await database.close();
    }
  };
}

test('registers a verified account and creates an authenticated session immediately', async () => {
  const fixture = await createAuthFixture();
  try {
    const result = await fixture.service.register({
      email: 'NewArtist@example.com',
      password: 'secure-password',
      confirmPassword: 'secure-password'
    }, '127.0.0.1');

    assert.equal(result.ok, true);
    assert.equal(result.user.email, 'newartist@example.com');
    assert.equal(result.user.emailVerified, true);
    assert.ok(result.sessionToken);
    assert.equal((await fixture.service.getSession(result.sessionToken)).id, result.user.id);
  } finally {
    await fixture.cleanup();
  }
});

test('prevents self-registration with an allowlisted admin email', async () => {
  const fixture = await createAuthFixture({ adminEmails: ['admin@example.com'] });
  try {
    await assert.rejects(
      () => fixture.service.register({
        email: 'admin@example.com',
        password: 'secure-password',
        confirmPassword: 'secure-password'
      }, '127.0.0.1'),
      { code: 'admin_registration_restricted' }
    );
  } finally {
    await fixture.cleanup();
  }
});

test('allows login for legacy accounts that were not verified by the removed email flow', async () => {
  const fixture = await createAuthFixture();
  try {
    const passwordHash = await argon2.hash('secure-password', { type: argon2.argon2id });
    await fixture.database.run(`
      INSERT INTO users (id, email, password_hash, email_verified, created_at)
      VALUES ('legacy-artist', 'legacy@example.com', ?, 0, ?)
    `, passwordHash, Date.now());

    const result = await fixture.service.login({
      email: 'legacy@example.com',
      password: 'secure-password'
    }, '127.0.0.1');

    assert.equal(result.user.emailVerified, false);
    assert.equal((await fixture.service.getSession(result.sessionToken)).id, 'legacy-artist');
  } finally {
    await fixture.cleanup();
  }
});

test('migration verifies existing users and removes the old verification-code table', async () => {
  const fixture = await createAuthFixture();
  try {
    await fixture.database.exec(`
      CREATE TABLE email_otps (id TEXT PRIMARY KEY);
      INSERT INTO users (id, email, password_hash, email_verified, created_at)
      VALUES ('legacy-artist', 'legacy@example.com', 'test-hash', 0, 1);
    `);
    await fixture.database.exec(await readFile(
      path.join(projectRoot, 'db', 'migrations', '004-remove-email-verification-codes.sql'),
      'utf8'
    ));

    assert.equal(
      (await fixture.database.get('SELECT email_verified FROM users WHERE id = ?', 'legacy-artist')).email_verified,
      1
    );
    assert.equal(
      await fixture.database.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'email_otps'"),
      undefined
    );
  } finally {
    await fixture.cleanup();
  }
});

test('updates an existing artist profile name, phone, preferences, and avatar choice', async () => {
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
      secret: 'test-secret-for-profile-updates-123456'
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
  }
});

test('updates only the saved avatar when a predefined avatar is chosen', async () => {
  const fixture = await createAuthFixture();
  try {
    await fixture.database.run(`
      INSERT INTO users (id, email, password_hash, email_verified, display_name, artist_name, created_at)
      VALUES ('artist-avatar-choice', 'avatar-choice@example.com', 'test-hash', 1, 'Keep Name', 'Keep Artist', ?)
    `, Date.now());

    const result = await fixture.service.updateAvatar('artist-avatar-choice', { avatarChoice: 'spark' });

    assert.equal(result.user.avatarUrl, '/avatars/spark.svg');
    assert.equal(result.user.displayName, 'Keep Name');
    assert.equal(result.user.artistName, 'Keep Artist');
    assert.equal(result.user.profileSetupCompleted, false);
  } finally {
    await fixture.cleanup();
  }
});

test('changes password only after verifying the current password', async () => {
  const fixture = await createAuthFixture();
  try {
    const passwordHash = await argon2.hash('current-password', { type: argon2.argon2id });
    await fixture.database.run(`
      INSERT INTO users (id, email, password_hash, email_verified, created_at)
      VALUES ('artist-password', 'password@example.com', ?, 1, ?)
    `, passwordHash, Date.now());

    await assert.rejects(
      () => fixture.service.changePassword('artist-password', {
        currentPassword: 'wrong-password',
        newPassword: 'new-secure-password',
        confirmNewPassword: 'new-secure-password'
      }, '127.0.0.1'),
      { code: 'invalid_current_password' }
    );
    await fixture.service.changePassword('artist-password', {
      currentPassword: 'current-password',
      newPassword: 'new-secure-password',
      confirmNewPassword: 'new-secure-password'
    }, '127.0.0.1');

    await assert.rejects(
      () => fixture.service.login({ email: 'password@example.com', password: 'current-password' }, '127.0.0.2'),
      { code: 'invalid_credentials' }
    );
    assert.equal(
      (await fixture.service.login({ email: 'password@example.com', password: 'new-secure-password' }, '127.0.0.2')).user.id,
      'artist-password'
    );
  } finally {
    await fixture.cleanup();
  }
});

test('stores compressed avatar data in the profile without writing local files', async () => {
  const uploadsRoot = await mkdtemp(path.join(os.tmpdir(), 'gss-profile-upload-test-'));
  const nativeDatabase = new Database(':memory:');
  nativeDatabase.pragma('foreign_keys = ON');
  const database = createSqliteDatabase(nativeDatabase);
  try {
    await database.exec(await readFile(path.join(projectRoot, 'db', 'migrations', '001-auth.sql'), 'utf8'));
    await database.run(`
      INSERT INTO users (id, email, password_hash, email_verified, created_at)
      VALUES ('artist-upload', 'upload@example.com', 'test-hash', 1, ?)
    `, Date.now());
    const service = new AuthService({
      database,
      secret: 'test-secret-for-profile-upload-123456',
      uploadsRoot
    });
    const image = await sharp({
      create: { width: 600, height: 400, channels: 3, background: '#6750a4' }
    }).png().toBuffer();
    const result = await service.setupProfile('artist-upload', {
      displayName: 'Upload Artist',
      artistName: 'Upload Artist',
      preferences: '[]'
    }, { buffer: image });

    assert.match(result.user.avatarUrl, /^data:image\/webp;base64,/);
    const storedImage = Buffer.from(result.user.avatarUrl.split(',')[1], 'base64');
    assert.equal((await sharp(storedImage).metadata()).format, 'webp');
    assert.ok(storedImage.length < 500 * 1024);
    await assert.rejects(readdir(path.join(uploadsRoot, 'avatars')), { code: 'ENOENT' });
  } finally {
    await database.close();
    await rm(uploadsRoot, { recursive: true, force: true });
  }
});
