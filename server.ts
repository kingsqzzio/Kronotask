import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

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

function extractKingsUser(req: Request): KingsHubUser | null {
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
  app.set('trust proxy', true);
  app.use(express.json());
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

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(BASE_PATH, express.static(distPath));
    app.get(`${BASE_PATH}/*`, (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ChronoTask server listening on http://0.0.0.0:${PORT}${BASE_PATH}/`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ChronoTask server:', err);
  process.exit(1);
});
