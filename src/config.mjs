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
  RESEND_API_KEY: z.string().trim().default(''),
  RESEND_FROM_EMAIL: z.string().trim().default(''),
  ADMIN_EMAILS: z.string().trim().default(''),
  DEV_OTP_CONSOLE: z.enum(['0', '1']).default('0'),
  AUTH_SECRET: z.string().min(32),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  UPLOAD_DIR: z.string().trim().min(1).default('./uploads'),
  TRUST_PROXY: z.enum(['0', '1']).default('0')
});

export function readConfig(environment = process.env) {
  const parsed = envSchema.safeParse(environment);
  if (!parsed.success) {
    const invalidKeys = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Configuration invalide. Vérifie les variables d’environnement : ${invalidKeys}`);
  }

  const { NODE_ENV, RESEND_API_KEY, RESEND_FROM_EMAIL, DEV_OTP_CONSOLE } = parsed.data;
  if (NODE_ENV !== 'development' && DEV_OTP_CONSOLE === '1') {
    throw new Error('DEV_OTP_CONSOLE=1 est autorisé uniquement avec NODE_ENV=development.');
  }
  if (NODE_ENV !== 'development' && (!RESEND_API_KEY || !RESEND_FROM_EMAIL)) {
    throw new Error('RESEND_API_KEY et RESEND_FROM_EMAIL sont requis hors développement.');
  }
  if (NODE_ENV === 'production' && !parsed.data.DATABASE_URL) {
    throw new Error('DATABASE_URL est requis en production; SQLite est réservé au développement local.');
  }

  if (Buffer.byteLength(parsed.data.AUTH_SECRET, 'utf8') < 32) {
    throw new Error('AUTH_SECRET doit contenir au moins 32 octets.');
  }

  return {
    ...parsed.data,
    adminEmails: parsed.data.ADMIN_EMAILS.split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
    devOtpConsole: NODE_ENV === 'development'
      && (DEV_OTP_CONSOLE === '1' || !RESEND_API_KEY || !RESEND_FROM_EMAIL),
    isProduction: parsed.data.NODE_ENV === 'production',
    trustProxy: parsed.data.TRUST_PROXY === '1'
  };
}
