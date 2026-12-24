import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from './errors.mjs';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const lavalDateTimeFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});
const validDate = z.string().regex(DATE_PATTERN).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'La date est invalide.');

const notesSchema = z.string().trim().max(2000).optional().default('');

const studioBookingSchema = z.object({
  date: validDate,
  startTime: z.string().regex(TIME_PATTERN, 'Choisis une heure valide.'),
  durationHours: z.coerce.number().int().min(2).max(10),
  notes: notesSchema
}).strict();

const remoteMixBookingSchema = z.object({
  notes: notesSchema
}).strict();
const adminBookingFilterSchema = z.object({
  status: z.enum(['pending', 'confirmed', 'rejected', 'cancelled', 'completed']).optional(),
  type: z.enum(['studio', 'remote_mix']).optional()
}).strict();
const statusUpdateSchema = z.object({
  status: z.enum(['pending', 'confirmed', 'rejected', 'cancelled', 'completed'])
}).strict();
const STATUS_TRANSITIONS = Object.freeze({
  pending: new Set(['confirmed', 'rejected', 'cancelled']),
  confirmed: new Set(['completed', 'cancelled']),
  rejected: new Set(),
  cancelled: new Set(),
  completed: new Set()
});

function lavalDateTimeParts(date = new Date()) {
  return Object.fromEntries(
    lavalDateTimeFormatter.formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map(({ type, value }) => [type, value])
  );
}

function localDateString(parts = lavalDateTimeParts()) {
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function timeToMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function publicBooking(row) {
  return {
    id: row.id,
    type: row.type,
    date: row.date,
    startTime: row.start_time,
    durationHours: row.duration_hours,
    totalPrice: row.total_price,
    notes: row.notes,
    hasFile: Boolean(row.file_path),
    status: row.status,
    createdAt: row.created_at
  };
}

function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\n|\r/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function calendarDate(date, time) {
  return `${date.replaceAll('-', '')}T${time.replace(':', '')}00`;
}

function createIcs(booking) {
  const start = calendarDate(booking.date, booking.start_time);
  const endDate = new Date(`${booking.date}T00:00:00.000Z`);
  endDate.setUTCMinutes(timeToMinutes(booking.start_time) + booking.duration_hours * 60);
  const end = `${endDate.toISOString().slice(0, 10).replaceAll('-', '')}T${endDate.toISOString().slice(11, 16).replace(':', '')}00`;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const statusLabel = {
    pending: 'en attente',
    confirmed: 'confirmée',
    rejected: 'refusée',
    cancelled: 'annulée',
    completed: 'terminée'
  }[booking.status] ?? booking.status;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Ghost Sound Studio//Bookings//FR-CA',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    'TZID:America/Toronto',
    'X-LIC-LOCATION:America/Toronto',
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:-0500',
    'TZOFFSETTO:-0400',
    'TZNAME:EDT',
    'DTSTART:19700308T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:-0400',
    'TZOFFSETTO:-0500',
    'TZNAME:EST',
    'DTSTART:19701101T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${booking.id}@ghostsoundstudio.local`,
    `DTSTAMP:${stamp}`,
    `DTSTART;TZID=America/Toronto:${start}`,
    `DTEND;TZID=America/Toronto:${end}`,
    `SUMMARY:${escapeIcsText('Session studio · Ghost Sound Studio')}`,
    `DESCRIPTION:${escapeIcsText(`Réservation ${statusLabel} · ${booking.duration_hours} h`)}`,
    'END:VEVENT',
    'END:VCALENDAR'
  ];
  return `${lines.join('\r\n')}\r\n`;
}

export class BookingService {
  constructor({ database, sendBookingStatusEmail = async () => {} }) {
    this.database = database;
    this.sendBookingStatusEmail = sendBookingStatusEmail;
  }

  async createStudioBooking(userId, input) {
    const booking = studioBookingSchema.parse(input);
    const now = lavalDateTimeParts();
    const today = localDateString(now);
    if (booking.date < today) {
      throw new HttpError(400, 'invalid_booking_date', 'Choisis une date à venir.');
    }

    const startMinutes = timeToMinutes(booking.startTime);
    const endMinutes = startMinutes + booking.durationHours * 60;
    if (endMinutes > 24 * 60) {
      throw new HttpError(400, 'invalid_booking_time', 'La séance doit se terminer avant minuit.');
    }
    if (booking.date === today && startMinutes <= Number(now.hour) * 60 + Number(now.minute)) {
      throw new HttpError(400, 'invalid_booking_time', 'Choisis une heure future à Laval.');
    }

    const bookingRow = await this.database.transaction(async (transaction) => {
      if (transaction.dialect === 'postgres') {
        await transaction.get('SELECT pg_advisory_xact_lock(hashtext(?))', `studio-bookings:${booking.date}`);
      }
      const existing = await transaction.all(`
        SELECT start_time, duration_hours
        FROM bookings
        WHERE type = 'studio'
          AND date = ?
          AND status IN ('pending', 'confirmed')
      `, booking.date);

      const overlaps = existing.some((row) => {
        const existingStart = timeToMinutes(row.start_time);
        const existingEnd = existingStart + row.duration_hours * 60;
        return existingStart < endMinutes && existingEnd > startMinutes;
      });
      if (overlaps) {
        throw new HttpError(409, 'booking_slot_taken', 'Ce créneau chevauche déjà une demande de réservation.');
      }

      const id = randomUUID();
      const createdAt = Date.now();
      await transaction.run(`
        INSERT INTO bookings (
          id, user_id, type, date, start_time, duration_hours,
          total_price, notes, file_path, status, created_at
        ) VALUES (?, ?, 'studio', ?, ?, ?, ?, ?, NULL, 'pending', ?)
      `,
        id,
        userId,
        booking.date,
        booking.startTime,
        booking.durationHours,
        booking.durationHours * 60,
        booking.notes,
        createdAt
      );
      return transaction.get('SELECT * FROM bookings WHERE id = ?', id);
    });

    return publicBooking(bookingRow);
  }

