import { googleProblem } from './google-calendar.mjs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from './errors.mjs';
import {
  addCalendarDays,
  formatDateTimeInStudioZone,
  zonedDateTimeToUtc
} from './time-zone.mjs';
import { minutesToTime, openingHoursFor, studioSettings, timeToMinutes } from './studio-settings.mjs';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MONTH_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])$/;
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

const durationHours = z.coerce.number().int().min(studioSettings.minimumHours).max(studioSettings.maximumHours);

const studioBookingSchema = z.object({
  date: validDate,
  startTime: z.string().regex(TIME_PATTERN, 'Choisis une heure valide.'),
  durationHours,
  notes: notesSchema
}).strict();

const remoteMixBookingSchema = z.object({
  notes: notesSchema
}).strict();
const availabilityQuerySchema = z.object({
  date: validDate,
  startTime: z.string().regex(TIME_PATTERN, 'Choisis une heure valide.').optional(),
  durationHours: durationHours.optional()
}).strict().refine(
  (value) => Boolean(value.startTime) === (value.durationHours !== undefined),
  'L’heure et la durée doivent être fournies ensemble.'
);
const calendarQuerySchema = z.object({
  month: z.string().regex(MONTH_PATTERN, 'Choisis un mois valide.'),
  durationHours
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

function localInterval(date, startTime, durationHours) {
  const endMinutes = timeToMinutes(startTime) + durationHours * 60;
  const endDate = endMinutes >= 24 * 60 ? addCalendarDays(date, 1) : date;
  const minuteOfDay = endMinutes % (24 * 60);
  const endTime = `${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(minuteOfDay % 60).padStart(2, '0')}`;
  return {
    start: zonedDateTimeToUtc(date, startTime),
    end: zonedDateTimeToUtc(endDate, endTime)
  };
}

function overlaps(left, right) {
  return left.start < right.end && left.end > right.start;
}

function mergeBusyIntervals(intervals) {
  const merged = [];
  for (const interval of intervals.sort((left, right) => left.start - right.start)) {
    const previous = merged.at(-1);
    if (!previous || interval.start > previous.end) {
      merged.push({ ...interval, sources: new Set([interval.source]) });
      continue;
    }
    if (interval.end > previous.end) previous.end = interval.end;
    previous.sources.add(interval.source);
    if (interval.eventId) previous.eventId = interval.eventId;
  }
  return merged;
}

function publicBusyInterval(interval) {
  const start = formatDateTimeInStudioZone(interval.start);
  const end = formatDateTimeInStudioZone(interval.end);
  return {
    start: start.date === end.date ? start.time : `${start.date} ${start.time}`,
    end: start.date === end.date ? end.time : `${end.date} ${end.time}`,
    source: [...interval.sources].sort().join('+')
  };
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

function publicClient(row) {
  return {
    email: row.email,
    displayName: row.display_name ?? '',
    artistName: row.artist_name ?? '',
    phone: row.phone ?? ''
  };
}

function assertWithinOpeningHours(date, startMinutes, durationHours) {
  const hours = openingHoursFor(date);
  if (!hours) throw new HttpError(400, 'studio_closed', 'Le studio est fermé ce jour-là.');
  if (startMinutes < hours.open || startMinutes + durationHours * 60 > hours.close) {
    const close = hours.close % (24 * 60) === 0 ? 'minuit' : minutesToTime(hours.close % (24 * 60));
    throw new HttpError(
      400,
      'outside_opening_hours',
      `Le studio est ouvert de ${minutesToTime(hours.open)} à ${close} ce jour-là.`
    );
  }
  if ((startMinutes - hours.open) % studioSettings.slotMinutes !== 0) {
    throw new HttpError(400, 'invalid_booking_time', 'Choisis une des heures proposées dans le calendrier.');
  }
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

const ICS_STATUS = { pending: 'TENTATIVE', confirmed: 'CONFIRMED', completed: 'CONFIRMED' };

// Le format .ics limite chaque ligne à 75 octets ; la suite commence par une espace.
function foldIcsLine(line) {
  const parts = [];
  let part = '';
  let size = 0;
  for (const character of line) {
    const length = Buffer.byteLength(character);
    if (size + length > 74) {
      parts.push(part);
      part = ' ';
      size = 1;
    }
    part += character;
    size += length;
  }
  return [...parts, part].join('\r\n');
}

function icsEvent(booking, { summary, description }) {
  const start = calendarDate(booking.date, booking.start_time);
  const endDate = new Date(`${booking.date}T00:00:00.000Z`);
  endDate.setUTCMinutes(timeToMinutes(booking.start_time) + booking.duration_hours * 60);
  const end = calendarDate(endDate.toISOString().slice(0, 10), endDate.toISOString().slice(11, 16));
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return [
    'BEGIN:VEVENT',
    `UID:${booking.id}@ghostsoundstudio.local`,
    `DTSTAMP:${stamp}`,
    `DTSTART;TZID=America/Toronto:${start}`,
    `DTEND;TZID=America/Toronto:${end}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `LOCATION:${escapeIcsText(studioSettings.address)}`,
    `STATUS:${ICS_STATUS[booking.status] ?? 'CANCELLED'}`,
    'END:VEVENT'
  ];
}

function icsCalendar(events, headers = []) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Ghost Sound Studio//Bookings//FR-CA',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...headers,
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
    ...events.flat(),
    'END:VCALENDAR'
  ];
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

function createIcs(booking, lang) {
  const isEnglish = lang === 'en';
  const statusLabel = (isEnglish ? {
    pending: 'pending',
    confirmed: 'confirmed',
    rejected: 'declined',
    cancelled: 'cancelled',
    completed: 'completed'
  } : {
    pending: 'en attente',
    confirmed: 'confirmée',
    rejected: 'refusée',
    cancelled: 'annulée',
    completed: 'terminée'
  })[booking.status] ?? booking.status;
  return icsCalendar([icsEvent(booking, {
    summary: `${isEnglish ? 'Studio session' : 'Session studio'} · ${studioSettings.name}`,
    description: `${isEnglish ? 'Booking' : 'Réservation'} ${statusLabel} · ${booking.duration_hours} h`
  })]);
}

// Seule la cause est écrite dans les journaux : l'erreur de Google contient la demande signée.
function reportGoogleFailure(step, error) {
  console.error(`Google Agenda, échec (${step}) :`, googleProblem(error));
}

const MAX_PENDING_REQUESTS = 5;

export class BookingService {
  constructor({ database, googleCalendar = null, mailer = null }) {
    this.mailer = mailer;
    this.database = database;
    this.googleCalendar = googleCalendar;
  }

  /**
   * Heures occupées dans Google. Si Google échoue, les clients peuvent quand même faire une demande
   * à partir des réservations du site : le studio la confirme de toute façon.
   */
  async getGoogleIntervals(firstDate, lastDate) {
    if (!this.googleCalendar?.enabled) return [];
    try {
      return await this.googleCalendar.listBusyIntervals(firstDate, lastDate);
    } catch (error) {
      reportGoogleFailure('lecture', error);
      return [];
    }
  }

  async getBusyIntervals(date, database = this.database, excludeBookingId = '', excludeGoogleEventId = '') {
    // La veille et le lendemain comptent aussi, car une session peut dépasser minuit.
    const rows = await database.all(`
      SELECT id, date, start_time, duration_hours
      FROM bookings
      WHERE type = 'studio'
        AND date >= ?
        AND date <= ?
        AND status IN ('pending', 'confirmed')
        AND id <> ?
    `, addCalendarDays(date, -1), addCalendarDays(date, 1), excludeBookingId);
    const intervals = rows.map((row) => ({
      ...localInterval(row.date, row.start_time, row.duration_hours),
      source: 'site'
    }));

    const calendarIntervals = await this.getGoogleIntervals(date, addCalendarDays(date, 1));
    intervals.push(...calendarIntervals
      .filter((interval) => interval.eventId !== excludeGoogleEventId)
      .map((interval) => ({
        start: interval.start,
        end: interval.end,
        eventId: interval.eventId,
        source: 'google'
      })));
    return mergeBusyIntervals(intervals);
  }

  async getAvailability(query) {
    const { date, startTime, durationHours } = availabilityQuerySchema.parse(query);
    const busyIntervals = await this.getBusyIntervals(date);
    const day = {
      start: zonedDateTimeToUtc(date, '00:00'),
      end: zonedDateTimeToUtc(addCalendarDays(date, 1), '00:00')
    };
    let conflicts = [];
    if (startTime) {
      let requestedInterval;
      try {
        requestedInterval = localInterval(date, startTime, durationHours);
      } catch (error) {
        throw new HttpError(400, 'invalid_booking_time', error.message);
      }
      conflicts = busyIntervals.filter((interval) => overlaps(interval, requestedInterval));
    }
    return {
      date,
      available: conflicts.length === 0,
      busy: busyIntervals.filter((interval) => overlaps(interval, day)).map(publicBusyInterval),
      conflicts: conflicts.map(publicBusyInterval)
    };
  }

  /** Heures de début libres pour chaque jour d'un mois, selon la durée voulue. */
  async getMonthCalendar(query, now = new Date()) {
    const { month, durationHours } = calendarQuerySchema.parse(query);
    const parts = lavalDateTimeParts(now);
    const today = localDateString(parts);
    const nowMinutes = Number(parts.hour) * 60 + Number(parts.minute);
    const [year, monthNumber] = month.split('-').map(Number);
    const dayCount = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const dates = Array.from({ length: dayCount }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
    const calendar = { month, today, durationHours };
    if (dates.at(-1) < today) {
      return { ...calendar, days: dates.map((date) => ({ date, status: 'past', slots: [] })) };
    }

    const firstDate = addCalendarDays(dates[0], -1);
    const lastDate = addCalendarDays(dates.at(-1), 1);
    const rows = await this.database.all(`
      SELECT date, start_time, duration_hours
      FROM bookings
      WHERE type = 'studio' AND date >= ? AND date <= ? AND status IN ('pending', 'confirmed')
    `, firstDate, lastDate);
    const busy = rows.map((row) => localInterval(row.date, row.start_time, row.duration_hours));
    busy.push(...await this.getGoogleIntervals(firstDate, lastDate));

    const days = dates.map((date) => {
      if (date < today) return { date, status: 'past', slots: [] };
      const hours = openingHoursFor(date);
      if (!hours) return { date, status: 'closed', slots: [] };
      const slots = [];
      const lastStart = hours.close - durationHours * 60;
      for (let start = hours.open; start <= lastStart && start < 24 * 60; start += studioSettings.slotMinutes) {
        if (date === today && start <= nowMinutes) continue;
        let interval;
        try {
          interval = localInterval(date, minutesToTime(start), durationHours);
        } catch {
          continue; // Heure sautée lors du passage à l'heure avancée.
        }
        if (!busy.some((other) => overlaps(other, interval))) slots.push(minutesToTime(start));
      }
      return { date, status: slots.length ? 'open' : 'full', slots };
    });
    return { ...calendar, days };
  }

  async getClient(userId) {
    return publicClient(await this.database.get(
      'SELECT email, display_name, artist_name, phone FROM users WHERE id = ?',
      userId
    ));
  }

  async createStudioBooking(userId, input) {
    const booking = studioBookingSchema.parse(input);
    const now = lavalDateTimeParts();
    const today = localDateString(now);
    if (booking.date < today) {
      throw new HttpError(400, 'invalid_booking_date', 'Choisis une date à venir.');
    }

    const startMinutes = timeToMinutes(booking.startTime);
    assertWithinOpeningHours(booking.date, startMinutes, booking.durationHours);
    let requestedInterval;
    try {
      requestedInterval = localInterval(booking.date, booking.startTime, booking.durationHours);
    } catch (error) {
      throw new HttpError(400, 'invalid_booking_time', error.message);
    }
    if (booking.date === today && startMinutes <= Number(now.hour) * 60 + Number(now.minute)) {
      throw new HttpError(400, 'invalid_booking_time', 'Choisis une heure future à Laval.');
    }

    const bookingRow = await this.database.transaction(async (transaction) => {
      if (transaction.dialect === 'postgres') {
        // Verrou commun à toutes les dates : une session de nuit touche deux jours.
        await transaction.get('SELECT pg_advisory_xact_lock(hashtext(?))', 'studio-bookings');
      }
      await this.assertCanRequest(userId, transaction);
      const busyIntervals = await this.getBusyIntervals(booking.date, transaction);
      if (busyIntervals.some((interval) => overlaps(interval, requestedInterval))) {
        throw new HttpError(409, 'booking_slot_taken', 'Ce créneau chevauche déjà une indisponibilité dans l’agenda du studio.');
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
        booking.durationHours * studioSettings.hourlyRate,
        booking.notes,
        createdAt
      );
      return transaction.get('SELECT * FROM bookings WHERE id = ?', id);
    });

    return this.announceRequest(publicBooking(bookingRow), userId);
  }

  // Sans limite, un seul compte pourrait bloquer tout le calendrier avec des demandes.
  async assertCanRequest(userId, database = this.database) {
    const row = await database.get(`
      SELECT COUNT(*) AS total
      FROM bookings
      WHERE user_id = ? AND status = 'pending' AND (type = 'remote_mix' OR date >= ?)
    `, userId, localDateString());
    if (Number(row.total) >= MAX_PENDING_REQUESTS) {
      throw new HttpError(409, 'too_many_requests', 'Tu as déjà 5 demandes en attente. Attends une réponse ou annule une demande.');
    }
  }

  async announceRequest(booking, userId) {
    if (this.mailer?.enabled) await this.mailer.bookingRequested(booking, await this.getClient(userId));
    return booking;
  }

  async createRemoteMixBooking(userId, input) {
    const booking = remoteMixBookingSchema.parse(input);
    await this.assertCanRequest(userId);
    const id = randomUUID();
    const createdAt = Date.now();
    await this.database.run(`
      INSERT INTO bookings (
        id, user_id, type, date, start_time, duration_hours,
        total_price, notes, file_path, status, created_at
      ) VALUES (?, ?, 'remote_mix', NULL, NULL, NULL, ?, ?, NULL, 'pending', ?)
    `, id, userId, studioSettings.remoteMixPrice, booking.notes, createdAt);

    return this.announceRequest(
      publicBooking(await this.database.get('SELECT * FROM bookings WHERE id = ?', id)),
      userId
    );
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
    const booking = publicBooking(bookingRow);
    if (this.mailer?.enabled) {
      await this.mailer.bookingCancelledByClient(booking, await this.getClient(userId));
    }
    return booking;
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
      client: publicClient(row)
    }));
  }

  async getAdminStats() {
    const row = await this.database.get(`
      SELECT
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
        SUM(CASE WHEN type = 'studio' THEN 1 ELSE 0 END) AS "studioTotal",
        SUM(CASE WHEN type = 'remote_mix' THEN 1 ELSE 0 END) AS "remoteMixTotal",
        SUM(CASE WHEN status IN ('confirmed', 'completed') THEN total_price ELSE 0 END) AS "confirmedRevenue"
      FROM bookings
    `);
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value ?? 0)]));
  }

  async updateBookingStatus(bookingId, adminUserId, input) {
    const { status } = statusUpdateSchema.parse(input);
    let createdEventId = '';
    let deletedEventBooking = null;
    let googleFailed = false;
    try {
      const result = await this.database.transaction(async (transaction) => {
        const lockClause = transaction.dialect === 'postgres' ? ' FOR UPDATE' : '';
        const booking = await transaction.get(`
          SELECT bookings.*, users.email, users.display_name, users.artist_name, users.phone
          FROM bookings
          JOIN users ON users.id = bookings.user_id
          WHERE bookings.id = ?
          ${lockClause}
        `, bookingId);
        if (!booking) throw new HttpError(404, 'booking_not_found', 'Réservation introuvable.');
        if (!STATUS_TRANSITIONS[booking.status]?.has(status)) {
          throw new HttpError(400, 'invalid_status_transition', `Transition ${booking.status} → ${status} interdite.`);
        }

        if (
          status === 'confirmed'
          && booking.type === 'studio'
          && localInterval(booking.date, booking.start_time, booking.duration_hours).end <= new Date()
        ) {
          throw new HttpError(400, 'booking_in_past', 'La date de cette demande est passée. Tu peux seulement la refuser.');
        }

        const client = {
          email: booking.email,
          display_name: booking.display_name,
          artist_name: booking.artist_name,
          phone: booking.phone
        };
        let googleEventId = booking.google_event_id;
        if (
          status === 'confirmed'
          && booking.type === 'studio'
          && this.googleCalendar?.enabled
          && !googleEventId
        ) {
          const eventIdToIgnore = this.googleCalendar.getStudioEventId?.(booking.id) ?? '';
          const busy = await this.getBusyIntervals(
            booking.date,
            transaction,
            booking.id,
            eventIdToIgnore
          );
          const requestedInterval = localInterval(booking.date, booking.start_time, booking.duration_hours);
          const overlapsCalendarEvent = busy.some((interval) => (
            interval.eventId !== booking.google_event_id && overlaps(interval, requestedInterval)
          ));
          if (overlapsCalendarEvent) {
            throw new HttpError(409, 'booking_slot_taken', 'Le créneau est maintenant occupé dans Google Calendar.');
          }
          // Une panne de Google n'empêche pas de répondre au client : la synchronisation l'ajoutera plus tard.
          try {
            createdEventId = await this.googleCalendar.createStudioEvent(booking, client);
            googleEventId = createdEventId;
          } catch (error) {
            reportGoogleFailure('ajout', error);
            googleFailed = true;
          }
        }
        if (
          status === 'cancelled'
          && booking.status === 'confirmed'
          && booking.type === 'studio'
          && this.googleCalendar?.enabled
        ) {
          googleEventId ??= this.googleCalendar.getStudioEventId?.(booking.id) ?? '';
        }
        if (status === 'cancelled' && googleEventId && this.googleCalendar?.enabled) {
          try {
            await this.googleCalendar.deleteEvent(googleEventId);
            deletedEventBooking = { booking, client };
            googleEventId = null;
          } catch (error) {
            reportGoogleFailure('suppression', error);
            googleFailed = true;
          }
        }

        const changedAt = Date.now();
        await transaction.run('UPDATE bookings SET status = ? WHERE id = ?', status, bookingId);
        // Avant la migration 005, la colonne n'existe pas : l'identifiant se recalcule depuis la réservation.
        if ('google_event_id' in booking && googleEventId !== booking.google_event_id) {
          await transaction.run('UPDATE bookings SET google_event_id = ? WHERE id = ?', googleEventId, bookingId);
        }
        await transaction.run(`
          INSERT INTO booking_status_logs (id, booking_id, admin_user_id, old_status, new_status, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `, randomUUID(), bookingId, adminUserId, booking.status, status, changedAt);
        return {
          booking: await transaction.get('SELECT * FROM bookings WHERE id = ?', bookingId),
          client: publicClient(booking),
          oldStatus: booking.status
        };
      });
      if (this.mailer?.enabled) {
        await this.mailer.bookingStatusChanged(publicBooking(result.booking), result.client);
      }
      return { ...publicBooking(result.booking), oldStatus: result.oldStatus, ...(googleFailed ? { googleFailed } : {}) };
    } catch (error) {
      if (createdEventId) {
        try {
          await this.googleCalendar.deleteEvent(createdEventId);
        } catch (cleanupError) {
          console.error('Impossible de supprimer l’événement Google Calendar après l’échec de la transaction :', googleProblem(cleanupError));
        }
      }
      if (deletedEventBooking) {
        try {
          await this.googleCalendar.createStudioEvent(deletedEventBooking.booking, deletedEventBooking.client);
        } catch (restoreError) {
          console.error('Impossible de restaurer l’événement Google Calendar après l’échec de la transaction :', googleProblem(restoreError));
        }
      }
      throw error;
    }
  }

  /** Ajoute à Google Agenda les sessions confirmées à venir qui n'y sont pas encore. */
  async syncGoogleCalendar() {
    if (!this.googleCalendar?.enabled) {
      throw new HttpError(409, 'calendar_off', 'Google Agenda n’est pas encore connecté.');
    }
    const rows = await this.database.all(`
      SELECT bookings.*, users.email, users.display_name, users.artist_name, users.phone
      FROM bookings
      JOIN users ON users.id = bookings.user_id
      WHERE bookings.type = 'studio' AND bookings.status = 'confirmed' AND bookings.date >= ?
      ORDER BY bookings.date
    `, localDateString());
    if (!rows.length) return { added: 0, total: 0 };
    try {
      return await this.addMissingGoogleEvents(rows);
    } catch (error) {
      reportGoogleFailure('synchronisation', error);
      throw new HttpError(502, 'calendar_failed', 'Google Agenda a refusé la synchronisation. Recharge la page pour voir la cause.');
    }
  }

  async addMissingGoogleEvents(rows) {
    const events = await this.googleCalendar.listBusyIntervals(rows[0].date, addCalendarDays(rows.at(-1).date, 1));
    const known = new Set(events.map(({ eventId }) => eventId));
    const missing = rows.filter((row) => !known.has(this.googleCalendar.getStudioEventId(row.id)));
    for (const booking of missing) {
      const eventId = await this.googleCalendar.createStudioEvent(booking, booking);
      if ('google_event_id' in booking) {
        await this.database.run('UPDATE bookings SET google_event_id = ? WHERE id = ?', eventId, booking.id);
      }
    }
    return { added: missing.length, total: rows.length };
  }

  async getGoogleCalendarState() {
    if (!this.googleCalendar?.enabled) return 'off';
    return this.googleCalendar.check();
  }

  /** Abonnement .ics du studio : demandes en attente et sessions confirmées. */
  async getStudioFeed() {
    const rows = await this.database.all(`
      SELECT bookings.*, users.display_name, users.artist_name
      FROM bookings
      JOIN users ON users.id = bookings.user_id
      WHERE bookings.type = 'studio'
        AND bookings.date >= ?
        AND bookings.status IN ('pending', 'confirmed', 'completed')
      ORDER BY bookings.date, bookings.start_time
    `, addCalendarDays(localDateString(), -60));
    return icsCalendar(rows.map((booking) => {
      const client = booking.artist_name || booking.display_name || 'Client';
      return icsEvent(booking, {
        summary: booking.status === 'pending' ? `À confirmer : ${client}` : `Session : ${client}`,
        description: `${booking.duration_hours} h, ${booking.total_price} $${booking.notes ? `\nNotes : ${booking.notes}` : ''}`
      });
    }), [
      'X-WR-CALNAME:Ghost Sound Studio',
      'X-WR-TIMEZONE:America/Toronto',
      'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
      'X-PUBLISHED-TTL:PT1H'
    ]);
  }

  async getBookingCalendar(id, requesterId, isAdmin = false, lang = 'fr') {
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
    return createIcs(booking, lang);
  }
}
