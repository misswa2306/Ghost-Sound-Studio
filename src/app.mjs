import express from 'express';
import { readConfig } from './config.mjs';
import { createAppRuntime } from './app-runtime.mjs';
import { resolveVercelNeonDatabaseUrl } from './vercel-neon-connection.mjs';

const environment = { ...process.env };
const connectedDatabaseUrl = await resolveVercelNeonDatabaseUrl(environment);
if (connectedDatabaseUrl) environment.DATABASE_URL = connectedDatabaseUrl;

const runtime = await createAppRuntime({
  config: readConfig(environment),
  app: express()
});
const app = runtime.app;

export { app };
export default app;
