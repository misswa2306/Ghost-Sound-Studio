CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  display_name TEXT,
  artist_name TEXT,
  phone TEXT,
  avatar_url TEXT NOT NULL DEFAULT '/avatars/orbit.svg',
  bio TEXT,
  session_preferences JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(session_preferences) = 'array'),
  profile_setup_completed INTEGER NOT NULL DEFAULT 0 CHECK (profile_setup_completed IN (0, 1)),
  role TEXT NOT NULL DEFAULT 'artist' CHECK (role IN ('artist', 'admin')),
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS email_otps (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  used_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS email_otps_email_created_idx ON email_otps(email, created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket_key TEXT PRIMARY KEY NOT NULL,
  window_started_at BIGINT NOT NULL,
  hits INTEGER NOT NULL
);
