import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { BookingService } from '../src/booking-service.mjs';
import { createSqliteDatabase } from '../src/database.mjs';
import { createApp } from '../src/http-app.mjs';
import { projectRoot } from '../src/database.mjs';

test('admin routes and page return 401 to guests and 403 to regular users', async (context) => {
  const usersByToken = new Map([
    ['client-session', { id: 'client', email: 'client@example.com', role: 'user' }],
    ['login-session', { id: 'client', email: 'client@example.com', role: 'user' }],
    ['register-session', { id: 'new-client', email: 'new-client@example.com', role: 'user' }],
    ['admin-session', { id: 'admin', email: 'admin@example.com', role: 'admin' }]
  ]);
  const app = createApp({
    service: {
      getSession: async (token) => usersByToken.get(token) ?? null,
      register: async () => ({
        ok: true,
        sessionToken: 'register-session',
        user: usersByToken.get('register-session')
      }),
      updateAvatar: async () => ({
        ok: true,
        user: { ...usersByToken.get('client-session'), avatarUrl: '/avatars/wave.svg' }
      }),
      changePassword: async () => ({ ok: true }),
      login: async () => ({
        ok: true,
        sessionToken: 'login-session',
        user: usersByToken.get('client-session')
      })
    },
    bookingService: {
      getAvailability: async ({ date }) => ({ date, available: true, busy: [], conflicts: [] }),
      getAdminStats: () => ({ pending: 0, confirmed: 0, studioTotal: 0, remoteMixTotal: 0, confirmedRevenue: 0 }),
      listAdminBookings: () => []
    },
    config: { trustProxy: false, isProduction: false },
    uploadsRoot: path.join(projectRoot, 'uploads'),
    projectRoot,
    homePagePath: path.join(projectRoot, 'V0!DM1XX, studio d’enregistrement.html'),
    authPagePath: path.join(projectRoot, 'public', 'auth.html'),
    adminPagePath: path.join(projectRoot, 'public', 'admin.html'),
    profilePagePath: path.join(projectRoot, 'public', 'profil.html'),
    sessionsPagePath: path.join(projectRoot, 'public', 'mes-sessions.html')
  });
  const server = app.listen(0);
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const homepage = await fetch(`${baseUrl}/`);
  const homepageHtml = await homepage.text();
  assert.match(homepageHtml, /property="og:image" content="https:\/\/ghost-sound-studio\.vercel\.app\/favicon-logo-source\.png"/);
  const socialImage = await fetch(`${baseUrl}/favicon-logo-source.png`);
  assert.equal(socialImage.status, 200);
  assert.match(socialImage.headers.get('content-type'), /image\/png/);
  assert.match(homepageHtml, /href="\/auth\?mode=login"[^>]*data-login-link/);
  assert.match(homepageHtml, /data-account-menu hidden/);
  assert.doesNotMatch(homepageHtml, /preview@example\.com/);
  assert.match(homepageHtml, /href="\/profil">Modifier mon profil<\/a>/);
  assert.match(homepageHtml, /href="\/mes-sessions">Mes sessions<\/a>/);
  assert.doesNotMatch(homepageHtml, /href="\/sessions-a-venir"|href="\/sessions-passees"/);
  const authPage = await fetch(`${baseUrl}/auth?mode=register`);
  const authHtml = await authPage.text();
  assert.doesNotMatch(authHtml, /Vérification|otp-form|otp-fields|Renvoyer le code|Si cette adresse peut recevoir un code/);
  assert.equal((authHtml.match(/data-step-indicator=/g) ?? []).length, 2);

  const registerResponse = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'new-client@example.com',
      password: 'valid-password',
      confirmPassword: 'valid-password'
    })
  });
  assert.equal(registerResponse.status, 200);
  assert.match(registerResponse.headers.get('set-cookie'), /gss_session=register-session/);
  assert.deepEqual(await registerResponse.json(), {
    ok: true,
    user: usersByToken.get('register-session')
  });
  const guestAvatarUpdate = await fetch(`${baseUrl}/api/profile/avatar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ avatarChoice: 'wave' })
  });
  assert.equal(guestAvatarUpdate.status, 401);
  const avatarUpdate = await fetch(`${baseUrl}/api/profile/avatar`, {
    method: 'POST',
    headers: {
      Cookie: 'gss_session=client-session',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ avatarChoice: 'wave' })
  });
  assert.equal(avatarUpdate.status, 200);
  assert.equal((await avatarUpdate.json()).user.avatarUrl, '/avatars/wave.svg');
  const guestPasswordChange = await fetch(`${baseUrl}/api/profile/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      currentPassword: 'old-password',
      newPassword: 'new-password',
      confirmNewPassword: 'new-password'
    })
  });
  assert.equal(guestPasswordChange.status, 401);
  const passwordChange = await fetch(`${baseUrl}/api/profile/password`, {
    method: 'POST',
    headers: {
      Cookie: 'gss_session=client-session',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      currentPassword: 'old-password',
      newPassword: 'new-password',
      confirmNewPassword: 'new-password'
    })
  });
  assert.equal(passwordChange.status, 200);
  assert.deepEqual(await passwordChange.json(), { ok: true });
  for (const route of ['/api/auth/verify-otp', '/api/auth/resend-otp']) {
    const response = await fetch(`${baseUrl}${route}`, { method: 'POST' });
    assert.equal(response.status, 404);
  }

  for (const route of ['/admin', '/admin.html', '/api/admin/bookings', '/api/admin/stats', '/api/admin/calendar', '/api/admin/not-a-route']) {
    assert.equal((await fetch(`${baseUrl}${route}`)).status, 401, `${route} should require authentication`);
    const clientResponse = await fetch(`${baseUrl}${route}`, {
      headers: { Cookie: 'gss_session=client-session' }
    });
    assert.equal(clientResponse.status, 403, `${route} should require administrator access`);
  }

  for (const [cookie, expectedStatus] of [['', 401], ['gss_session=client-session', 403]]) {
    const response = await fetch(`${baseUrl}/api/admin/bookings/test-id/status`, {
      method: 'PATCH',
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ status: 'confirmed' })
    });
    assert.equal(response.status, expectedStatus, 'status changes must be protected by the admin middleware');
  }

  const guestBooking = await fetch(`${baseUrl}/api/bookings/studio`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      date: '2099-05-10',
      startTime: '10:00',
      durationHours: 2,
      notes: ''
    })
  });
  assert.equal(guestBooking.status, 401, 'studio reservations must require an authenticated user');

  const guestAvailability = await fetch(`${baseUrl}/api/bookings/availability?date=2099-05-10`);
  assert.equal(guestAvailability.status, 401, 'availability must not reveal private calendar blocks to guests');
  const clientAvailability = await fetch(`${baseUrl}/api/bookings/availability?date=2099-05-10`, {
    headers: { Cookie: 'gss_session=client-session' }
  });
  assert.equal(clientAvailability.status, 200);
  assert.deepEqual(await clientAvailability.json(), {
    date: '2099-05-10',
    available: true,
    busy: [],
    conflicts: []
  });

  const adminResponse = await fetch(`${baseUrl}/api/admin/stats`, {
    headers: { Cookie: 'gss_session=admin-session' }
  });
  assert.equal(adminResponse.status, 200);
  assert.equal((await adminResponse.json()).stats.pending, 0);
  const adminPage = await fetch(`${baseUrl}/admin`, {
    headers: { Cookie: 'gss_session=admin-session' }
  });
  assert.equal(adminPage.status, 200);

  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'client@example.com', password: 'valid-password' })
  });
  assert.equal(loginResponse.status, 200);
  const sessionCookie = loginResponse.headers.get('set-cookie');
  assert.match(sessionCookie, /gss_session=login-session/);
  assert.match(sessionCookie, /Path=\//);
  assert.match(sessionCookie, /HttpOnly/i);
  assert.match(sessionCookie, /SameSite=Lax/i);
  assert.doesNotMatch(sessionCookie, /;\s*Secure(?:;|$)/i);

  const sessionResponse = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: 'gss_session=login-session' }
  });
  assert.equal(sessionResponse.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await sessionResponse.json(), {
    authenticated: true,
    user: usersByToken.get('client-session')
  });

  for (const route of ['/profil', '/mes-sessions', '/changer-mot-de-passe']) {
    const guestSessions = await fetch(`${baseUrl}${route}`, { redirect: 'manual' });
    assert.equal(guestSessions.status, 302);
    assert.equal(
      guestSessions.headers.get('location'),
      `/auth?mode=login&next=${encodeURIComponent(route)}`
    );
  }

  const guestLegacySessions = await fetch(`${baseUrl}/auth?mode=profile&tab=sessions`, { redirect: 'manual' });
  assert.equal(guestLegacySessions.status, 302);
  assert.equal(guestLegacySessions.headers.get('location'), '/auth?mode=login');

  for (const [route, heading] of [
    ['/profil', /Mon profil/],
    ['/mes-sessions', /À venir/],
    ['/changer-mot-de-passe', /Changer le mot de passe/]
  ]) {
    const clientPage = await fetch(`${baseUrl}${route}`, {
      headers: { Cookie: 'gss_session=client-session' }
    });
    assert.equal(clientPage.status, 200);
    const pageHtml = await clientPage.text();
    assert.match(pageHtml, heading);
    assert.doesNotMatch(pageHtml, /preview@example\.com/);
  }

  const clientLegacySessions = await fetch(`${baseUrl}/auth?mode=profile&tab=sessions`, {
    headers: { Cookie: 'gss_session=client-session' },
    redirect: 'manual'
  });
  assert.equal(clientLegacySessions.status, 302);
  assert.equal(clientLegacySessions.headers.get('location'), '/mes-sessions');

  for (const route of ['/sessions', '/sessions-a-venir', '/sessions-passees']) {
    const legacySessions = await fetch(`${baseUrl}${route}`, {
      headers: { Cookie: 'gss_session=client-session' },
      redirect: 'manual'
    });
    assert.equal(legacySessions.status, 302);
    assert.equal(legacySessions.headers.get('location'), '/mes-sessions');
  }
});

