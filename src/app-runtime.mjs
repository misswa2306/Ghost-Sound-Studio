import path from 'node:path';
import { AuthService } from './auth-service.mjs';
import { BookingService } from './booking-service.mjs';
import { openDatabase, projectRoot, resolveProjectPath } from './database.mjs';
import { readConfig } from './config.mjs';
import { createApp } from './http-app.mjs';

export async function createAppRuntime({ config = readConfig(), app: appInstance } = {}) {
  const database = await openDatabase(config);
  const uploadsRoot = resolveProjectPath(config.UPLOAD_DIR);
  const service = new AuthService({
    database,
    secret: config.AUTH_SECRET,
    uploadsRoot,
    adminEmails: config.adminEmails
  });
  const bookingService = new BookingService({ database });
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
    sessionsPagePath: path.join(projectRoot, 'public', 'mes-sessions.html'),
    app: appInstance
  });

  return { app, database, service, bookingService, config };
}
