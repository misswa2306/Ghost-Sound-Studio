import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import path from 'node:path';
import { ZodError } from 'zod';
import { HttpError } from './errors.mjs';
import { createCalendarFeedToken, isCalendarFeedTokenValid } from './security.mjs';
import { publicStudioSettings } from './studio-settings.mjs';

const SESSION_COOKIE = 'gss_session';
const faviconFiles = ['favicon.svg', 'favicon-16.png', 'favicon-32.png', 'favicon-48.png', 'apple-touch-icon.png', 'favicon-logo-source.png'];

export function createApp({
  service,
  bookingService,
  config,
  projectRoot,
  homePagePath,
  authPagePath,
  adminPagePath,
  profilePagePath,
  sessionsPagePath,
  app: appInstance = express()
}) {
  const app = appInstance;
  app.set('trust proxy', config.trustProxy ? 1 : false);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        ...(config.isProduction ? { upgradeInsecureRequests: [] } : {})
      }
    },
    crossOriginEmbedderPolicy: false
  }));
  app.use(express.json({ limit: '16kb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 }
  });
  const bookingFields = multer({ limits: { fields: 4, fieldSize: 4096 } });

  function sessionToken(request) {
    const cookie = request.headers.cookie?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
    return cookie ? decodeURIComponent(cookie.slice(SESSION_COOKIE.length + 1)) : '';
  }

  // Un navigateur qui ouvre une page reçoit une page, tout le reste reçoit du JSON.
  function wantsPage(request) {
    return !request.originalUrl.startsWith('/api/') && request.accepts(['json', 'html']) === 'html';
  }

  async function requireUser(request, _response, next) {
    const user = await service.getSession(sessionToken(request));
    if (!user) {
      next(new HttpError(401, 'unauthenticated', 'Connecte-toi pour continuer.'));
      return;
    }
    request.authUser = user;
    next();
  }

  async function requirePageUser(request, response, next) {
    const user = await service.getSession(sessionToken(request));
    if (!user) {
      const returnPath = ['/profil', '/mes-sessions', '/changer-mot-de-passe'].includes(request.path)
        ? `&next=${encodeURIComponent(request.path)}`
        : '';
      response.redirect(302, `/auth?mode=login${returnPath}`);
      return;
    }
    request.authUser = user;
    next();
  }

  async function requireAdmin(request, response, next) {
    const user = await service.getSession(sessionToken(request));
    if (!user && wantsPage(request)) {
      response.redirect(302, '/auth?mode=login&next=%2Fadmin');
      return;
    }
    if (!user) {
      next(new HttpError(401, 'unauthenticated', 'Connecte-toi pour continuer.'));
      return;
    }
    request.authUser = user;
    if (user.role !== 'admin') {
      next(new HttpError(403, 'forbidden', 'Accès réservé à l’administration.'));
      return;
    }
    next();
  }

  app.get('/', (_request, response) => response.sendFile(homePagePath));
  app.get('/auth', (request, response) => {
    if (request.query.mode === 'profile' && request.query.tab === 'sessions') {
      return requirePageUser(request, response, () => response.redirect(302, '/mes-sessions'));
    }
    if (request.query.mode === 'profile' && request.query.edit === '1') {
      return requirePageUser(request, response, () => response.redirect(302, '/profil'));
    }
    response.sendFile(authPagePath);
  });
  app.get('/admin', requireAdmin, (_request, response) => response.sendFile(adminPagePath));
  app.get('/admin.html', requireAdmin, (_request, response) => response.sendFile(adminPagePath));
  app.get('/profil', requirePageUser, (_request, response) => response.sendFile(profilePagePath));
  app.get('/changer-mot-de-passe', requirePageUser, (_request, response) => {
    response.sendFile(path.join(projectRoot, 'public', 'changer-mot-de-passe.html'));
  });
  app.get('/mes-sessions', requirePageUser, (_request, response) => response.sendFile(sessionsPagePath));
  app.get('/sessions', requirePageUser, (_request, response) => response.redirect(302, '/mes-sessions'));
  app.get('/sessions-a-venir', requirePageUser, (_request, response) => response.redirect(302, '/mes-sessions'));
  app.get('/sessions-passees', requirePageUser, (_request, response) => response.redirect(302, '/mes-sessions'));

  for (const filename of faviconFiles) {
    app.get(`/${filename}`, (_request, response) => response.sendFile(path.join(projectRoot, filename)));
  }

  app.post('/api/auth/register', async (request, response) => {
    const result = await service.register(request.body, request.ip ?? 'unknown');
    response.cookie(SESSION_COOKIE, result.sessionToken, {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });
    response.json({ ok: result.ok, user: result.user });
  });
  app.post('/api/auth/login', async (request, response) => {
    const result = await service.login(request.body, request.ip ?? 'unknown');
    response.cookie(SESSION_COOKIE, result.sessionToken, {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });
    response.json({ ok: result.ok, user: result.user });
  });
  app.post('/api/auth/forgot-password', async (request, response) => {
    response.json(await service.requestPasswordReset(request.body, request.ip ?? 'unknown'));
  });
  app.post('/api/auth/reset-password', async (request, response) => {
    response.json(await service.resetPassword(request.body, request.ip ?? 'unknown'));
  });
  app.get('/api/auth/me', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const user = await service.getSession(sessionToken(request));
    response.json({ authenticated: Boolean(user), user });
  });
  app.post('/api/auth/logout', async (request, response) => {
    await service.logout(sessionToken(request));
    response.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: 'lax',
      path: '/'
    });
    response.json({ ok: true });
  });

  app.post('/api/profile/setup', requireUser, upload.single('avatar'), async (request, response) => {
    response.json(await service.setupProfile(request.authUser.id, request.body, request.file));
  });
  app.post('/api/profile/avatar', requireUser, upload.single('avatar'), async (request, response) => {
    response.json(await service.updateAvatar(request.authUser.id, request.body, request.file));
  });
  app.post('/api/profile/password', requireUser, async (request, response) => {
    response.json(await service.changePassword(
      request.authUser.id,
      request.body,
      request.ip ?? 'unknown',
      sessionToken(request)
    ));
  });
  app.get('/api/studio', (_request, response) => {
    response.json({ studio: publicStudioSettings() });
  });
  app.get('/api/bookings/calendar', requireUser, async (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.json(await bookingService.getMonthCalendar(request.query));
  });
  app.get('/api/bookings/availability', requireUser, async (request, response) => {
    response.json(await bookingService.getAvailability(request.query));
  });
  app.post('/api/bookings/studio', requireUser, bookingFields.none(), async (request, response) => {
    const booking = await bookingService.createStudioBooking(request.authUser.id, request.body);
    response.status(201).json({ booking });
  });
  app.post('/api/bookings/remote-mix', requireUser, async (request, response) => {
    const booking = await bookingService.createRemoteMixBooking(request.authUser.id, request.body);
    response.status(201).json({ booking });
  });
  app.get('/api/bookings/me', requireUser, async (request, response) => {
    response.json({ bookings: await bookingService.listUserBookings(request.authUser.id) });
  });
  app.post('/api/bookings/:id/cancel', requireUser, async (request, response) => {
    response.json({ booking: await bookingService.cancelUserBooking(request.authUser.id, request.params.id) });
  });
  app.get('/api/bookings/:id/ics', requireUser, async (request, response) => {
    const body = await bookingService.getBookingCalendar(
      request.params.id,
      request.authUser.id,
      request.authUser.role === 'admin',
      request.query.lang === 'en' ? 'en' : 'fr'
    );
    response
      .type('text/calendar')
      .set('Content-Disposition', 'inline; filename="ghost-sound-studio-booking.ics"')
      .send(body);
  });

  // Lu par les applications d'agenda, qui ne peuvent pas se connecter : l'adresse secrète fait office de clé.
  app.get('/api/calendrier/:file', async (request, response) => {
    const token = request.params.file.replace(/\.ics$/, '');
    if (!config.AUTH_SECRET || !isCalendarFeedTokenValid(token, config.AUTH_SECRET)) {
      throw new HttpError(404, 'not_found', 'Page introuvable.');
    }
    response
      .set('Cache-Control', 'private, no-store')
      .type('text/calendar')
      .send(await bookingService.getStudioFeed());
  });

  app.use('/api/admin', requireAdmin);
  app.get('/api/admin/calendar', async (_request, response) => {
    response.set('Cache-Control', 'no-store').json({
      google: config.googleCalendarConfigurationIncomplete ? 'incomplete' : await bookingService.getGoogleCalendarState(),
      feedPath: `/api/calendrier/${createCalendarFeedToken(config.AUTH_SECRET)}.ics`
    });
  });
  app.post('/api/admin/calendar/sync', async (_request, response) => {
    response.json(await bookingService.syncGoogleCalendar());
  });
  app.get('/api/admin/bookings', async (request, response) => {
    response.json({ bookings: await bookingService.listAdminBookings(request.query) });
  });
  app.patch('/api/admin/bookings/:id/status', async (request, response) => {
    response.json({
      booking: await bookingService.updateBookingStatus(
        request.params.id,
        request.authUser.id,
        request.body
      )
    });
  });
  app.get('/api/admin/stats', async (_request, response) => {
    response.json({ stats: await bookingService.getAdminStats() });
  });

  app.use(express.static(path.join(projectRoot, 'public'), { extensions: ['html'] }));
  app.use((_request, _response, next) => next(new HttpError(404, 'not_found', 'Page introuvable.')));

  app.use((error, request, response, _next) => {
    let httpError = error;
    if (error instanceof ZodError) {
      httpError = new HttpError(400, 'invalid_input', 'Vérifie les informations saisies.', {
        fields: error.flatten().fieldErrors
      });
    } else if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      httpError = new HttpError(status, 'invalid_upload', 'La photo est invalide ou dépasse 5 Mo.');
    } else if (!(error instanceof HttpError)) {
      console.error('Erreur serveur non prévue :', error);
      httpError = new HttpError(500, 'internal_error', 'Une erreur est survenue. Réessaie plus tard.');
    }

    if (httpError.details?.retryAfter) response.set('Retry-After', String(httpError.details.retryAfter));
    if (wantsPage(request)) {
      response.status(httpError.status).sendFile(path.join(projectRoot, 'public', 'erreur.html'));
      return;
    }
    response.status(httpError.status).json({
      error: {
        code: httpError.code,
        message: httpError.message,
        ...(Object.keys(httpError.details ?? {}).length ? { details: httpError.details } : {})
      }
    });
  });

  return app;
}
