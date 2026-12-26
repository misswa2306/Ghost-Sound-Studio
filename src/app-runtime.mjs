import path from 'node:path';
import { AuthService } from './auth-service.mjs';
import { BookingService } from './booking-service.mjs';
import { openDatabase, projectRoot } from './database.mjs';
import { readConfig } from './config.mjs';
import { createGoogleCalendarService } from './google-calendar.mjs';
import { createMailer } from './mailer.mjs';
import { createApp } from './http-app.mjs';

export async function createAppRuntime({ config = readConfig(), app: appInstance } = {}) {
  const database = await openDatabase(config);
  if (config.mailConfigurationIncomplete) {
    console.warn('Courriels désactivés : configure SMTP_HOST, SMTP_USER et SMTP_PASSWORD.');
  }
  const mailer = createMailer(config);
  const service = new AuthService({
    database,
    mailer,
    secret: config.AUTH_SECRET,
    adminEmails: config.adminEmails
  });
  if (config.googleCalendarConfigurationIncomplete) {
    console.warn('Google Calendar désactivé : configure GOOGLE_CALENDAR_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL et GOOGLE_PRIVATE_KEY.');
  }
  const googleCalendar = createGoogleCalendarService(config);
  const bookingService = new BookingService({ database, googleCalendar, mailer });
  const app = createApp({
    service,
    bookingService,
    config,
    projectRoot,
    homePagePath: path.join(projectRoot, 'V0!DM1XX, studio d’enregistrement.html'),
    authPagePath: path.join(projectRoot, 'public', 'auth.html'),
    adminPagePath: path.join(projectRoot, 'public', 'admin.html'),
    profilePagePath: path.join(projectRoot, 'public', 'profil.html'),
    sessionsPagePath: path.join(projectRoot, 'public', 'mes-sessions.html'),
    app: appInstance
  });

  return { app, database, service, bookingService, googleCalendar, config };
}
