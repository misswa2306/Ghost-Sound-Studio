import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AuthService } from './src/auth-service.mjs';
import { BookingService } from './src/booking-service.mjs';
import { createBookingStatusMailer, createMailer } from './src/mailer.mjs';
import { resolveProjectPath, openDatabase, projectRoot } from './src/database.mjs';
import { readConfig } from './src/config.mjs';
import { pruneExpiredData } from './src/rate-limit.mjs';
import { createApp } from './src/http-app.mjs';

const config = readConfig();
const database = await openDatabase(config);
const uploadsRoot = resolveProjectPath(config.UPLOAD_DIR);
const service = new AuthService({
  database,
  secret: config.AUTH_SECRET,
  sendOtpEmail: createMailer(config.RESEND_API_KEY, config.RESEND_FROM_EMAIL, {
    devOtpConsole: config.devOtpConsole
  }),
  uploadsRoot,
  adminEmails: config.adminEmails
});
const bookingService = new BookingService({
  database,
  sendBookingStatusEmail: createBookingStatusMailer(
    config.RESEND_API_KEY,
    config.RESEND_FROM_EMAIL,
    { devEmailConsole: !config.RESEND_API_KEY }
  )
});
const app = createApp({
  service,
  bookingService,
  config,
  uploadsRoot,
  projectRoot,
  homePagePath: path.join(projectRoot, 'V0!DM1XX, studio d’enregistrement.html'),
  authPagePath: path.join(projectRoot, 'public', 'auth.html'),
  adminPagePath: path.join(projectRoot, 'public', 'admin.html'),
  profilePagePath: path.join(projectRoot, 'public', 'profil.html'),
  sessionsPagePath: path.join(projectRoot, 'public', 'mes-sessions.html')
});

const pruneTimer = setInterval(() => {
  void pruneExpiredData(database).catch((error) => console.error('Échec du nettoyage des données expirées :', error));
}, 60 * 60 * 1000);
pruneTimer.unref();
const server = app.listen(config.PORT, () => {
  console.log(`V0!DM1XX prêt sur http://localhost:${config.PORT}`);
});

function shutdown() {
  clearInterval(pruneTimer);
  server.close(async () => {
    await database.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { app, database, service, bookingService };
