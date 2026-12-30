import crypto from 'crypto';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { registerCalendarRoutes } from './server/calendarRoutes';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE_PATH = '/chronotask';
const PORT = Number(process.env.PORT) || 3000;

export interface KingsHubUser {
  id: string;
  email: string;
  role: string;
}

function readHeaderValue(req: Request, name: string): string {
  const raw = req.header(name);
  return typeof raw === 'string' ? raw.trim() : '';
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function extractKingsUser(req: Request): KingsHubUser | null {
  const configuredSecret = String(process.env.KINGS_PROXY_SECRET || '').trim();
  if (!configuredSecret) {
    return null;
  }

  const providedSecret = readHeaderValue(req, 'x-kings-proxy-secret');
  if (!providedSecret || !timingSafeEqualStrings(providedSecret, configuredSecret)) {
    return null;
  }

  const id = readHeaderValue(req, 'x-kings-user-id');
  const email = readHeaderValue(req, 'x-kings-user-email');
  const role = readHeaderValue(req, 'x-kings-user-role') || 'user';

  if (!id && !email) {
    return null;
  }

  return {
    id: id || email,
    email,
    role,
  };
}

function kingsAuthMiddleware(req: Request, _res: Response, next: NextFunction) {
  (req as Request & { kingsUser?: KingsHubUser | null }).kingsUser = extractKingsUser(req);
  next();
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (req.secure || req.header('x-forwarded-proto') === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const isDevMode =
      process.env.VITE_DEV_SERVER === 'true' ||
      (process.env.NODE_ENV !== 'production' &&
        !fs.existsSync(path.join(path.resolve(__dirname, 'dist'), 'index.html')));

    const scriptSrc = isDevMode
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://accounts.google.com"
      : "script-src 'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com";

    const cspDirectives = [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "form-action 'self'",
      "frame-ancestors 'self' https://*.google.com https://*.googleapis.com https://aistudio.google.com https://*.run.app https://kings.qzz.io https://*.kings.qzz.io",
      scriptSrc,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob:",
      "worker-src 'self' blob:",
      "frame-src 'self' https://accounts.google.com https://*.firebaseapp.com https://*.web.app",
      "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://*.firestore.googleapis.com wss://*.firebaseio.com https://*.supabase.co wss://*.supabase.co https://accounts.google.com https://oauth2.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.open-meteo.com",
    ];
    res.setHeader('Content-Security-Policy', cspDirectives.join('; '));
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(kingsAuthMiddleware);

  const handleAuthVerify = (req: Request, res: Response) => {
    const kingsUser = (req as Request & { kingsUser?: KingsHubUser | null }).kingsUser ?? null;
    if (kingsUser) {
      res.status(200).json({
        authenticated: true,
        provider: 'kings-hub',
        user: kingsUser,
      });
      return;
    }

    // Standalone / local preview fallback when no Kings Hub proxy headers are present
    res.status(200).json({
      authenticated: false,
      standalone: true,
      user: null,
    });
  };

  const handleHealth = (_req: Request, res: Response) => {
    res.status(200).json({
      ok: true,
      slug: 'chronotask',
      basePath: `${BASE_PATH}/`,
      status: 'active',
    });
  };

  // Delegated Kings Hub auth verification & health endpoints (both root /api/* and prefixed /chronotask/api/*)
  app.get('/api/auth/verify', handleAuthVerify);
  app.get(`${BASE_PATH}/api/auth/verify`, handleAuthVerify);
  app.get('/api/me', handleAuthVerify);
  app.get(`${BASE_PATH}/api/me`, handleAuthVerify);
  app.get('/api/health', handleHealth);
  app.get(`${BASE_PATH}/api/health`, handleHealth);

  // Calendar Integration Routes (Safe external .ics / webcal proxy)
  registerCalendarRoutes(app);

  const distPath = path.resolve(__dirname, 'dist');
  const distIndexPath = path.join(distPath, 'index.html');
  const hasDist = fs.existsSync(distIndexPath);
  const useViteDev =
    process.env.VITE_DEV_SERVER === 'true' ||
    (process.env.NODE_ENV !== 'production' && !hasDist);

  if (useViteDev) {
    // Redirect root and exact bare slug without trailing slash to /chronotask/
    app.get('/', (_req: Request, res: Response) => {
      res.redirect(302, `${BASE_PATH}/`);
    });
    app.use((req: Request, res: Response, next: NextFunction) => {
      const cleanPath = req.originalUrl.split('?')[0];
      if (cleanPath === BASE_PATH) {
        res.redirect(302, `${BASE_PATH}/`);
        return;
      }
      next();
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.get('/', (req: Request, res: Response) => {
      const hasKingsProxy =
        Boolean((req as Request & { kingsUser?: KingsHubUser | null }).kingsUser) ||
        readHeaderValue(req, 'x-forwarded-prefix') === BASE_PATH;
      if (hasKingsProxy && hasDist) {
        res.sendFile(distIndexPath);
        return;
      }
      res.redirect(302, `${BASE_PATH}/`);
    });

    app.use((req: Request, res: Response, next: NextFunction) => {
      const cleanPath = req.originalUrl.split('?')[0];
      if (cleanPath === BASE_PATH) {
        res.redirect(302, `${BASE_PATH}/`);
        return;
      }
      next();
    });

    // Serve static build under /chronotask AND root fallback (for proxies that strip prefix)
    app.use(BASE_PATH, express.static(distPath));
    app.use(express.static(distPath));

    app.get(`${BASE_PATH}/*`, (_req: Request, res: Response) => {
      res.sendFile(distIndexPath);
    });
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(distIndexPath);
    });
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      return;
    }
    if (err instanceof SyntaxError && (err as any).status === 400 && 'body' in err) {
      res.status(400).json({ error: 'Solicitud JSON inválida.' });
      return;
    }
    console.error('Unhandled Express error:', err?.message || 'Unknown error');
    res.status(500).json({ error: 'Error interno del servidor.' });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Taskings server listening on http://0.0.0.0:${PORT}${BASE_PATH}/`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Taskings server:', err);
  process.exit(1);
});
