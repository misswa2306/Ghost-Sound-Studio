CREATE TABLE IF NOT EXISTS booking_status_logs (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  old_status TEXT NOT NULL CHECK (old_status IN ('pending', 'confirmed', 'rejected', 'cancelled', 'completed')),
  new_status TEXT NOT NULL CHECK (new_status IN ('pending', 'confirmed', 'rejected', 'cancelled', 'completed')),
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS booking_status_logs_booking_idx
  ON booking_status_logs(booking_id, created_at DESC);
