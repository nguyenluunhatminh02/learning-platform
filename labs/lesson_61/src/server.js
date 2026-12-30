/**
 * App entry — Express server cho lab Lesson 61.
 * - API: /api/*
 * - Static UI (Playwright journey): / → login → dashboard → cart
 *
 * Chạy: npm start  (port 3000, đổi bằng PORT=...)
 */
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from './routes/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api', api);
  app.use(express.static(path.join(__dirname, 'public')));
  return app;
}

// Chỉ start khi chạy trực tiếp (không start khi import trong test)
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`lesson-61 lab listening on http://localhost:${PORT}`);
  });
}
