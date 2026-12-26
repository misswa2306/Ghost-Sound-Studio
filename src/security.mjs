import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createRateLimitKey(scope, identifier, secret) {
  return createHmac('sha256', secret).update(`${scope}:${identifier}`).digest('hex');
}

/*
 * Jeton de réinitialisation signé. L'empreinte du mot de passe actuel fait partie
 * de la signature : dès que le mot de passe change, le lien ne fonctionne plus.
 */
function resetSignature(userId, expiresAt, passwordHash, secret) {
  return createHmac('sha256', secret).update(`password-reset:${userId}:${expiresAt}:${passwordHash}`).digest('base64url');
}

export function createPasswordResetToken(user, secret, expiresAt) {
  return `${user.id}.${expiresAt}.${resetSignature(user.id, expiresAt, user.password_hash, secret)}`;
}

export function readPasswordResetToken(token) {
  const [userId, expiresAt, signature] = token.split('.');
  return { userId: userId ?? '', expiresAt: Number(expiresAt), signature: signature ?? '' };
}

export function isPasswordResetTokenValid({ userId, expiresAt, signature }, user, secret, now = Date.now()) {
  if (!user || !Number.isFinite(expiresAt) || expiresAt <= now) return false;
  const expected = Buffer.from(resetSignature(userId, expiresAt, user.password_hash, secret));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/** Adresse secrète de l'abonnement au calendrier. Elle change si AUTH_SECRET change. */
export function createCalendarFeedToken(secret) {
  return createHmac('sha256', secret).update('calendar-feed').digest('base64url');
}

export function isCalendarFeedTokenValid(token, secret) {
  const expected = Buffer.from(createCalendarFeedToken(secret));
  const received = Buffer.from(token);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function createId() {
  return randomUUID();
}