test('only admins can persist reservation decisions and log their timestamps', async (context) => {
  const nativeDatabase = new Database(':memory:');
  nativeDatabase.pragma('foreign_keys = ON');
  const database = createSqliteDatabase(nativeDatabase);
  for (const migration of ['001-auth.sql', '002-bookings.sql', '003-booking-workflow.sql', '005-booking-google-calendar.sql']) {
    await database.exec(readFileSync(path.join(projectRoot, 'db', 'migrations', migration), 'utf8'));
  }
  const now = Date.now();
  await database.run(`
    INSERT INTO users (id, email, password_hash, email_verified, created_at)
    VALUES (?, ?, 'test-hash', 1, ?)
  `, 'client', 'client@example.com', now);
  await database.run(`
    INSERT INTO users (id, email, password_hash, email_verified, created_at)
    VALUES (?, ?, 'test-hash', 1, ?)
  `, 'admin', 'admin@example.com', now);

  const usersByToken = new Map([
    ['client-session', { id: 'client', email: 'client@example.com', role: 'user' }],
    ['admin-session', { id: 'admin', email: 'admin@example.com', role: 'admin' }]
  ]);
  const bookingService = new BookingService({ database });
  const app = createApp({
    service: { getSession: async (token) => usersByToken.get(token) ?? null },
    bookingService,
    config: { trustProxy: false, isProduction: false },
    uploadsRoot: path.join(projectRoot, 'uploads'),
    projectRoot,
    homePagePath: path.join(projectRoot, 'V0!DM1XX, studio d’enregistrement.html'),
    authPagePath: path.join(projectRoot, 'public', 'auth.html'),
    adminPagePath: path.join(projectRoot, 'public', 'admin.html'),
    profilePagePath: path.join(projectRoot, 'public', 'profil.html'),
    sessionsPagePath: path.join(projectRoot, 'public', 'mes-sessions.html')
  });
  const server = app.listen(0);
  context.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    await database.close();
  });
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const pending = await bookingService.createRemoteMixBooking('client', { notes: '' });

  const nonAdminResponse = await fetch(`${baseUrl}/api/admin/bookings/${pending.id}/status`, {
    method: 'PATCH',
    headers: {
      Cookie: 'gss_session=client-session',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ status: 'confirmed' })
  });
  assert.equal(nonAdminResponse.status, 403);
  assert.equal((await database.get('SELECT status FROM bookings WHERE id = ?', pending.id)).status, 'pending');

  for (const status of ['confirmed', 'completed']) {
    const response = await fetch(`${baseUrl}/api/admin/bookings/${pending.id}/status`, {
      method: 'PATCH',
      headers: {
        Cookie: 'gss_session=admin-session',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ status })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).booking.status, status);
    assert.equal((await database.get('SELECT status FROM bookings WHERE id = ?', pending.id)).status, status);
  }

  const rejected = await bookingService.createRemoteMixBooking('client', { notes: '' });
  const rejectionResponse = await fetch(`${baseUrl}/api/admin/bookings/${rejected.id}/status`, {
    method: 'PATCH',
    headers: {
      Cookie: 'gss_session=admin-session',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ status: 'rejected' })
  });
  assert.equal(rejectionResponse.status, 200);
  assert.equal((await database.get('SELECT status FROM bookings WHERE id = ?', rejected.id)).status, 'rejected');

  const clientSessionsResponse = await fetch(`${baseUrl}/api/bookings/me`, {
    headers: { Cookie: 'gss_session=client-session' }
  });
  const clientSessions = await clientSessionsResponse.json();
  assert.equal(clientSessionsResponse.status, 200);
  assert.equal(clientSessions.bookings.find((booking) => booking.id === pending.id).status, 'completed');
  assert.equal(clientSessions.bookings.find((booking) => booking.id === rejected.id).status, 'rejected');

  const logs = await database.all(`
    SELECT admin_user_id, old_status, new_status, created_at
    FROM booking_status_logs
    WHERE booking_id = ?
    ORDER BY created_at
  `, pending.id);
  assert.deepEqual(logs.map(({ admin_user_id, old_status, new_status }) => ({
    admin_user_id,
    old_status,
    new_status
  })), [
    { admin_user_id: 'admin', old_status: 'pending', new_status: 'confirmed' },
    { admin_user_id: 'admin', old_status: 'confirmed', new_status: 'completed' }
  ]);
  assert.ok(logs.every((log) => Number.isInteger(log.created_at)));
});
