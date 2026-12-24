import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

export function createOtp() {
  return String(randomInt(100_000, 1_000_000));
}

export function hashOtp(email, code, secret) {
  return createHmac('sha256', secret).update(`${email}:${code}`).digest('hex');
}

export function otpMatches(email, code, storedHash, secret) {
  const candidate = Buffer.from(hashOtp(email, code, secret), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return candidate.length === stored.length && timingSafeEqual(candidate, stored);
}

export function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createRateLimitKey(scope, identifier, secret) {
  return createHmac('sha256', secret).update(`${scope}:${identifier}`).digest('hex');
}

export function createId() {
  return randomUUID();
}
