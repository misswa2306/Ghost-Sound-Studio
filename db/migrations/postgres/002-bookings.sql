CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('studio', 'remote_mix')),
  date TEXT,
  start_time TEXT,
  duration_hours INTEGER,
  total_price INTEGER NOT NULL CHECK (total_price >= 0),
  notes TEXT NOT NULL DEFAULT '',
  file_path TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled', 'completed')),
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS bookings_user_created_idx ON bookings(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bookings_studio_date_idx ON bookings(date, start_time)
  WHERE type = 'studio' AND status IN ('pending', 'confirmed');
