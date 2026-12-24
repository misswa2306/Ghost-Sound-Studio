import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { DEFAULT_AVATARS, deleteUploadedAvatar, saveAvatarUpload } from './avatar-storage.mjs';
import { HttpError } from './errors.mjs';
import { enforceRateLimit } from './rate-limit.mjs';
import { createId, createOtp, hashOtp, hashSessionToken, otpMatches } from './security.mjs';
import {
  loginSchema,
  profileSchema,
  registerSchema,
  resendOtpSchema,
  verifyOtpSchema
} from './validation.mjs';

const OTP_LIFETIME_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function publicUser(row, adminEmails) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    emailVerified: Boolean(row.email_verified),
    displayName: row.display_name ?? '',
    artistName: row.artist_name ?? '',
    phone: row.phone ?? '',
    avatarUrl: row.avatar_url,
    preferences: Array.isArray(row.session_preferences)
      ? row.session_preferences
      : JSON.parse(row.session_preferences ?? '[]'),
    profileSetupCompleted: Boolean(row.profile_setup_completed),
    role: adminEmails.has(row.email.toLowerCase()) ? 'admin' : 'user',
    createdAt: row.created_at
  };
}

async function createSession(database, userId) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  await database.run(`
    INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `, createId(), userId, hashSessionToken(token), now + SESSION_LIFETIME_MS, now);
  return token;
}

export class AuthService {
  constructor({ database, secret, sendOtpEmail, uploadsRoot, adminEmails = [] }) {
    this.database = database;
    this.secret = secret;
    this.sendOtpEmail = sendOtpEmail;
    this.uploadsRoot = uploadsRoot;
    this.adminEmails = new Set(adminEmails.map((email) => email.toLowerCase()));
  }

  async register(input, ipAddress) {
    const { email, password } = registerSchema.parse(input);
    await enforceRateLimit(this.database, this.secret, 'register-email', email, 5, 60 * 60 * 1000);
    await enforceRateLimit(this.database, this.secret, 'register-ip', ipAddress, 10, 60 * 60 * 1000);

    if (await this.database.get('SELECT 1 FROM users WHERE email = ?', email)) {
      return { ok: true };
    }

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const code = createOtp();
    const now = Date.now();
    const created = await this.database.transaction(async (transaction) => {
      const insert = await transaction.run(`
        INSERT INTO users (id, email, password_hash, email_verified, created_at)
        VALUES (?, ?, ?, 0, ?)
        ON CONFLICT(email) DO NOTHING
      `, createId(), email, passwordHash, now);
      if (!insert.changes) return false;
      await this.insertOtp(email, code, now, transaction);
      return true;
    });

    if (!created) return { ok: true };
    await this.sendOtpEmail(email, code);
    return { ok: true };
  }

  async verifyOtp(input, ipAddress) {
    const { email, code } = verifyOtpSchema.parse(input);
    await enforceRateLimit(this.database, this.secret, 'verify-ip', ipAddress, 20, 15 * 60 * 1000);

    const otp = await this.database.get(`
      SELECT id, code_hash, expires_at, attempts, used_at
      FROM email_otps
      WHERE email = ?
      ORDER BY created_at DESC
      LIMIT 1
    `, email);

    if (!otp || otp.used_at || otp.expires_at <= Date.now() || otp.attempts >= MAX_OTP_ATTEMPTS) {
      throw new HttpError(400, 'invalid_code', 'Le code est invalide ou expiré.');
    }

    if (!otpMatches(email, code, otp.code_hash, this.secret)) {
      await this.database.run('UPDATE email_otps SET attempts = attempts + 1 WHERE id = ?', otp.id);
      throw new HttpError(400, 'invalid_code', 'Le code est invalide ou expiré.');
    }

    const user = await this.database.transaction(async (transaction) => {
      const currentOtp = await transaction.get(`
        SELECT used_at, expires_at, attempts FROM email_otps WHERE id = ?
      `, otp.id);
      if (!currentOtp || currentOtp.used_at || currentOtp.expires_at <= Date.now() || currentOtp.attempts >= MAX_OTP_ATTEMPTS) {
        throw new HttpError(400, 'invalid_code', 'Le code est invalide ou expiré.');
      }

      await transaction.run('UPDATE email_otps SET used_at = ? WHERE id = ?', Date.now(), otp.id);
      await transaction.run('UPDATE users SET email_verified = 1 WHERE email = ?', email);
      return transaction.get('SELECT * FROM users WHERE email = ?', email);
    });

    return {
      ok: true,
      sessionToken: await createSession(this.database, user.id),
      user: publicUser(user, this.adminEmails)
    };
  }

