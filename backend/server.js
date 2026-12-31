import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGeminiService } from './services/geminiService.js';
import { createPlanRouter } from './routes/planRoutes.js';
import { createNotificationStore } from './services/notificationStore.js';
import { createPushService } from './services/pushService.js';
import { createReminderScheduler } from './services/reminderEngine.js';
import { createNotificationRouter } from './routes/notificationRoutes.js';

// Always load backend/.env regardless of the working directory used to launch node
dotenv.config({ path: fileURLToPath(new URL('./.env', import.meta.url)) });

const parseAllowedOrigins = (rawOrigin) =>
  String(rawOrigin || 'http://localhost:5173')
    .split(',')
    .map(origin => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

export const createApp = ({
  geminiService = createGeminiService(),
  notificationStore = createNotificationStore(),
  pushService = createPushService({ store: notificationStore }),
  reminderScheduler = createReminderScheduler({ store: notificationStore, pushService }),
  frontendOrigin = process.env.FRONTEND_ORIGIN || 'http://localhost:5173',
  rateLimitMax = 30
} = {}) => {
  const app = express();
  const allowedOrigins = parseAllowedOrigins(frontendOrigin);

  // Trust the first reverse proxy (e.g. Render) so rate limiting uses the real client IP
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        const normalized = origin.trim().replace(/\/+$/, '');
        return callback(null, allowedOrigins.includes(normalized));
      },
      methods: ['GET', 'POST', 'DELETE']
    })
  );

  app.use(express.json({ limit: '256kb' }));

  // Handle malformed JSON bodies safely
  app.use((err, _req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON request body.', code: 'BAD_JSON' });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request payload too large (max 256kb).', code: 'PAYLOAD_TOO_LARGE' });
    }
    return next(err);
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a moment and try again.', code: 'RATE_LIMITED' }
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      aiConfigured: geminiService.isConfigured(),
      model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      notificationsEnabled: true
    });
  });

  app.use('/api/plan', apiLimiter, createPlanRouter(geminiService));
  app.use(
    '/api/notifications',
    apiLimiter,
    createNotificationRouter({ store: notificationStore, pushService, scheduler: reminderScheduler })
  );

  app.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found.', code: 'NOT_FOUND' });
  });

  app.locals.reminderScheduler = reminderScheduler;
  app.locals.notificationStore = notificationStore;
  return app;
};

// Only start listening when run directly (not when imported by tests)
const isDirectRun = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  const port = Number(process.env.PORT) || 5000;
  const app = createApp();
  app.locals.reminderScheduler.start();

  const server = app.listen(port, () => {
    console.log(`PlanX AI backend listening on http://localhost:${port}`);
  });

  const shutdown = () => {
    app.locals.reminderScheduler.stop();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
