CREATE TABLE bookings_updated (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('studio', 'remote_mix')),
  date TEXT,
  start_time TEXT,
  duration_hours INTEGER,
  total_price INTEGER NOT NULL CHECK (total_price >= 0),
  notes TEXT NOT NULL DEFAULT '',
  file_path TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled', 'completed')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO bookings_updated (
  id, user_id, type, date, start_time, duration_hours,
  total_price, notes, file_path, status, created_at
)
SELECT
  id, user_id, type, date, start_time, duration_hours,
  total_price, notes, file_path, status, created_at
FROM bookings;

DROP INDEX IF EXISTS bookings_user_created_idx;
DROP INDEX IF EXISTS bookings_studio_date_idx;
DROP TABLE bookings;
ALTER TABLE bookings_updated RENAME TO bookings;

CREATE INDEX bookings_user_created_idx ON bookings(user_id, created_at DESC);
CREATE INDEX bookings_studio_date_idx ON bookings(date, start_time)
  WHERE type = 'studio' AND status IN ('pending', 'confirmed');

CREATE TABLE IF NOT EXISTS booking_status_logs (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL,
  admin_user_id TEXT NOT NULL,
  old_status TEXT NOT NULL CHECK (old_status IN ('pending', 'confirmed', 'rejected', 'cancelled', 'completed')),
  new_status TEXT NOT NULL CHECK (new_status IN ('pending', 'confirmed', 'rejected', 'cancelled', 'completed')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  FOREIGN KEY (admin_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS booking_status_logs_booking_idx
  ON booking_status_logs(booking_id, created_at DESC);
