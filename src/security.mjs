import { createHash, createHmac, randomUUID } from 'node:crypto';

export function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createRateLimitKey(scope, identifier, secret) {
  return createHmac('sha256', secret).update(`${scope}:${identifier}`).digest('hex');
}

export function createId() {
  return randomUUID();
}
