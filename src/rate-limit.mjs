import { createRateLimitKey } from './security.mjs';
import { HttpError } from './errors.mjs';

const updateBucket = async (database, bucketKey, now, windowMs) => {
  const resetBefore = now - windowMs;
  await database.run(`
    INSERT INTO auth_rate_limits (bucket_key, window_started_at, hits)
    VALUES (?, ?, 1)
    ON CONFLICT(bucket_key) DO UPDATE SET
      hits = CASE
        WHEN auth_rate_limits.window_started_at <= ? THEN 1
        ELSE auth_rate_limits.hits + 1
      END,
      window_started_at = CASE
        WHEN auth_rate_limits.window_started_at <= ? THEN ?
        ELSE auth_rate_limits.window_started_at
      END
  `, bucketKey, now, resetBefore, resetBefore, now);

  return database.get(
    'SELECT hits, window_started_at FROM auth_rate_limits WHERE bucket_key = ?',
    bucketKey
  );
};

export async function enforceRateLimit(database, secret, scope, identifier, maximum, windowMs) {
  const bucketKey = createRateLimitKey(scope, identifier, secret);
  const now = Date.now();
  const row = await database.transaction((transaction) => updateBucket(transaction, bucketKey, now, windowMs));

  if (row.hits > maximum) {
    const retryAfter = Math.max(1, Math.ceil((row.window_started_at + windowMs - now) / 1000));
    throw new HttpError(429, 'rate_limited', 'Trop de tentatives. Réessaie un peu plus tard.', {
      retryAfter
    });
  }
}

export async function pruneExpiredData(database) {
  const now = Date.now();
  await database.run('DELETE FROM auth_rate_limits WHERE window_started_at < ?', now - 24 * 60 * 60 * 1000);
  await database.run('DELETE FROM email_otps WHERE expires_at < ? OR used_at < ?',
    now - 24 * 60 * 60 * 1000,
    now - 24 * 60 * 60 * 1000
  );
  await database.run('DELETE FROM sessions WHERE expires_at < ?', now);
}
