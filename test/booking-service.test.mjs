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

async function createFixture({ googleCalendar = null } = {}) {
  const uploadsRoot = await mkdtemp(path.join(os.tmpdir(), 'gss-booking-test-'));
  const nativeDatabase = new Database(':memory:');
  nativeDatabase.pragma('foreign_keys = ON');
  const database = createSqliteDatabase(nativeDatabase);
  await database.exec(await readFile(path.join(migrationsRoot, '001-auth.sql'), 'utf8'));
  await database.exec(await readFile(path.join(migrationsRoot, '002-bookings.sql'), 'utf8'));
  await database.exec(await readFile(path.join(migrationsRoot, '003-booking-workflow.sql'), 'utf8'));
  await database.exec(await readFile(path.join(migrationsRoot, '005-booking-google-calendar.sql'), 'utf8'));
  const userIds = ['artist-one', 'artist-two'];
  for (const id of userIds) {
    await database.run(`
      INSERT INTO users (id, email, password_hash, email_verified, created_at)
      VALUES (?, ?, 'test-hash', 1, ?)
    `, id, `${id}@example.com`, Date.now());
  }

  return {
    database,
    service: new BookingService({ database, googleCalendar }),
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
      startTime: '10:00',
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

test('merges database and Google busy intervals and checks the requested duration', async () => {
  const calendar = {
    enabled: true,
    async listBusyIntervals() {
      return [{
        eventId: 'personal-block',
        start: new Date('2099-04-15T18:00:00.000Z'),
        end: new Date('2099-04-15T20:00:00.000Z')
      }];
    }
  };
  const fixture = await createFixture({ googleCalendar: calendar });
  try {
    await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-04-15',
      startTime: '10:00',
      durationHours: '2',
      notes: ''
    });

    const availability = await fixture.service.getAvailability({ date: '2099-04-15' });
    assert.deepEqual(availability.busy, [
      { start: '10:00', end: '12:00', source: 'site' },
      { start: '14:00', end: '16:00', source: 'google' }
    ]);
    assert.equal((await fixture.service.getAvailability({
      date: '2099-04-15',
      startTime: '11:00',
      durationHours: '2'
    })).available, false);
    assert.equal((await fixture.service.getAvailability({
      date: '2099-04-15',
      startTime: '13:00',
      durationHours: '2'
    })).available, false);
    assert.equal((await fixture.service.getAvailability({
      date: '2099-04-15',
      startTime: '16:00',
      durationHours: '2'
    })).available, true);
    await assert.rejects(
      () => fixture.service.createStudioBooking(fixture.userIds[1], {
        date: '2099-04-15',
        startTime: '15:00',
        durationHours: '2',
        notes: ''
      }),
      /Google Calendar|agenda du studio/
    );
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

test('booking status updates persist without an email delivery integration', async () => {
  const fixture = await createFixture();
  try {
    const booking = await fixture.service.createRemoteMixBooking(fixture.userIds[0], { notes: '' });
    const updated = await fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'confirmed' });
    assert.equal(updated.status, 'confirmed');
    assert.equal((await fixture.service.listUserBookings(fixture.userIds[0]))[0].status, 'confirmed');
  } finally {
    await fixture.cleanup();
  }
});

test('admin confirmation creates and stores a Google event, and cancellation deletes it', async () => {
  const calls = { created: [], deleted: [] };
  const calendar = {
    enabled: true,
    async listBusyIntervals() {
      return [];
    },
    async createStudioEvent(booking, client) {
      calls.created.push({ booking, client });
      return 'google-event-123';
    },
    async deleteEvent(eventId) {
      calls.deleted.push(eventId);
    }
  };
  const fixture = await createFixture({ googleCalendar: calendar });
  try {
    await fixture.database.run(
      'UPDATE users SET display_name = ?, artist_name = ?, phone = ? WHERE id = ?',
      'Artist Display',
      'Artist Name',
      '555-0100',
      fixture.userIds[0]
    );
    const booking = await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-06-01',
      startTime: '13:00',
      durationHours: '2',
      notes: 'Enregistrer un single.'
    });

    await fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'confirmed' });

    assert.equal(calls.created.length, 1);
    assert.equal(calls.created[0].client.artist_name, 'Artist Name');
    assert.equal(calls.created[0].client.email, 'artist-one@example.com');
    assert.equal(
      (await fixture.database.get('SELECT google_event_id FROM bookings WHERE id = ?', booking.id)).google_event_id,
      'google-event-123'
    );

    await fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'cancelled' });

    assert.deepEqual(calls.deleted, ['google-event-123']);
    assert.equal(
      (await fixture.database.get('SELECT google_event_id FROM bookings WHERE id = ?', booking.id)).google_event_id,
      null
    );
  } finally {
    await fixture.cleanup();
  }
});