  async createRemoteMixBooking(userId, input) {
    const booking = remoteMixBookingSchema.parse(input);
    const id = randomUUID();
    const createdAt = Date.now();
    await this.database.run(`
      INSERT INTO bookings (
        id, user_id, type, date, start_time, duration_hours,
        total_price, notes, file_path, status, created_at
      ) VALUES (?, ?, 'remote_mix', NULL, NULL, NULL, 80, ?, NULL, 'pending', ?)
    `, id, userId, booking.notes, createdAt);

    return publicBooking(await this.database.get('SELECT * FROM bookings WHERE id = ?', id));
  }

  async listUserBookings(userId) {
    return (await this.database.all(`
      SELECT * FROM bookings
      WHERE user_id = ?
      ORDER BY created_at DESC
    `, userId)).map(publicBooking);
  }

  async cancelUserBooking(userId, bookingId) {
    const bookingRow = await this.database.transaction(async (transaction) => {
      const lockClause = transaction.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const booking = await transaction.get(
        `SELECT * FROM bookings WHERE id = ? AND user_id = ?${lockClause}`,
        bookingId,
        userId
      );
      if (!booking) throw new HttpError(404, 'booking_not_found', 'Réservation introuvable.');
      if (booking.status !== 'pending') {
        throw new HttpError(400, 'invalid_status_transition', 'Seule une demande en attente peut être annulée par le client.');
      }
      await transaction.run("UPDATE bookings SET status = 'cancelled' WHERE id = ?", bookingId);
      return transaction.get('SELECT * FROM bookings WHERE id = ?', bookingId);
    });
    return publicBooking(bookingRow);
  }

  async listAdminBookings(filters = {}) {
    const { status, type } = adminBookingFilterSchema.parse(filters);
    const filtersSql = [];
    const params = [];
    if (status) {
      filtersSql.push('bookings.status = ?');
      params.push(status);
    }
    if (type) {
      filtersSql.push('bookings.type = ?');
      params.push(type);
    }
    const whereSql = filtersSql.length ? `WHERE ${filtersSql.join(' AND ')}` : '';
    const rows = await this.database.all(`
      SELECT bookings.*, users.email, users.display_name, users.artist_name, users.phone
      FROM bookings
      JOIN users ON users.id = bookings.user_id
      ${whereSql}
      ORDER BY bookings.created_at DESC
    `, ...params);
    return rows.map((row) => ({
      ...publicBooking(row),
      client: {
        email: row.email,
        displayName: row.display_name ?? '',
        artistName: row.artist_name ?? '',
        phone: row.phone ?? ''
      }
    }));
  }

  async getAdminStats() {
    const row = await this.database.get(`
      SELECT
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
        SUM(CASE WHEN type = 'studio' THEN 1 ELSE 0 END) AS "studioTotal",
        SUM(CASE WHEN type = 'remote_mix' THEN 1 ELSE 0 END) AS "remoteMixTotal",
        SUM(CASE WHEN status = 'confirmed' THEN total_price ELSE 0 END) AS "confirmedRevenue"
      FROM bookings
    `);
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value ?? 0)]));
  }

  async updateBookingStatus(bookingId, adminUserId, input) {
    const { status } = statusUpdateSchema.parse(input);
    const result = await this.database.transaction(async (transaction) => {
      const lockClause = transaction.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const booking = await transaction.get(`
        SELECT bookings.*, users.email
        FROM bookings JOIN users ON users.id = bookings.user_id
        WHERE bookings.id = ?
        ${lockClause}
      `, bookingId);
      if (!booking) throw new HttpError(404, 'booking_not_found', 'Réservation introuvable.');
      if (!STATUS_TRANSITIONS[booking.status]?.has(status)) {
        throw new HttpError(400, 'invalid_status_transition', `Transition ${booking.status} → ${status} interdite.`);
      }

      const changedAt = Date.now();
      await transaction.run('UPDATE bookings SET status = ? WHERE id = ?', status, bookingId);
      await transaction.run(`
        INSERT INTO booking_status_logs (id, booking_id, admin_user_id, old_status, new_status, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `, randomUUID(), bookingId, adminUserId, booking.status, status, changedAt);
      return {
        booking: await transaction.get('SELECT * FROM bookings WHERE id = ?', bookingId),
        email: booking.email,
        oldStatus: booking.status
      };
    });
    if (status === 'confirmed' || status === 'rejected') {
      void Promise.resolve()
        .then(() => this.sendBookingStatusEmail(result.email, publicBooking(result.booking), status))
        .catch((error) => console.error('Échec de notification du statut de réservation :', error));
    }
    return { ...publicBooking(result.booking), oldStatus: result.oldStatus };
  }

  async getBookingCalendar(id, requesterId, isAdmin = false) {
    const booking = await this.database.get('SELECT * FROM bookings WHERE id = ?', id);
    if (!booking) throw new HttpError(404, 'booking_not_found', 'Réservation introuvable.');
    if (!isAdmin && booking.user_id !== requesterId) {
      throw new HttpError(404, 'booking_not_found', 'Réservation introuvable.');
    }
    if (
      booking.type !== 'studio'
      || !booking.date
      || !booking.start_time
      || !booking.duration_hours
    ) {
      throw new HttpError(400, 'calendar_unavailable', 'Le calendrier est disponible pour les réservations Studio.');
    }
    return createIcs(booking);
  }
}
