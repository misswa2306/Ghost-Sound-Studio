import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { AuthService } from '../src/auth-service.mjs';
import { BookingService } from '../src/booking-service.mjs';
import { createSqliteDatabase } from '../src/database.mjs';
import { Mailer } from '../src/mailer.mjs';
import { createCalendarFeedToken, isCalendarFeedTokenValid } from '../src/security.mjs';
import { openingHoursFor, studioSettings } from '../src/studio-settings.mjs';

const migrationsRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
const secret = 'test-secret-that-is-at-least-32-bytes';

async function createFixture(context, { migrations = ['001-auth.sql', '002-bookings.sql', '003-booking-workflow.sql', '005-booking-google-calendar.sql'], mail = true, googleCalendar = null } = {}) {
  const database = createSqliteDatabase(new Database(':memory:'));
  for (const name of migrations) await database.exec(await readFile(path.join(migrationsRoot, name), 'utf8'));
  context.after(() => database.close());
  const sent = [];
  const mailer = new Mailer({
    transport: mail ? { sendMail: async (message) => { sent.push(message); } } : null,
    from: 'studio@example.com',
    studioRecipients: ['studio@example.com'],
    siteUrl: 'https://studio.example'
  });
  const auth = new AuthService({ database, secret, mailer });
  const bookings = new BookingService({ database, mailer, googleCalendar });
  const { user, sessionToken } = await auth.register({
    email: 'artist@example.com', password: 'premier-mdp', confirmPassword: 'premier-mdp'
  }, '127.0.0.1');
  sent.length = 0;
  return { database, auth, bookings, sent, user, sessionToken };
}

test('overnight sessions block the next morning, and touching sessions are allowed', async (context) => {
  const { bookings, user } = await createFixture(context);
  const night = await bookings.createStudioBooking(user.id, { date: '2099-04-30', startTime: '23:00', durationHours: 4 });
  assert.equal(night.totalPrice, 240);
  await assert.rejects(
    () => bookings.createStudioBooking(user.id, { date: '2099-05-01', startTime: '02:00', durationHours: 2 }),
    /chevauche déjà/
  );
  await assert.rejects(
    () => bookings.createStudioBooking(user.id, { date: '2099-04-30', startTime: '22:00', durationHours: 2 }),
    /chevauche déjà/
  );
  await bookings.createStudioBooking(user.id, { date: '2099-05-01', startTime: '03:00', durationHours: 2 });

  const may = await bookings.getMonthCalendar({ month: '2099-05', durationHours: 2 });
  assert.equal(may.days.length, 31);
  assert.equal(may.days[0].slots[0], '05:00');
  const april = await bookings.getMonthCalendar({ month: '2099-04', durationHours: 2 });
  assert.equal(april.days[29].slots.at(-1), '21:00');
});

test('the month calendar hides past days and past hours in Laval time', async (context) => {
  const { bookings } = await createFixture(context);
  // 02:10 UTC le 16 correspond encore au 15 janvier à 21 h 10 à Laval.
  const calendar = await bookings.getMonthCalendar({ month: '2099-01', durationHours: 2 }, new Date('2099-01-16T02:10:00.000Z'));
  assert.equal(calendar.today, '2099-01-15');
  assert.equal(calendar.days[13].status, 'past');
  assert.equal(calendar.days[14].slots[0], '21:30');
  assert.equal(calendar.days[15].slots[0], '00:00');
});

test('the month calendar asks Google once for the whole month', async (context) => {
  const calls = [];
  const { bookings } = await createFixture(context, {
    googleCalendar: {
      enabled: true,
      async listBusyIntervals(...dates) {
        calls.push(dates);
        return [{ eventId: 'day-off', start: new Date('2099-06-10T04:00:00.000Z'), end: new Date('2099-06-11T04:00:00.000Z') }];
      }
    }
  });
  const calendar = await bookings.getMonthCalendar({ month: '2099-06', durationHours: 2 });
  assert.deepEqual(calls, [['2099-05-31', '2099-07-01']]);
  assert.equal(calendar.days[9].status, 'full');
  assert.equal(calendar.days[8].slots.at(-1), '22:00');
});

test('opening hours handle closed days and closing times', () => {
  const settings = {
    ...studioSettings,
    openingHours: { ...studioSettings.openingHours, sunday: null, monday: { open: '10:00', close: '22:00' } }
  };
  assert.equal(openingHoursFor('2099-05-10', settings), null); // dimanche
  assert.deepEqual(openingHoursFor('2099-05-11', settings), { open: 600, close: 1320 });
  assert.equal(openingHoursFor('2099-05-09', settings).close, 1440); // samedi, puis fermé dimanche
});

test('start times off the half-hour grid are rejected', async (context) => {
  const { bookings, user } = await createFixture(context);
  await assert.rejects(
    () => bookings.createStudioBooking(user.id, { date: '2099-04-15', startTime: '14:10', durationHours: 2 }),
    /heures proposées/
  );
});

