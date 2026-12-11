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
  firestoreDatabaseId?: string;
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

function unwrapFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return String(val.stringValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    const values = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return values.map(unwrapFirestoreValue).filter((v: any) => v !== undefined);
  }
  if ('mapValue' in val) {
    const fields = val.mapValue?.fields || {};
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      const unwrapped = unwrapFirestoreValue(v);
      if (unwrapped !== undefined) out[k] = unwrapped;
    }
    return out;
  }
  return undefined;
}

function unwrapFirestoreDoc(docJson: any): Record<string, any> | null {
  if (!docJson || !docJson.fields || typeof docJson.fields !== 'object') return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    const unwrapped = unwrapFirestoreValue(v);
    if (unwrapped !== undefined) out[k] = unwrapped;
  }
  return out;
}

function escapeIcsTextServer(val: string): string {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function toIcsUtcServer(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${safe.getUTCFullYear()}${pad(safe.getUTCMonth() + 1)}${pad(safe.getUTCDate())}T` +
    `${pad(safe.getUTCHours())}${pad(safe.getUTCMinutes())}${pad(safe.getUTCSeconds())}Z`
  );
}

function foldIcsLineServer(line: string): string {
  if (line.length <= 74) return line;
  const chunks: string[] = [line.slice(0, 74)];
  let remaining = line.slice(74);
  while (remaining.length > 0) {
    chunks.push(' ' + remaining.slice(0, 73));
    remaining = remaining.slice(73);
  }
  return chunks.join('\r\n');
}

function formatSharedRRuleServer(rule: any): string | null {
  if (!rule || !rule.enabled) return null;
  const map: Record<string, string> = {
    hours: 'HOURLY',
    days: 'DAILY',
    workdays: 'DAILY',
    weeks: 'WEEKLY',
    months: 'MONTHLY',
    years: 'YEARLY',
  };
  const freq = map[String(rule.unit || '')];
  if (!freq) return null;
  const interval = Math.max(1, Math.round(Number(rule.interval || 1)));
  const parts = [`FREQ=${freq}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (Array.isArray(rule.weekDays) && rule.weekDays.length > 0 && (freq === 'WEEKLY' || freq === 'DAILY')) {
    const dayMap = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const byDay = rule.weekDays.map((d: number) => dayMap[d]).filter(Boolean);
    if (byDay.length > 0) parts.push(`BYDAY=${byDay.join(',')}`);
  }
  if (rule.endCondition === 'count' && Number(rule.repeatCount) > 0) {
    parts.push(`COUNT=${Math.round(Number(rule.repeatCount))}`);
  } else if (rule.endCondition === 'until_date' && rule.repeatUntilDate) {
    parts.push(`UNTIL=${toIcsUtcServer(String(rule.repeatUntilDate))}`);
  }
  return parts.join(';');
}

export function registerCalendarRoutes(app: Express): void {
  const registerBoth = (
    method: 'get' | 'post',
    subpath: string,
    handler: (req: Request, res: Response) => void | Promise<void>
  ) => {
    app[method](subpath, handler);
    app[method](`${BASE_PATH}${subpath}`, handler);
  };

  // GET Public live .ics feed for a shared KronoTask board or Master board (active pending tasks only)
  registerBoth('get', '/api/calendar/ics/shared/:shareId', async (req, res) => {
    const shareId = String(req.params.shareId || '').trim();
    const token = String(req.query.token || '').trim();

    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(shareId) || !token) {
      res.status(400).type('text/plain').send('Enlace de calendario compartido inválido.');
      return;
    }

    const fbConfig = loadFirebaseAppletConfig();
    if (!fbConfig.projectId || !fbConfig.apiKey) {
      res.status(503).type('text/plain').send('Configuración de servidor no disponible.');
      return;
    }

    const dbId = fbConfig.firestoreDatabaseId || '(default)';
    const baseFirestore = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      fbConfig.projectId
    )}/databases/${encodeURIComponent(dbId)}/documents`;

    try {
      const metaResp = await fetch(
        `${baseFirestore}/shared_boards/${encodeURIComponent(shareId)}?key=${encodeURIComponent(fbConfig.apiKey)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (!metaResp.ok) {
        res.status(404).type('text/plain').send('Calendario compartido no encontrado o revocado.');
        return;
      }

      const metaDoc = unwrapFirestoreDoc(await metaResp.json());
      if (!metaDoc || metaDoc.active !== true || String(metaDoc.feedToken || '') !== token) {
        res.status(403).type('text/plain').send('Token inválido o calendario compartido desactivado.');
        return;
      }

      const allTaskDocs: Record<string, any>[] = [];
      let nextPageToken = '';
      for (let page = 0; page < 4; page++) {
        const pageParam = nextPageToken ? `&pageToken=${encodeURIComponent(nextPageToken)}` : '';
        const tasksResp = await fetch(
          `${baseFirestore}/shared_boards/${encodeURIComponent(shareId)}/tasks?pageSize=300${pageParam}&key=${encodeURIComponent(
            fbConfig.apiKey
          )}`,
          { headers: { Accept: 'application/json' } }
        );
        if (!tasksResp.ok) break;
        const tasksJson = (await tasksResp.json()) as { documents?: any[]; nextPageToken?: string };
        for (const docItem of tasksJson.documents || []) {
          const parsed = unwrapFirestoreDoc(docItem);
          if (parsed && parsed.id && parsed.status !== 'done') {
            allTaskDocs.push(parsed);
          }
        }
        nextPageToken = tasksJson.nextPageToken || '';
        if (!nextPageToken) break;
      }

      const boardTitle =
        metaDoc.scope === 'master'
          ? `KronoTask · Master (${metaDoc.ownerName || 'Compartido'})`
          : `KronoTask · ${metaDoc.sourceBoardName || 'Tablero'}`;
      const nowStamp = toIcsUtcServer();

      const lines: string[] = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//KronoTask//Live Shared Feed 1.0//ES',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        `X-WR-CALNAME:${escapeIcsTextServer(boardTitle)}`,
        `X-KRONOTASK-SCOPE:${metaDoc.scope === 'master' ? 'master' : 'board'}`,
        `X-KRONOTASK-SHARE-ID:${escapeIcsTextServer(shareId)}`,
        'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
        'X-PUBLISHED-TTL:PT15M',
      ];

      for (const task of allTaskDocs) {
        const startDate = new Date(String(task.startDate || ''));
        const endDate = new Date(String(task.endDate || ''));
        const safeStart = Number.isNaN(startDate.getTime()) ? new Date() : startDate;
        const safeEnd =
          Number.isNaN(endDate.getTime()) || endDate.getTime() <= safeStart.getTime()
            ? new Date(safeStart.getTime() + 30 * 60 * 1000)
            : endDate;
        const originBoardName = String(task.originBoardName || metaDoc.sourceBoardName || 'General');

        lines.push('BEGIN:VEVENT');
        lines.push(`UID:${escapeIcsTextServer(String(task.id))}@kronotask.app`);
        lines.push(`DTSTAMP:${nowStamp}`);
        lines.push(`DTSTART:${toIcsUtcServer(safeStart.toISOString())}`);
        lines.push(`DTEND:${toIcsUtcServer(safeEnd.toISOString())}`);
        lines.push(`SUMMARY:${escapeIcsTextServer(String(task.title || 'Tarea'))}`);
        if (task.description) {
          lines.push(`DESCRIPTION:${escapeIcsTextServer(String(task.description))}`);
        }
        if (task.meetingUrl) {
          lines.push(`URL:${String(task.meetingUrl)}`);
        }
        lines.push('STATUS:CONFIRMED');
        lines.push(`CATEGORIES:${escapeIcsTextServer(originBoardName)}`);
        lines.push(`X-KRONOTASK-TASK-ID:${escapeIcsTextServer(String(task.id))}`);
        lines.push(`X-KRONOTASK-BOARD-ID:${escapeIcsTextServer(String(task.originBoardId || 'board-work'))}`);
        lines.push(`X-KRONOTASK-BOARD-NAME:${escapeIcsTextServer(originBoardName)}`);
        lines.push(`X-KRONOTASK-STATUS:${escapeIcsTextServer(String(task.status || 'todo'))}`);
        lines.push(`X-KRONOTASK-PRIORITY:${escapeIcsTextServer(String(task.priority || 'media'))}`);
        lines.push(`X-KRONOTASK-TYPE:${escapeIcsTextServer(String(task.type || 'tarea'))}`);
        if (Array.isArray(task.tags) && task.tags.length > 0) {
          lines.push(`X-KRONOTASK-TAGS:${escapeIcsTextServer(JSON.stringify(task.tags))}`);
        }
        if (task.recurrence?.enabled && !task.recurrenceSeriesId) {
          const rrule = formatSharedRRuleServer(task.recurrence);
          if (rrule) lines.push(`RRULE:${rrule}`);
        }
        lines.push('END:VEVENT');
      }

      lines.push('END:VCALENDAR');
      const icsBody = lines.map(foldIcsLineServer).join('\r\n') + '\r\n';

      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', `inline; filename="kronotask-${shareId}.ics"`);
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.status(200).send(icsBody);
    } catch (err) {
      res
        .status(500)
        .type('text/plain')
        .send(err instanceof Error ? err.message : 'Error generando el feed .ics.');
    }
  });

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
