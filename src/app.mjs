import express from 'express';
import { createAppRuntime } from './app-runtime.mjs';

const runtime = await createAppRuntime({ app: express() });
const app = runtime.app;

export { app };
export default app;
