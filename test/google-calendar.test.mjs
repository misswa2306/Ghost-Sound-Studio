import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGoogleCalendarService, GoogleCalendarService } from '../src/google-calendar.mjs';
import { formatDateTimeInStudioZone, zonedDateTimeToUtc } from '../src/time-zone.mjs';

function createCalendar(events = []) {
  const calls = { list: [], insert: [], get: [], delete: [] };
  return {
    calls,
    events: {
      async list(input) {
        calls.list.push(input);
        return { data: { items: events } };
      },
      async insert(input) {
        calls.insert.push(input);
        return { data: { id: input.requestBody.id } };
      },
      async get(input) {
        calls.get.push(input);
        return { data: { id: input.eventId } };
      },
      async delete(input) {
        calls.delete.push(input);
      }
    }
  };
}

test('converts studio local times using Toronto standard and daylight offsets', () => {
  assert.equal(zonedDateTimeToUtc('2026-01-15', '12:00').toISOString(), '2026-01-15T17:00:00.000Z');
  assert.equal(zonedDateTimeToUtc('2026-07-15', '12:00').toISOString(), '2026-07-15T16:00:00.000Z');
  assert.deepEqual(
    formatDateTimeInStudioZone(zonedDateTimeToUtc('2026-07-15', '12:00')),
    { date: '2026-07-15', time: '12:00' }
  );
  assert.throws(() => zonedDateTimeToUtc('2026-03-08', '02:30'), /Cette heure n’existe pas/);
});

test('lists timed and all-day busy events while ignoring cancelled and transparent events', async () => {
  const calendar = createCalendar([
    {
      id: 'timed-event',
      summary: 'Private event title',
      start: { dateTime: '2099-06-01T17:00:00.000Z' },
      end: { dateTime: '2099-06-01T18:00:00.000Z' }
    },
    {
      id: 'all-day',
      start: { date: '2099-06-01' },
      end: { date: '2099-06-02' }
    },
    {
      id: 'cancelled',
      status: 'cancelled',
      start: { dateTime: '2099-06-01T19:00:00.000Z' },
      end: { dateTime: '2099-06-01T20:00:00.000Z' }
    },
    {
      id: 'free',
      transparency: 'transparent',
      start: { dateTime: '2099-06-01T20:00:00.000Z' },
      end: { dateTime: '2099-06-01T21:00:00.000Z' }
    }
  ]);
  const service = new GoogleCalendarService({ calendarId: 'studio@example.com', calendar });

  const intervals = await service.listBusyIntervals('2099-06-01');

  assert.deepEqual(intervals.map(({ eventId }) => eventId), ['timed-event', 'all-day']);
  assert.equal(formatDateTimeInStudioZone(intervals[0].start).time, '13:00');
  assert.equal(calendar.calls.list[0].calendarId, 'studio@example.com');
  assert.equal(calendar.calls.list[0].singleEvents, true);
  assert.match(calendar.calls.list[0].timeMin, /Z$/);
  assert.match(calendar.calls.list[0].timeMax, /Z$/);
});

test('creates idempotent studio events with client details and Toronto timezone', async () => {
  const calendar = createCalendar();
  const service = new GoogleCalendarService({ calendarId: 'studio@example.com', calendar });
  const booking = {
    id: 'a90bced1-6878-4a33-9133-23bb96e2d996',
    date: '2099-06-01',
    start_time: '13:00',
    duration_hours: 2,
    notes: 'Enregistrer un single.'
  };
  const client = {
    email: 'artist@example.com',
    artist_name: 'Void Artist',
    display_name: 'Void',
    phone: '555-0100'
  };

  const eventId = await service.createStudioEvent(booking, client);

  assert.equal(eventId, 'gssa90bced168784a33913323bb96e2d996');
  assert.equal(calendar.calls.insert[0].requestBody.summary, 'Session studio — Void Artist');
  assert.match(calendar.calls.insert[0].requestBody.description, /artist@example\.com/);
  assert.match(calendar.calls.insert[0].requestBody.description, /555-0100/);
  assert.match(calendar.calls.insert[0].requestBody.description, /Enregistrer un single/);
  assert.equal(calendar.calls.insert[0].requestBody.start.timeZone, 'America/Toronto');
  assert.equal(calendar.calls.insert[0].requestBody.start.dateTime, '2099-06-01T17:00:00.000Z');
  assert.equal(calendar.calls.insert[0].requestBody.end.dateTime, '2099-06-01T19:00:00.000Z');
});

test('reuses deterministic event IDs after an insert retry and makes deletion idempotent', async () => {
  const calendar = createCalendar();
  calendar.events.insert = async (input) => {
    calendar.calls.insert.push(input);
    throw Object.assign(new Error('Already exists.'), { code: 409 });
  };
  calendar.events.delete = async (input) => {
    calendar.calls.delete.push(input);
    throw Object.assign(new Error('Already deleted.'), { code: 404 });
  };
  const service = new GoogleCalendarService({ calendarId: 'studio@example.com', calendar });

  const eventId = await service.createStudioEvent({
    id: 'a90bced1-6878-4a33-9133-23bb96e2d996',
    date: '2099-06-01',
    start_time: '13:00',
    duration_hours: 2,
    notes: ''
  }, { email: 'artist@example.com' });

  assert.equal(eventId, 'gssa90bced168784a33913323bb96e2d996');
  assert.equal(calendar.calls.get.length, 1);
  await assert.doesNotReject(() => service.deleteEvent(eventId));
});

test('normalizes escaped private-key newlines when creating the service account client', () => {
  let authArguments;
  const googleClient = {
    auth: {
      JWT: class {
        constructor(...args) {
          authArguments = args;
        }
      }
    },
    calendar: () => ({ events: {} })
  };
  const service = createGoogleCalendarService({
    googleCalendarEnabled: true,
    GOOGLE_CALENDAR_ID: 'studio@example.com',
    GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service-account@example.iam.gserviceaccount.com',
    GOOGLE_PRIVATE_KEY: 'first\\nsecond\\n'
  }, googleClient);

  assert.equal(service.enabled, true);
  assert.equal(authArguments[0], 'service-account@example.iam.gserviceaccount.com');
  assert.equal(authArguments[2], 'first\nsecond\n');
  assert.deepEqual(authArguments[3], ['https://www.googleapis.com/auth/calendar']);
});