test('status changes work before the Google Calendar migration is applied', async (context) => {
  const { bookings, user } = await createFixture(context, {
    migrations: ['001-auth.sql', '002-bookings.sql', '003-booking-workflow.sql']
  });
  const booking = await bookings.createStudioBooking(user.id, { date: '2099-04-15', startTime: '14:00', durationHours: 2 });
  assert.equal((await bookings.updateBookingStatus(booking.id, user.id, { status: 'confirmed' })).status, 'confirmed');
  assert.equal((await bookings.updateBookingStatus(booking.id, user.id, { status: 'completed' })).status, 'completed');
  assert.equal((await bookings.getAdminStats()).confirmedRevenue, 120);
});

test('booking emails reach the client and the studio, and a mail failure never blocks a booking', async (context) => {
  const { bookings, sent, user } = await createFixture(context);
  const booking = await bookings.createStudioBooking(user.id, { date: '2099-04-15', startTime: '14:00', durationHours: 2 });
  assert.deepEqual(sent.map(({ to }) => to[0]).sort(), ['artist@example.com', 'studio@example.com']);
  await bookings.updateBookingStatus(booking.id, user.id, { status: 'confirmed' });
  assert.match(sent.at(-1).subject, /confirmée/);

  context.mock.method(console, 'error', () => {});
  bookings.mailer.transport = { sendMail: async () => { throw new Error('SMTP indisponible'); } };
  assert.equal((await bookings.createRemoteMixBooking(user.id, { notes: '' })).status, 'pending');
});

test('password reset links work once, expire, and close open sessions', async (context) => {
  const { auth, sent, sessionToken } = await createFixture(context);
  assert.deepEqual(await auth.requestPasswordReset({ email: 'inconnu@example.com' }, '127.0.0.1'), { ok: true });
  assert.equal(sent.length, 0);
  await auth.requestPasswordReset({ email: 'artist@example.com' }, '127.0.0.1');
  const token = /#token=(\S+)/.exec(sent[0].text)[1];
  const input = { token, password: 'nouveau-mdp', confirmPassword: 'nouveau-mdp' };

  await assert.rejects(() => auth.resetPassword({ ...input, token: `${token}x` }, '127.0.0.1'), /plus valide/);
  const [id, expires, signature] = token.split('.');
  await assert.rejects(() => auth.resetPassword({ ...input, token: `${id}.${Number(expires) + 1}.${signature}` }, '127.0.0.1'), /plus valide/);

  await auth.resetPassword(input, '127.0.0.1');
  assert.equal(await auth.getSession(sessionToken), null);
  await assert.rejects(() => auth.resetPassword(input, '127.0.0.1'), /plus valide/);
  assert.equal((await auth.login({ email: 'artist@example.com', password: 'nouveau-mdp' }, '127.0.0.1')).ok, true);

  await auth.requestPasswordReset({ email: 'artist@example.com' }, '127.0.0.1');
  const lateToken = /#token=(\S+)/.exec(sent.at(-1).text)[1];
  context.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61 * 60 * 1000 });
  await assert.rejects(() => auth.resetPassword({ ...input, token: lateToken }, '127.0.0.1'), /plus valide/);
});

test('password reset explains itself when email is not configured', async (context) => {
  const { auth } = await createFixture(context, { mail: false });
  await assert.rejects(() => auth.requestPasswordReset({ email: 'artist@example.com' }, '127.0.0.1'), /pas encore activé/);
});

test('changing the password keeps the current session and closes the others', async (context) => {
  const { auth, user, sessionToken } = await createFixture(context);
  const other = await auth.login({ email: 'artist@example.com', password: 'premier-mdp' }, '127.0.0.1');
  await auth.changePassword(user.id, {
    currentPassword: 'premier-mdp', newPassword: 'nouveau-mdp', confirmNewPassword: 'nouveau-mdp'
  }, '127.0.0.1', sessionToken);
  assert.equal((await auth.getSession(sessionToken)).id, user.id);
  assert.equal(await auth.getSession(other.sessionToken), null);
});

