import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { BookingService } from '../src/booking-service.mjs';
import { createSqliteDatabase } from '../src/database.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsRoot = path.join(projectRoot, 'db', 'migrations');

async function createFixture({ sendBookingStatusEmail } = {}) {
  const uploadsRoot = await mkdtemp(path.join(os.tmpdir(), 'gss-booking-test-'));
  const nativeDatabase = new Database(':memory:');
  nativeDatabase.pragma('foreign_keys = ON');
  const database = createSqliteDatabase(nativeDatabase);
  await database.exec(await readFile(path.join(migrationsRoot, '001-auth.sql'), 'utf8'));
  await database.exec(await readFile(path.join(migrationsRoot, '002-bookings.sql'), 'utf8'));
  await database.exec(await readFile(path.join(migrationsRoot, '003-booking-workflow.sql'), 'utf8'));
  const userIds = ['artist-one', 'artist-two'];
  for (const id of userIds) {
    await database.run(`
      INSERT INTO users (id, email, password_hash, email_verified, created_at)
      VALUES (?, ?, 'test-hash', 1, ?)
    `, id, `${id}@example.com`, Date.now());
  }

  return {
    database,
    service: new BookingService({ database, uploadsRoot, sendBookingStatusEmail }),
    uploadsRoot,
    userIds,
    async cleanup() {
      await database.close();
      await rm(uploadsRoot, { recursive: true, force: true });
    }
  };
}

test('creates a studio booking at the server-calculated rate and lists it only for its owner', async () => {
  const fixture = await createFixture();
  try {
    const booking = await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-04-15',
      startTime: '14:30',
      durationHours: '3',
      notes: 'Enregistrer un single.'
    });
    assert.equal(booking.type, 'studio');
    assert.equal(booking.totalPrice, 180);
    assert.equal(booking.status, 'pending');
    assert.equal(booking.durationHours, 3);
    assert.equal((await fixture.service.listUserBookings(fixture.userIds[0]))[0].id, booking.id);
    assert.deepEqual(await fixture.service.listUserBookings(fixture.userIds[1]), []);
  } finally {
    await fixture.cleanup();
  }
});

test('enforces studio duration limits and rejects overlapping bookings', async () => {
  const fixture = await createFixture();
  try {
    await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-04-15',
      startTime: '14:00',
      durationHours: '2',
      notes: ''
    });

    await assert.rejects(
      () => fixture.service.createStudioBooking(fixture.userIds[1], {
        date: '2099-04-15',
        startTime: '15:00',
        durationHours: '2',
        notes: ''
      }),
      /chevauche déjà/
    );
    await assert.rejects(
      () => fixture.service.createStudioBooking(fixture.userIds[1], {
        date: '2099-04-15',
        startTime: '16:00',
        durationHours: '1',
        notes: ''
      })
    );
    await assert.rejects(
      () => fixture.service.createStudioBooking(fixture.userIds[1], {
        date: '2099-04-15',
        startTime: '16:00',
        durationHours: '366000000',
        notes: ''
      })
    );
    const maximumDurationBooking = await fixture.service.createStudioBooking(fixture.userIds[1], {
      date: '2099-04-16',
      startTime: '08:00',
      durationHours: '10',
      notes: ''
    });
    assert.equal(maximumDurationBooking.durationHours, 10);
    assert.equal(maximumDurationBooking.totalPrice, 600);
    assert.equal((await fixture.service.listUserBookings(fixture.userIds[0])).length, 1);
  } finally {
    await fixture.cleanup();
  }
});

test('creates an 80-dollar remote mix request without a date, duration, or uploaded stems', async () => {
  const fixture = await createFixture();
  try {
    const booking = await fixture.service.createRemoteMixBooking(fixture.userIds[0], {
      notes: 'Mix vocal.'
    });

    assert.equal(booking.type, 'remote_mix');
    assert.equal(booking.totalPrice, 80);
    assert.equal(booking.hasFile, false);
    assert.equal(booking.date, null);
    assert.equal(booking.durationHours, null);
    assert.equal(booking.startTime, null);
    assert.equal(booking.notes, 'Mix vocal.');
    assert.equal((await fixture.service.listUserBookings(fixture.userIds[0]))[0].id, booking.id);
    assert.deepEqual(await fixture.service.listUserBookings(fixture.userIds[1]), []);
  } finally {
    await fixture.cleanup();
  }
});

test('admin rejection frees a studio slot and logs the status transition', async () => {
  const fixture = await createFixture();
  try {
    const request = await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-05-10',
      startTime: '10:00',
      durationHours: '2',
      notes: ''
    });
    await assert.rejects(
      () => fixture.service.createStudioBooking(fixture.userIds[1], {
        date: '2099-05-10',
        startTime: '10:00',
        durationHours: '2',
        notes: ''
      }),
      /chevauche déjà/
    );

    const rejected = await fixture.service.updateBookingStatus(request.id, fixture.userIds[1], { status: 'rejected' });
    assert.equal(rejected.status, 'rejected');
    const replacement = await fixture.service.createStudioBooking(fixture.userIds[1], {
      date: '2099-05-10',
      startTime: '10:00',
      durationHours: '2',
      notes: ''
    });
    assert.equal(replacement.status, 'pending');
    assert.deepEqual(
      await fixture.database.get('SELECT old_status, new_status FROM booking_status_logs WHERE booking_id = ?', request.id),
      { old_status: 'pending', new_status: 'rejected' }
    );
  } finally {
    await fixture.cleanup();
  }
});

