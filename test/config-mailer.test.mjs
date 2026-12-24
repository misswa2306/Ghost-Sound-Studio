import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../src/config.mjs';
import { createBookingStatusMailer, createMailer } from '../src/mailer.mjs';

const developmentEnvironment = {
  AUTH_SECRET: 'local-test-secret-that-is-long-enough-123456',
  NODE_ENV: 'development'
};

test('development without a Resend key uses terminal OTP mode', () => {
  const config = readConfig(developmentEnvironment);

  assert.equal(config.devOtpConsole, true);
  assert.equal(config.RESEND_FROM_EMAIL, '');
  assert.equal(config.DATABASE_URL, undefined);
});

test('DATABASE_URL selects the configured PostgreSQL backend without requiring a URL locally', () => {
  const config = readConfig({
    ...developmentEnvironment,
    DATABASE_URL: 'postgresql://gss:test@localhost:5432/gss'
  });

  assert.equal(config.DATABASE_URL, 'postgresql://gss:test@localhost:5432/gss');
});

test('blank DATABASE_URL keeps SQLite as the local default', () => {
  const config = readConfig({
    ...developmentEnvironment,
    DATABASE_URL: '  '
  });

  assert.equal(config.DATABASE_URL, undefined);
});

test('admin allowlist emails are normalized on the server', () => {
  const config = readConfig({
    ...developmentEnvironment,
    ADMIN_EMAILS: ' Admin@Example.com, ops@example.com '
  });
  assert.deepEqual(config.adminEmails, ['admin@example.com', 'ops@example.com']);
});

test('development without a Resend sender uses terminal OTP mode', () => {
  const config = readConfig({
    ...developmentEnvironment,
    RESEND_API_KEY: 're_test_key'
  });

  assert.equal(config.devOtpConsole, true);
  assert.equal(config.RESEND_FROM_EMAIL, '');
});

test('development with Resend credentials uses Resend unless console mode is enabled', () => {
  const config = readConfig({
    ...developmentEnvironment,
    RESEND_API_KEY: 're_test_key',
    RESEND_FROM_EMAIL: 'auth@example.com'
  });

  assert.equal(config.devOtpConsole, false);
});

test('missing Resend key logs the OTP locally without using Resend', async () => {
  const messages = [];
  const originalInfo = console.info;
  console.info = (...values) => messages.push(values.join(' '));

  try {
    const config = readConfig(developmentEnvironment);
    await createMailer(config.RESEND_API_KEY, config.RESEND_FROM_EMAIL, {
      devOtpConsole: config.devOtpConsole
    })(
      'artist@example.com',
      '123456'
    );
  } finally {
    console.info = originalInfo;
  }

  assert.match(messages.join('\n'), /artist@example\.com: 123456/);
});

test('DEV_OTP_CONSOLE=1 logs the OTP even when Resend credentials exist', async () => {
  const messages = [];
  const originalInfo = console.info;
  console.info = (...values) => messages.push(values.join(' '));

  try {
    const config = readConfig({
      ...developmentEnvironment,
      RESEND_API_KEY: 're_test_key',
      RESEND_FROM_EMAIL: 'auth@example.com',
      DEV_OTP_CONSOLE: '1'
    });

    await createMailer(config.RESEND_API_KEY, config.RESEND_FROM_EMAIL, {
      devOtpConsole: config.devOtpConsole
    })(
      'artist@example.com',
      '654321'
    );
  } finally {
    console.info = originalInfo;
  }

  assert.match(messages.join('\n'), /artist@example\.com: 654321/);
});

test('development booking notifications use the local email log', async () => {
  const messages = [];
  const originalInfo = console.info;
  console.info = (...values) => messages.push(values.join(' '));
  try {
    await createBookingStatusMailer('', '', { devEmailConsole: true })(
      'artist@example.com',
      { id: 'booking-123' },
      'confirmed'
    );
  } finally {
    console.info = originalInfo;
  }
  assert.match(messages.join('\n'), /\[DEV EMAIL\] artist@example\.com: réservation booking-123/);
});

test('production requires Resend credentials and rejects console OTP', () => {
  assert.throws(
    () => readConfig({
      AUTH_SECRET: 'local-test-secret-that-is-long-enough-123456',
      NODE_ENV: 'production'
    }),
    /RESEND_API_KEY et RESEND_FROM_EMAIL sont requis/
  );
  assert.throws(
    () => readConfig({
      AUTH_SECRET: 'local-test-secret-that-is-long-enough-123456',
      NODE_ENV: 'production',
      RESEND_API_KEY: 're_test_key',
      RESEND_FROM_EMAIL: 'auth@example.com',
      DEV_OTP_CONSOLE: '1'
    }),
    /autorisé uniquement/
  );
});

test('production requires PostgreSQL instead of migrating local SQLite at startup', () => {
  assert.throws(
    () => readConfig({
      AUTH_SECRET: 'local-test-secret-that-is-long-enough-123456',
      NODE_ENV: 'production',
      RESEND_API_KEY: 're_test_key',
      RESEND_FROM_EMAIL: 'auth@example.com'
    }),
    /DATABASE_URL est requis en production/
  );
});
