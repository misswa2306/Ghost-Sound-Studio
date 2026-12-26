import { z } from 'zod';

const optionalPostgresUrl = z.preprocess(
  (value) => typeof value === 'string' && value.trim() === '' ? undefined : value,
  z.string().trim().url().refine(
    (value) => /^postgres(?:ql)?:\/\//i.test(value),
    'Une URL PostgreSQL est requise.'
  ).optional()
);

const envSchema = z.object({
  DATABASE_URL: optionalPostgresUrl,
  DATABASE_URL_UNPOOLED: optionalPostgresUrl,
  DATABASE_PATH: z.string().trim().min(1).default('./data/auth.sqlite'),
  ADMIN_EMAILS: z.string().trim().default(''),
  AUTH_SECRET: z.string().min(32),
  GOOGLE_CALENDAR_ID: z.string().trim().default(''),
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().trim().default(''),
  GOOGLE_PRIVATE_KEY: z.string().trim().default(''),
  SMTP_HOST: z.string().trim().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  SMTP_USER: z.string().trim().default(''),
  SMTP_PASSWORD: z.string().default(''),
  MAIL_FROM: z.string().trim().default(''),
  STUDIO_EMAIL: z.string().trim().default(''),
  SITE_URL: z.string().trim().default(''),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  TRUST_PROXY: z.enum(['0', '1']).default('0')
});

export function readConfig(environment = process.env) {
  const parsed = envSchema.safeParse(environment);
  if (!parsed.success) {
    const invalidKeys = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Configuration invalide. Vérifie les variables d’environnement : ${invalidKeys}`);
  }

  const { NODE_ENV } = parsed.data;
  if (NODE_ENV === 'production' && !parsed.data.DATABASE_URL) {
    throw new Error('DATABASE_URL est requis en production; SQLite est réservé au développement local.');
  }

  if (Buffer.byteLength(parsed.data.AUTH_SECRET, 'utf8') < 32) {
    throw new Error('AUTH_SECRET doit contenir au moins 32 octets.');
  }

  const googleCalendarCredentials = [
    parsed.data.GOOGLE_CALENDAR_ID,
    parsed.data.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    parsed.data.GOOGLE_PRIVATE_KEY
  ];
  const googleCalendarEnabled = googleCalendarCredentials.every(Boolean);

  const mailSettings = [parsed.data.SMTP_HOST, parsed.data.SMTP_USER, parsed.data.SMTP_PASSWORD];
  const mailEnabled = mailSettings.every(Boolean);
  const defaultSiteUrl = NODE_ENV === 'production'
    ? 'https://ghost-sound-studio.vercel.app'
    : `http://localhost:${parsed.data.PORT}`;

  return {
    ...parsed.data,
    mailEnabled,
    mailConfigurationIncomplete: mailSettings.some(Boolean) && !mailEnabled,
    siteUrl: (parsed.data.SITE_URL || defaultSiteUrl).replace(/\/+$/, ''),
    googleCalendarEnabled,
    googleCalendarConfigurationIncomplete: googleCalendarCredentials.some(Boolean) && !googleCalendarEnabled,
    adminEmails: parsed.data.ADMIN_EMAILS.split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
    isProduction: parsed.data.NODE_ENV === 'production',
    trustProxy: parsed.data.TRUST_PROXY === '1'
  };
}