test('the studio feed lists requests and confirmed sessions, not declined ones', async (context) => {
  const { bookings, user } = await createFixture(context);
  const pending = await bookings.createStudioBooking(user.id, { date: '2099-06-01', startTime: '23:00', durationHours: 2, notes: 'é'.repeat(100) });
  const confirmed = await bookings.createStudioBooking(user.id, { date: '2099-06-03', startTime: '10:00', durationHours: 2 });
  const rejected = await bookings.createStudioBooking(user.id, { date: '2099-06-04', startTime: '10:00', durationHours: 2 });
  await bookings.updateBookingStatus(confirmed.id, user.id, { status: 'confirmed' });
  await bookings.updateBookingStatus(rejected.id, user.id, { status: 'rejected' });
  const feed = await bookings.getStudioFeed();
  assert.match(feed, new RegExp(`UID:${pending.id}`));
  assert.match(feed, /DTSTART;TZID=America\/Toronto:20990601T230000\r\nDTEND;TZID=America\/Toronto:20990602T010000/);
  assert.match(feed, /STATUS:TENTATIVE/);
  assert.match(feed, /STATUS:CONFIRMED/);
  assert.ok(!feed.includes(rejected.id));
  assert.ok(feed.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(feed.replace(/\r\n /g, '').includes('é'.repeat(100)));
});

test('the feed token depends on the secret', () => {
  const token = createCalendarFeedToken(secret);
  assert.ok(isCalendarFeedTokenValid(token, secret));
  assert.ok(!isCalendarFeedTokenValid(token, `${secret}-2`));
  assert.ok(!isCalendarFeedTokenValid('é', secret));
});

test('sync adds only the confirmed sessions Google does not have, without the migration', async (context) => {
  const events = new Set();
  const googleCalendar = {
    enabled: false,
    getStudioEventId: (id) => `gss${id}`,
    listBusyIntervals: async () => [...events].map((eventId) => ({ eventId, start: new Date(0), end: new Date(0) })),
    createStudioEvent: async (booking) => { events.add(`gss${booking.id}`); return `gss${booking.id}`; },
    deleteEvent: async (eventId) => { events.delete(eventId); }
  };
  const { bookings, user } = await createFixture(context, {
    migrations: ['001-auth.sql', '002-bookings.sql', '003-booking-workflow.sql'], googleCalendar
  });
  const booking = await bookings.createStudioBooking(user.id, { date: '2099-06-01', startTime: '10:00', durationHours: 2 });
  await bookings.createStudioBooking(user.id, { date: '2099-06-02', startTime: '10:00', durationHours: 2 });
  await bookings.updateBookingStatus(booking.id, user.id, { status: 'confirmed' });
  await assert.rejects(() => bookings.syncGoogleCalendar(), /pas encore connecté/);
  googleCalendar.enabled = true;
  assert.deepEqual(await bookings.syncGoogleCalendar(), { added: 1, total: 1 });
  assert.deepEqual(await bookings.syncGoogleCalendar(), { added: 0, total: 1 });
  await bookings.updateBookingStatus(booking.id, user.id, { status: 'cancelled' });
  assert.equal(events.size, 0);
});

test('one account cannot hold more than five pending requests', async (context) => {
  const { bookings, user } = await createFixture(context);
  for (let day = 1; day <= 5; day += 1) {
    await bookings.createStudioBooking(user.id, { date: `2099-06-0${day}`, startTime: '10:00', durationHours: 2 });
  }
  await assert.rejects(() => bookings.createRemoteMixBooking(user.id, { notes: '' }), /5 demandes en attente/);
});

test('a request whose date has passed can be declined but not confirmed', async (context) => {
  const { database, bookings, user } = await createFixture(context);
  const booking = await bookings.createStudioBooking(user.id, { date: '2099-06-01', startTime: '10:00', durationHours: 2 });
  await database.run('UPDATE bookings SET date = ? WHERE id = ?', '2020-01-01', booking.id);
  await assert.rejects(() => bookings.updateBookingStatus(booking.id, user.id, { status: 'confirmed' }), /est passée/);
  assert.equal((await bookings.updateBookingStatus(booking.id, user.id, { status: 'rejected' })).status, 'rejected');
});

test('a Google failure never blocks bookings or studio replies', async (context) => {
  const fail = async () => { throw new Error('secret-detail'); };
  const googleCalendar = {
    enabled: true, getStudioEventId: (id) => `gss${id}`, listBusyIntervals: fail, createStudioEvent: fail, deleteEvent: fail
  };
  const logs = context.mock.method(console, 'error', () => {});
  const { bookings, user } = await createFixture(context, { googleCalendar });
  const month = await bookings.getMonthCalendar({ month: '2099-06', durationHours: 2 });
  assert.ok(month.days.every((day) => day.status === 'open'));
  const booking = await bookings.createStudioBooking(user.id, { date: '2099-06-01', startTime: '10:00', durationHours: 2 });
  await assert.rejects(
    () => bookings.createStudioBooking(user.id, { date: '2099-06-01', startTime: '11:00', durationHours: 2 }),
    /chevauche déjà/
  );
  const confirmed = await bookings.updateBookingStatus(booking.id, user.id, { status: 'confirmed' });
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.googleFailed, true);
  await assert.rejects(() => bookings.syncGoogleCalendar(), /refusé la synchronisation/);
  const cancelled = await bookings.updateBookingStatus(booking.id, user.id, { status: 'cancelled' });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.googleFailed, true);
  assert.ok(logs.mock.calls.length > 0);
  assert.ok(!JSON.stringify(logs.mock.calls.map((call) => call.arguments)).includes('secret-detail'));
});
