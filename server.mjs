import { pruneExpiredData } from './src/rate-limit.mjs';
import { createAppRuntime } from './src/app-runtime.mjs';

const { app, database, service, bookingService, config } = await createAppRuntime();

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
