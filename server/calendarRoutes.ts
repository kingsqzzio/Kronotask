import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Express, Request, Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE_PATH = '/chronotask';

interface AuthenticatedAccount {
  key: string;
  email: string;
  displayName: string;
}

interface FirebaseAppletConfig {
  apiKey?: string;
  oAuthClientId?: string;
  projectId?: string;
}

interface CachedTokenIdentity {
  account: AuthenticatedAccount;
  expiresAt: number;
}

const verifiedTokenCache = new Map<string, CachedTokenIdentity>();

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dirname, '..', 'firebase-applet-config.json'),
    path.resolve(__dirname, 'firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return JSON.parse(fs.readFileSync(candidate, 'utf8')) as FirebaseAppletConfig;
      }
    } catch {
      // try next
    }
  }
  return {};
}

function validateMutationOrigin(req: Request): boolean {
  const origin = req.header('origin');
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = (req.header('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (!requestHost) return true;
    return (
      originHost === requestHost ||
      originHost === 'localhost' ||
      originHost.startsWith('localhost:') ||
      originHost === '127.0.0.1' ||
      originHost.endsWith('.kings.qzz.io') ||
      originHost === 'kings.qzz.io'
    );
  } catch {
    return false;
  }
}

async function resolveAuthenticatedAccount(req: Request): Promise<AuthenticatedAccount | null> {
  const kingsUser = (req as Request & { kingsUser?: { id: string; email: string; role: string } | null }).kingsUser;
  if (kingsUser && (kingsUser.email || kingsUser.id)) {
    const email = (kingsUser.email || kingsUser.id).trim();
    return {
      key: email.toLowerCase(),
      email,
      displayName: email.split('@')[0] || 'Usuario',
    };
  }

  const authHeader = (req.header('authorization') || '').trim();
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  if (!token || token.length < 20) return null;

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const cached = verifiedTokenCache.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.account;
  }

  const fbConfig = loadFirebaseAppletConfig();
  if (fbConfig.apiKey) {
    try {
      const lookupRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbConfig.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: token }),
        }
      );
      if (lookupRes.ok) {
        const lookupData = (await lookupRes.json()) as {
          users?: Array<{ localId?: string; email?: string; displayName?: string }>;
        };
        const user = lookupData.users?.[0];
        if (user && (user.email || user.localId)) {
          const email = (user.email || user.localId || '').trim();
          const account: AuthenticatedAccount = {
            key: email.toLowerCase(),
            email,
            displayName: user.displayName || email.split('@')[0] || 'Usuario',
          };
          verifiedTokenCache.set(tokenHash, {
            account,
            expiresAt: Date.now() + 5 * 60 * 1000,
          });
          return account;
        }
      }
    } catch {
      // Fallback to Google tokeninfo below
    }
  }

  try {
    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`
    );
    if (infoRes.ok) {
      const info = (await infoRes.json()) as {
        email?: string;
        sub?: string;
        name?: string;
        aud?: string;
      };
      const allowedPrefix = fbConfig.oAuthClientId?.split('-')[0] || '';
      const audValid =
        !fbConfig.oAuthClientId ||
        info.aud === fbConfig.oAuthClientId ||
        (allowedPrefix && typeof info.aud === 'string' && info.aud.startsWith(`${allowedPrefix}-`));

      if (audValid && (info.email || info.sub)) {
        const email = (info.email || info.sub || '').trim();
        const account: AuthenticatedAccount = {
          key: email.toLowerCase(),
          email,
          displayName: info.name || email.split('@')[0] || 'Usuario',
        };
        verifiedTokenCache.set(tokenHash, {
          account,
          expiresAt: Date.now() + 5 * 60 * 1000,
        });
        return account;
      }
    }
  } catch {
    // Unauthorized
  }

  return null;
}

function isDisallowedIpAddress(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return isDisallowedIpAddress(normalized.slice(7));
  }
  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertPublicExternalUrl(rawUrl: string): Promise<URL> {
  const normalizedUrl = rawUrl
    .trim()
    .replace(/^webcals:\/\//i, 'https://')
    .replace(/^webcal:\/\//i, 'https://');

  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    throw new Error('URL de calendario .ics no válida.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Solo se permiten URLs http, https o webcal para feeds .ics.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('La URL .ics no debe incluir credenciales embebidas.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Host no permitido para importación .ics.');
  }

  if (net.isIP(host)) {
    if (isDisallowedIpAddress(host)) {
      throw new Error('Dirección IP privada o reservada no permitida.');
    }
    return parsed;
  }

  const addresses = await dns.lookup(host, { all: true });
  if (!addresses || addresses.length === 0) {
    throw new Error('No se pudo resolver el dominio del calendario .ics.');
  }
  for (const entry of addresses) {
    if (isDisallowedIpAddress(entry.address)) {
      throw new Error('El dominio apunta a una dirección interna no permitida.');
    }
  }
  return parsed;
}

async function fetchExternalIcsSafely(rawUrl: string): Promise<{ content: string; finalUrl: string }> {
  let currentUrl = await assertPublicExternalUrl(rawUrl);

  for (let redirects = 0; redirects < 4; redirects++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/calendar, text/plain, */*',
          'User-Agent': 'KronoTask-CalendarSync/1.0',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error('Redirección inválida al descargar calendario .ics.');
        }
        currentUrl = await assertPublicExternalUrl(new URL(location, currentUrl).toString());
        continue;
      }

      if (!response.ok) {
        throw new Error(`El servidor del calendario respondió HTTP ${response.status}.`);
      }

      const contentLengthHeader = Number(response.headers.get('content-length') || '0');
      if (contentLengthHeader > 2 * 1024 * 1024) {
        throw new Error('El archivo .ics supera el límite máximo permitido de 2 MB.');
      }

      const arrayBuf = await response.arrayBuffer();
      if (arrayBuf.byteLength > 2 * 1024 * 1024) {
        throw new Error('El contenido .ics supera el límite máximo permitido de 2 MB.');
      }

      const text = Buffer.from(arrayBuf).toString('utf8');
      if (!text.includes('BEGIN:VCALENDAR') && !text.includes('BEGIN:VEVENT')) {
        throw new Error('El enlace descargado no contiene un calendario .ics válido.');
      }

      return { content: text, finalUrl: currentUrl.toString() };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Demasiadas redirecciones al consultar el calendario .ics.');
}

export function registerCalendarRoutes(app: Express): void {
  const registerBoth = (
    method: 'post',
    subpath: string,
    handler: (req: Request, res: Response) => void | Promise<void>
  ) => {
    app[method](subpath, handler);
    app[method](`${BASE_PATH}${subpath}`, handler);
  };

  // POST Safe external .ics feed proxy (supports http/https/webcal normalized URLs)
  registerBoth('post', '/api/calendar/ics/fetch', async (req, res) => {
    if (!validateMutationOrigin(req)) {
      res.status(403).json({ error: 'Origen no autorizado.' });
      return;
    }

    const account = await resolveAuthenticatedAccount(req);
    if (!account) {
      res.status(401).json({ error: 'Inicia sesión para importar calendarios .ics por enlace.' });
      return;
    }

    const url = String(req.body?.url || '').trim();
    if (!url) {
      res.status(400).json({ error: 'Ingresa una URL .ics válida.' });
      return;
    }

    try {
      const result = await fetchExternalIcsSafely(url);
      res.status(200).json({
        ok: true,
        content: result.content,
        finalUrl: result.finalUrl,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'No se pudo descargar el archivo .ics.',
      });
    }
  });
}