  async resendOtp(input, ipAddress) {
    const { email } = resendOtpSchema.parse(input);
    await enforceRateLimit(this.database, this.secret, 'resend-ip', ipAddress, 10, 60 * 60 * 1000);
    await enforceRateLimit(this.database, this.secret, 'resend-email', email, 5, 60 * 60 * 1000);

    const user = await this.database.get('SELECT email_verified FROM users WHERE email = ?', email);
    if (!user || user.email_verified) return { ok: true };

    const latestOtp = await this.database.get(`
      SELECT created_at FROM email_otps WHERE email = ? ORDER BY created_at DESC LIMIT 1
    `, email);
    const retryAfter = latestOtp
      ? Math.ceil((latestOtp.created_at + OTP_RESEND_COOLDOWN_MS - Date.now()) / 1000)
      : 0;
    if (retryAfter > 0) {
      throw new HttpError(429, 'resend_cooldown', 'Attends avant de demander un autre code.', { retryAfter });
    }

    const code = createOtp();
    const now = Date.now();
    await this.insertOtp(email, code, now);
    await this.sendOtpEmail(email, code);
    return { ok: true };
  }

  async login(input, ipAddress) {
    const { email, password } = loginSchema.parse(input);
    await enforceRateLimit(this.database, this.secret, 'login', `${ipAddress}:${email}`, 10, 15 * 60 * 1000);

    const user = await this.database.get('SELECT * FROM users WHERE email = ?', email);
    if (!user || !(await argon2.verify(user.password_hash, password))) {
      throw new HttpError(401, 'invalid_credentials', 'Adresse e-mail ou mot de passe invalide.');
    }
    if (!user.email_verified) {
      throw new HttpError(403, 'email_not_verified', 'Vérifie ton adresse e-mail avant de te connecter.');
    }

    return {
      ok: true,
      sessionToken: await createSession(this.database, user.id),
      user: publicUser(user, this.adminEmails)
    };
  }

  async getSession(token) {
    if (!token) return null;
    const row = await this.database.get(`
      SELECT users.*, sessions.id AS session_id, sessions.expires_at AS session_expires_at
      FROM sessions
      JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ?
    `, hashSessionToken(token));
    if (!row) return null;
    if (row.session_expires_at <= Date.now()) {
      await this.database.run('DELETE FROM sessions WHERE id = ?', row.session_id);
      return null;
    }
    return publicUser(row, this.adminEmails);
  }

  async logout(token) {
    if (token) {
      await this.database.run('DELETE FROM sessions WHERE token_hash = ?', hashSessionToken(token));
    }
    return { ok: true };
  }

  async setupProfile(userId, input, avatarFile) {
    const profile = profileSchema.parse(input);
    const currentUser = await this.database.get('SELECT avatar_url FROM users WHERE id = ?', userId);
    if (!currentUser) throw new HttpError(401, 'unauthenticated', 'Connecte-toi pour continuer.');

    const uploaded = avatarFile ? await saveAvatarUpload(avatarFile, this.uploadsRoot) : null;
    const avatarUrl = uploaded?.url
      ?? (profile.avatarChoice ? DEFAULT_AVATARS[profile.avatarChoice] : currentUser.avatar_url);

    await this.database.run(`
      UPDATE users
      SET display_name = ?, artist_name = ?, phone = ?,
          session_preferences = ?, avatar_url = ?, profile_setup_completed = 1
      WHERE id = ?
    `,
      profile.displayName,
      profile.artistName,
      profile.phone,
      JSON.stringify(profile.preferences),
      avatarUrl,
      userId
    );

    if (avatarUrl !== currentUser.avatar_url) {
      await deleteUploadedAvatar(currentUser.avatar_url, this.uploadsRoot);
    }
    return {
      ok: true,
      user: publicUser(await this.database.get('SELECT * FROM users WHERE id = ?', userId), this.adminEmails)
    };
  }

  insertOtp(email, code, now, database = this.database) {
    return database.run(`
      INSERT INTO email_otps (id, email, code_hash, expires_at, attempts, created_at)
      VALUES (?, ?, ?, ?, 0, ?)
    `, createId(), email, hashOtp(email, code, this.secret), now + OTP_LIFETIME_MS, now);
  }
}

export { publicUser };
