import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { DEFAULT_AVATARS, saveAvatarUpload } from './avatar-storage.mjs';
import { HttpError } from './errors.mjs';
import { enforceRateLimit } from './rate-limit.mjs';
import {
  createId,
  createPasswordResetToken,
  hashSessionToken,
  isPasswordResetTokenValid,
  readPasswordResetToken
} from './security.mjs';
import {
  avatarChoiceSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  profileSchema,
  registerSchema,
  resetPasswordSchema
} from './validation.mjs';

const RESET_LIFETIME_MS = 60 * 60 * 1000;
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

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
  constructor({ database, secret, adminEmails = [], mailer = null }) {
    this.mailer = mailer;
    this.database = database;
    this.secret = secret;
    this.adminEmails = new Set(adminEmails.map((email) => email.toLowerCase()));
  }

  async register(input, ipAddress) {
    const { email, password } = registerSchema.parse(input);
    await enforceRateLimit(this.database, this.secret, 'register-email', email, 5, 60 * 60 * 1000);
    await enforceRateLimit(this.database, this.secret, 'register-ip', ipAddress, 10, 60 * 60 * 1000);

    if (await this.database.get('SELECT 1 FROM users WHERE email = ?', email)) {
      throw new HttpError(409, 'email_in_use', 'Un compte existe déjà avec cette adresse courriel.');
    }
    if (this.adminEmails.has(email)) {
      throw new HttpError(403, 'admin_registration_restricted', 'Cette adresse doit être configurée par un administrateur.');
    }

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const now = Date.now();
    const { user, sessionToken } = await this.database.transaction(async (transaction) => {
      const insert = await transaction.run(`
        INSERT INTO users (id, email, password_hash, email_verified, created_at)
        VALUES (?, ?, ?, 1, ?)
        ON CONFLICT(email) DO NOTHING
      `, createId(), email, passwordHash, now);
      if (!insert.changes) {
        throw new HttpError(409, 'email_in_use', 'Un compte existe déjà avec cette adresse courriel.');
      }
      const user = await transaction.get('SELECT * FROM users WHERE email = ?', email);
      const sessionToken = await createSession(transaction, user.id);
      return { user, sessionToken };
    });

    return {
      ok: true,
      sessionToken,
      user: publicUser(user, this.adminEmails)
    };
  }

  async login(input, ipAddress) {
    const { email, password } = loginSchema.parse(input);
    await enforceRateLimit(this.database, this.secret, 'login', `${ipAddress}:${email}`, 10, 15 * 60 * 1000);

    const user = await this.database.get('SELECT * FROM users WHERE email = ?', email);
    if (!user || !(await argon2.verify(user.password_hash, password))) {
      throw new HttpError(401, 'invalid_credentials', 'Adresse courriel ou mot de passe invalide.');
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

    const uploadedAvatarUrl = avatarFile ? await saveAvatarUpload(avatarFile) : null;
    const avatarUrl = uploadedAvatarUrl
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

    return {
      ok: true,
      user: publicUser(await this.database.get('SELECT * FROM users WHERE id = ?', userId), this.adminEmails)
    };
  }

  async updateAvatar(userId, input, avatarFile) {
    const currentUser = await this.database.get('SELECT id FROM users WHERE id = ?', userId);
    if (!currentUser) throw new HttpError(401, 'unauthenticated', 'Connecte-toi pour continuer.');

    const avatarUrl = avatarFile
      ? await saveAvatarUpload(avatarFile)
      : DEFAULT_AVATARS[avatarChoiceSchema.parse(input).avatarChoice];
    await this.database.run('UPDATE users SET avatar_url = ? WHERE id = ?', avatarUrl, userId);

    return {
      ok: true,
      user: publicUser(await this.database.get('SELECT * FROM users WHERE id = ?', userId), this.adminEmails)
    };
  }

  async changePassword(userId, input, ipAddress, currentSessionToken = '') {
    const { currentPassword, newPassword } = changePasswordSchema.parse(input);
    await enforceRateLimit(
      this.database,
      this.secret,
      'change-password',
      `${ipAddress}:${userId}`,
      5,
      15 * 60 * 1000
    );

    const user = await this.database.get('SELECT password_hash FROM users WHERE id = ?', userId);
    if (!user) throw new HttpError(401, 'unauthenticated', 'Connecte-toi pour continuer.');
    if (!(await argon2.verify(user.password_hash, currentPassword))) {
      throw new HttpError(400, 'invalid_current_password', 'Le mot de passe actuel est incorrect.');
    }

    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    await this.database.transaction(async (transaction) => {
      await transaction.run('UPDATE users SET password_hash = ? WHERE id = ?', passwordHash, userId);
      await transaction.run(
        'DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?',
        userId,
        hashSessionToken(currentSessionToken)
      );
    });
    return { ok: true };
  }

  async requestPasswordReset(input, ipAddress) {
    const { email } = forgotPasswordSchema.parse(input);
    if (!this.mailer?.enabled) {
      throw new HttpError(503, 'mail_unavailable', 'L’envoi de courriels n’est pas encore activé. Écris à @mixedbyvoid sur Instagram.');
    }
    await enforceRateLimit(this.database, this.secret, 'forgot-ip', ipAddress, 10, 60 * 60 * 1000);
    await enforceRateLimit(this.database, this.secret, 'forgot-email', email, 3, 60 * 60 * 1000);

    // La réponse est la même que le compte existe ou non.
    const user = await this.database.get('SELECT id, email, password_hash FROM users WHERE email = ?', email);
    if (user) {
      const token = createPasswordResetToken(user, this.secret, Date.now() + RESET_LIFETIME_MS);
      await this.mailer.passwordReset(user.email, token);
    }
    return { ok: true };
  }

  async resetPassword(input, ipAddress) {
    const { token, password } = resetPasswordSchema.parse(input);
    await enforceRateLimit(this.database, this.secret, 'reset-ip', ipAddress, 10, 60 * 60 * 1000);

    const reset = readPasswordResetToken(token);
    const user = await this.database.get('SELECT id, password_hash FROM users WHERE id = ?', reset.userId);
    if (!isPasswordResetTokenValid(reset, user, this.secret)) {
      throw new HttpError(400, 'invalid_reset_token', 'Ce lien n’est plus valide. Demande un nouveau lien.');
    }

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    await this.database.transaction(async (transaction) => {
      const update = await transaction.run(
        'UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?',
        passwordHash,
        user.id,
        user.password_hash
      );
      if (!update.changes) {
        throw new HttpError(400, 'invalid_reset_token', 'Ce lien n’est plus valide. Demande un nouveau lien.');
      }
      await transaction.run('DELETE FROM sessions WHERE user_id = ?', user.id);
    });
    return { ok: true };
  }

}

export { publicUser };