test('admin confirmation rechecks external busy events before creating a studio event', async () => {
  let eventCreationCount = 0;
  const fixture = await createFixture();
  try {
    const booking = await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-06-01',
      startTime: '13:00',
      durationHours: '2',
      notes: ''
    });
    fixture.service.googleCalendar = {
      enabled: true,
      async listBusyIntervals() {
        return [{
          eventId: 'new-google-block',
          start: new Date('2099-06-01T17:00:00.000Z'),
          end: new Date('2099-06-01T19:00:00.000Z')
        }];
      },
      async createStudioEvent() {
        eventCreationCount += 1;
        return 'unexpected-event';
      },
      async deleteEvent() {}
    };

    await assert.rejects(
      () => fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'confirmed' }),
      /occupé dans Google Calendar/
    );
    assert.equal(eventCreationCount, 0);
    assert.equal((await fixture.service.listUserBookings(fixture.userIds[0]))[0].status, 'pending');
  } finally {
    await fixture.cleanup();
  }
});

test('admin confirmation ignores the deterministic event from an interrupted prior attempt', async () => {
  let eventCreated = false;
  const fixture = await createFixture();
  try {
    const booking = await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-06-01',
      startTime: '13:00',
      durationHours: '2',
      notes: ''
    });
    const eventId = `gss${booking.id.replaceAll('-', '')}`;
    fixture.service.googleCalendar = {
      enabled: true,
      getStudioEventId: () => eventId,
      async listBusyIntervals() {
        return [{
          eventId,
          start: new Date('2099-06-01T17:00:00.000Z'),
          end: new Date('2099-06-01T19:00:00.000Z')
        }];
      },
      async createStudioEvent() {
        eventCreated = true;
        return eventId;
      },
      async deleteEvent() {}
    };

    const confirmed = await fixture.service.updateBookingStatus(
      booking.id,
      fixture.userIds[1],
      { status: 'confirmed' }
    );

    assert.equal(confirmed.status, 'confirmed');
    assert.equal(eventCreated, true);
  } finally {
    await fixture.cleanup();
  }
});

test('failed Google event creation leaves a studio booking pending', async () => {
  const calendar = {
    enabled: true,
    async listBusyIntervals() {
      return [];
    },
    async createStudioEvent() {
      throw new Error('Google Calendar indisponible.');
    },
    async deleteEvent() {}
  };
  const fixture = await createFixture({ googleCalendar: calendar });
  try {
    const booking = await fixture.service.createStudioBooking(fixture.userIds[0], {
      date: '2099-06-01',
      startTime: '13:00',
      durationHours: '2',
      notes: ''
    });

    await assert.rejects(
      () => fixture.service.updateBookingStatus(booking.id, fixture.userIds[1], { status: 'confirmed' }),
      /Google Calendar indisponible/
    );
    assert.equal((await fixture.service.listUserBookings(fixture.userIds[0]))[0].status, 'pending');
    assert.deepEqual(
      await fixture.database.all('SELECT * FROM booking_status_logs WHERE booking_id = ?', booking.id),
      []
    );
  } finally {
    await fixture.cleanup();
  }
});