test('rejects backward status transitions and preserves the current status', async () => {
  const fixture = await createFixture();
  try {
    const booking = await fixture.service.createRemoteMixBooking(fixture.userIds[0], { notes: '' });
    await fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'rejected' });
    await assert.rejects(
      () => fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'confirmed' }),
      /Transition rejected/
    );
    assert.equal((await fixture.service.listUserBookings(fixture.userIds[0]))[0].status, 'rejected');
    await assert.rejects(
      () => fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'made_up' })
    );
  } finally {
    await fixture.cleanup();
  }
});

test('confirmed booking may complete or cancel, but completed bookings stay final', async () => {
  const fixture = await createFixture();
  try {
    const completed = await fixture.service.createRemoteMixBooking(fixture.userIds[0], { notes: '' });
    await fixture.service.updateBookingStatus(completed.id, fixture.userIds[1], { status: 'confirmed' });
    assert.equal(
      (await fixture.service.updateBookingStatus(completed.id, fixture.userIds[1], { status: 'completed' })).status,
      'completed'
    );
    await assert.rejects(
      () => fixture.service.updateBookingStatus(completed.id, fixture.userIds[1], { status: 'cancelled' }),
      /Transition completed/
    );

    const cancelled = await fixture.service.createRemoteMixBooking(fixture.userIds[0], { notes: '' });
    await fixture.service.updateBookingStatus(cancelled.id, fixture.userIds[1], { status: 'confirmed' });
    assert.equal(
      (await fixture.service.updateBookingStatus(cancelled.id, fixture.userIds[1], { status: 'cancelled' })).status,
      'cancelled'
    );
  } finally {
    await fixture.cleanup();
  }
});

test('client can cancel only their own pending booking', async () => {
  const fixture = await createFixture();
  try {
    const pending = await fixture.service.createRemoteMixBooking(fixture.userIds[0], { notes: '' });
    await assert.rejects(
      () => fixture.service.cancelUserBooking(fixture.userIds[1], pending.id),
      /introuvable/
    );
    assert.equal((await fixture.service.cancelUserBooking(fixture.userIds[0], pending.id)).status, 'cancelled');

    const confirmed = await fixture.service.createRemoteMixBooking(fixture.userIds[0], { notes: '' });
    await fixture.service.updateBookingStatus(confirmed.id, fixture.userIds[1], { status: 'confirmed' });
    await assert.rejects(
      () => fixture.service.cancelUserBooking(fixture.userIds[0], confirmed.id),
      /Seule une demande en attente/
    );
  } finally {
    await fixture.cleanup();
  }
});

test('generates a local-time ICS only for an owner or admin eligible studio booking', async () => {
  const fixture = await createFixture();
  try {
    const booking = await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-05-10',
      startTime: '14:30',
      durationHours: '2',
      notes: ''
    });
    const ics = await fixture.service.getBookingCalendar(booking.id, fixture.userIds[0]);
    assert.match(ics, /BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /TZID=America\/Toronto:20990510T143000/);
    assert.match(ics, /TZID=America\/Toronto:20990510T163000/);
    assert.match(ics, /END:VCALENDAR\r\n$/);
    await assert.rejects(
      () => fixture.service.getBookingCalendar(booking.id, fixture.userIds[1]),
      /introuvable/
    );
    await fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'rejected' });
    const rejectedIcs = await fixture.service.getBookingCalendar(booking.id, fixture.userIds[0]);
    assert.match(rejectedIcs, /SUMMARY:Session studio/);
    assert.match(rejectedIcs, /DESCRIPTION:Réservation refusée/);
  } finally {
    await fixture.cleanup();
  }
});

test('admin filters and statistics use persisted booking data', async () => {
  const fixture = await createFixture();
  try {
    const studio = await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-05-10',
      startTime: '10:00',
      durationHours: '2',
      notes: ''
    });
    const mix = await fixture.service.createRemoteMixBooking(fixture.userIds[1], { notes: '' });
    await fixture.service.updateBookingStatus(studio.id, fixture.userIds[1], { status: 'confirmed' });

    assert.equal((await fixture.service.listAdminBookings({ type: 'studio', status: 'confirmed' })).length, 1);
    assert.equal((await fixture.service.listAdminBookings({ type: 'remote_mix' }))[0].client.email, 'artist-two@example.com');
    assert.deepEqual(await fixture.service.getAdminStats(), {
      pending: 1,
      confirmed: 1,
      studioTotal: 1,
      remoteMixTotal: 1,
      confirmedRevenue: 120
    });
    assert.equal((await fixture.service.listAdminBookings({ status: 'pending' }))[0].id, mix.id);
  } finally {
    await fixture.cleanup();
  }
});

test('status notification failures are logged without undoing the admin update', async () => {
  const fixture = await createFixture({
    sendBookingStatusEmail: async () => {
      throw new Error('test email failure');
    }
  });
  const originalError = console.error;
  const loggedErrors = [];
  console.error = (...values) => loggedErrors.push(values);
  try {
    const booking = await fixture.service.createRemoteMixBooking(fixture.userIds[0], { notes: '' });
    const updated = await fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'confirmed' });
    assert.equal(updated.status, 'confirmed');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal((await fixture.service.listUserBookings(fixture.userIds[0]))[0].status, 'confirmed');
    assert.match(loggedErrors[0][0], /Échec de notification/);
  } finally {
    console.error = originalError;
    await fixture.cleanup();
  }
});
