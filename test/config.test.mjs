import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../src/config.mjs';

const developmentEnvironment = {
  AUTH_SECRET: 'local-test-secret-that-is-long-enough-123456',
  NODE_ENV: 'development'
};

test('local configuration defaults to SQLite without email service settings', () => {
  const config = readConfig(developmentEnvironment);

  assert.equal(config.DATABASE_URL, undefined);
  assert.equal('RESEND_API_KEY' in config, false);
  assert.equal('RESEND_FROM_EMAIL' in config, false);
  assert.equal('DEV_OTP_CONSOLE' in config, false);
});

test('DATABASE_URL selects the configured PostgreSQL backend', () => {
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

test('Google Calendar is disabled unless all service-account settings are configured', () => {
  const config = readConfig(developmentEnvironment);
  assert.equal(config.googleCalendarEnabled, false);
  assert.equal(config.googleCalendarConfigurationIncomplete, false);
  assert.equal(config.GOOGLE_CALENDAR_ID, '');
});

test('partial Google Calendar settings do not prevent local startup', () => {
  const config = readConfig({
    ...developmentEnvironment,
    GOOGLE_CALENDAR_ID: 'studio-calendar@example.com'
  });
  assert.equal(config.googleCalendarEnabled, false);
  assert.equal(config.googleCalendarConfigurationIncomplete, true);
});

test('admin allowlist emails are normalized on the server', () => {
  const config = readConfig({
    ...developmentEnvironment,
    ADMIN_EMAILS: ' Admin@Example.com, ops@example.com '
  });

  assert.deepEqual(config.adminEmails, ['admin@example.com', 'ops@example.com']);
});

test('production requires PostgreSQL but no email delivery credentials', () => {
  const config = readConfig({
    AUTH_SECRET: 'local-test-secret-that-is-long-enough-123456',
    DATABASE_URL: 'postgresql://gss:test@localhost:5432/gss',
    NODE_ENV: 'production'
  });

  assert.equal(config.isProduction, true);
});

test('production still requires PostgreSQL', () => {
  assert.throws(
    () => readConfig({
      AUTH_SECRET: 'local-test-secret-that-is-long-enough-123456',
      NODE_ENV: 'production'
    }),
    /DATABASE_URL est requis en production/
  );
});
