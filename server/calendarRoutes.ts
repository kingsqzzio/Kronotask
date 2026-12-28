import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Express, Request, Response } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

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

function toCanonicalUserKeyServer(emailOrKey: string): string {
  const clean = String(emailOrKey || '').trim();
  if (!clean) return '';
  if (clean.includes('@')) {
    return `email_${clean.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
  }
  return clean;
}

function signSupabaseJwt(payload: Record<string, any>, secret: string, kid?: string): string {
  const header: Record<string, string> = { alg: 'HS256', typ: 'JWT' };
  const resolvedKid = String(kid || process.env.SUPABASE_JWT_KID || '').trim();
  if (resolvedKid && !resolvedKid.includes('..') && !resolvedKid.includes('***')) {
    header.kid = resolvedKid;
  }
  const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

function getSupabasePublicConfigServer(): { url: string; anonKey: string } {
  const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = String(
    process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ''
  ).trim();
  return { url, anonKey };
}

function getSupabaseAdminKeyServer(): string {
  return String(
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  ).trim();
}

function getSupabaseAdminClient(): SupabaseClient | null {
  const { url } = getSupabasePublicConfigServer();
  const adminKey = getSupabaseAdminKeyServer();
  if (!url || !adminKey) return null;
  return createClient(url, adminKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function getSupabaseAnonClient(): SupabaseClient | null {
  const { url, anonKey } = getSupabasePublicConfigServer();
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function getServerSupabaseClient(): SupabaseClient | null {
  const { url, anonKey } = getSupabasePublicConfigServer();
  const key = getSupabaseAdminKeyServer() || anonKey;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

interface MintedSupabaseTokenEntry {
  token: string;
  expiresAtMs: number;
  authMode: 'native' | 'legacy';
}

const mintedSupabaseTokenCache = new Map<string, MintedSupabaseTokenEntry>();
const mintingInFlight = new Map<string, Promise<MintedSupabaseTokenEntry | null>>();

async function mintNativeSupabaseSessionToken(
  emailRaw: string,
  canonicalKey: string
): Promise<{ entry: MintedSupabaseTokenEntry | null; error?: string }> {
  const adminClient = getSupabaseAdminClient();
  const anonClient = getSupabaseAnonClient();
  const loginEmail = String(emailRaw || '').trim().toLowerCase();

  if (!adminClient || !anonClient || !loginEmail.includes('@')) {
    return { entry: null };
  }

  const cached = mintedSupabaseTokenCache.get(canonicalKey);
  if (cached && cached.expiresAtMs - Date.now() > 10 * 60 * 1000) {
    return { entry: cached };
  }

  const existingPromise = mintingInFlight.get(canonicalKey);
  if (existingPromise) {
    const res = await existingPromise;
    return { entry: res };
  }

  let lastError = '';
  const work = (async (): Promise<MintedSupabaseTokenEntry | null> => {
    try {
      let linkResult = await adminClient.auth.admin.generateLink({
        type: 'magiclink',
        email: loginEmail,
      });

      if (linkResult.error || !linkResult.data?.properties?.hashed_token) {
        // Ensure user exists if signup via magiclink wasn't enabled or user is brand new
        const createRes = await adminClient.auth.admin.createUser({
          email: loginEmail,
          email_confirm: true,
          user_metadata: { user_key: canonicalKey },
        });
        if (
          createRes.error &&
          !/already/i.test(createRes.error.message || '') &&
          !/exists/i.test(createRes.error.message || '')
        ) {
          lastError = createRes.error.message || 'No se pudo crear usuario en Supabase Auth.';
        }
        linkResult = await adminClient.auth.admin.generateLink({
          type: 'magiclink',
          email: loginEmail,
        });
      }

      if (linkResult.error || !linkResult.data?.properties?.hashed_token) {
        lastError = linkResult.error?.message || lastError || 'generateLink sin hashed_token.';
        return null;
      }

      const hashedToken = linkResult.data.properties.hashed_token;
      let verifyRes = await anonClient.auth.verifyOtp({
        token_hash: hashedToken,
        type: 'magiclink',
      });

      if (verifyRes.error || !verifyRes.data?.session?.access_token) {
        verifyRes = await anonClient.auth.verifyOtp({
          token_hash: hashedToken,
          type: 'email',
        });
      }

      const session = verifyRes.data?.session;
      if (verifyRes.error || !session?.access_token) {
        lastError = verifyRes.error?.message || 'verifyOtp no devolvió access_token.';
        return null;
      }

      const expiresAtMs = session.expires_at
        ? session.expires_at * 1000
        : Date.now() + Math.max(600, Number(session.expires_in || 3600)) * 1000;

      const entry: MintedSupabaseTokenEntry = {
        token: session.access_token,
        expiresAtMs,
        authMode: 'native',
      };
      mintedSupabaseTokenCache.set(canonicalKey, entry);
      return entry;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      return null;
    } finally {
      mintingInFlight.delete(canonicalKey);
    }
  })();

  mintingInFlight.set(canonicalKey, work);
  const entry = await work;
  return { entry, error: lastError || undefined };
}

function isAllowedOriginHost(originHost: string, requestHost: string): boolean {
  return (
    (Boolean(requestHost) && originHost === requestHost) ||
    originHost === 'localhost' ||
    originHost.startsWith('localhost:') ||
    originHost === '127.0.0.1' ||
    originHost.endsWith('.kings.qzz.io') ||
    originHost === 'kings.qzz.io' ||
    originHost.endsWith('.run.app')
  );
}

function applyAllowlistedCors(req: Request, res: Response): boolean {
  const origin = req.header('origin');
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const originHost = parsed.host.toLowerCase();
    const requestHost = (req.header('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (
      parsed.protocol === 'capacitor:' ||
      isAllowedOriginHost(originHost, requestHost)
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function validateMutationOrigin(req: Request): boolean {
  const origin = req.header('origin');
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'capacitor:') return true;
    const originHost = parsed.host.toLowerCase();
    const requestHost = (req.header('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (!requestHost) return true;
    return isAllowedOriginHost(originHost, requestHost);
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
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          Accept: 'text/calendar, text/plain, */*',
          'Cache-Control': 'no-cache, no-store, max-age=0',
          Pragma: 'no-cache',
          'User-Agent': 'Taskings-CalendarSync/1.0',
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
      if (
        !text.includes('BEGIN:VCALENDAR') &&
        !text.includes('BEGIN:VEVENT') &&
        !text.includes('BEGIN:VTODO')
      ) {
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

const icsFeedCache = new Map<string, { icsBody: string; expiresAt: number }>();
const ICS_CACHE_TTL_MS = 15 * 1000;

export function registerCalendarRoutes(app: Express): void {
  const registerBoth = (
    method: 'get' | 'post' | 'options',
    subpath: string,
    handler: (req: Request, res: Response) => void | Promise<void>
  ) => {
    app[method](subpath, handler);
    app[method](`${BASE_PATH}${subpath}`, handler);
  };

  // Runtime public Supabase config bootstrap (allows APK & web to discover public URL/anonKey from Render without rebuilding)
  registerBoth('options', '/api/auth/supabase-config', (req, res) => {
    if (!applyAllowlistedCors(req, res)) {
      res.status(403).end();
      return;
    }
    res.status(204).end();
  });

  registerBoth('get', '/api/auth/supabase-config', (req, res) => {
    if (!applyAllowlistedCors(req, res)) {
      res.status(403).json({ ok: false, configured: false });
      return;
    }
    const { url, anonKey } = getSupabasePublicConfigServer();
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      configured: Boolean(url && anonKey),
      hasServiceKey: Boolean(getSupabaseAdminKeyServer()),
      hasJwtSecret: Boolean(String(process.env.SUPABASE_JWT_SECRET || '').trim()),
      serviceName: process.env.RENDER_SERVICE_NAME || undefined,
      url,
      anonKey,
    });
  });

  // Preflight & POST Auth bridge: verify Firebase/Google/Kings Hub session and mint scoped Supabase RLS JWT
  registerBoth('options', '/api/auth/supabase-token', (req, res) => {
    if (!applyAllowlistedCors(req, res)) {
      res.status(403).end();
      return;
    }
    res.status(204).end();
  });

  registerBoth('post', '/api/auth/supabase-token', async (req, res) => {
    if (!applyAllowlistedCors(req, res) || !validateMutationOrigin(req)) {
      res.status(403).json({ ok: false, error: 'Origen no autorizado.' });
      return;
    }

    const account = await resolveAuthenticatedAccount(req);
    if (!account) {
      res.status(401).json({
        ok: false,
        error: 'Inicia sesión con Google o Kings Hub para autenticar Supabase.',
      });
      return;
    }

    const canonicalKey = toCanonicalUserKeyServer(account.email || account.key);
    const { url, anonKey } = getSupabasePublicConfigServer();

    // 1. Prefer native Supabase Auth JWT (signed directly by Supabase active ECC P-256 / current key)
    const nativeMint = await mintNativeSupabaseSessionToken(account.email, canonicalKey);
    if (nativeMint.entry) {
      res.status(200).json({
        ok: true,
        configured: true,
        authMode: 'native',
        serviceName: process.env.RENDER_SERVICE_NAME || undefined,
        token: nativeMint.entry.token,
        userKey: canonicalKey,
        expiresAt: nativeMint.entry.expiresAtMs,
        supabaseUrl: url || undefined,
        supabaseAnonKey: anonKey || undefined,
      });
      return;
    }

    // 2. Fallback to Legacy HS256 JWT if SUPABASE_JWT_SECRET is provided
    const jwtSecret = String(process.env.SUPABASE_JWT_SECRET || '').trim();
    if (!jwtSecret) {
      res.status(503).json({
        ok: false,
        configured: false,
        serviceName: process.env.RENDER_SERVICE_NAME || undefined,
        error: nativeMint.error
          ? `No se pudo emitir sesión nativa en Supabase (${nativeMint.error}) y falta SUPABASE_JWT_SECRET.`
          : 'Falta SUPABASE_SECRET_KEY o SUPABASE_JWT_SECRET en las variables del servidor.',
      });
      return;
    }

    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 7200; // 2 hours
    const token = signSupabaseJwt(
      {
        iss: 'supabase',
        role: 'authenticated',
        aud: 'authenticated',
        sub: canonicalKey,
        user_key: canonicalKey,
        email: account.email,
        iat,
        exp,
      },
      jwtSecret
    );

    res.status(200).json({
      ok: true,
      configured: true,
      authMode: 'legacy',
      serviceName: process.env.RENDER_SERVICE_NAME || undefined,
      token,
      userKey: canonicalKey,
      expiresAt: exp * 1000,
      supabaseUrl: url || undefined,
      supabaseAnonKey: anonKey || undefined,
    });
  });

  // GET Public live .ics feed for a shared KronoTask board or Master board (active pending tasks only)
  registerBoth('get', '/api/calendar/ics/shared/:shareId', async (req, res) => {
    const shareId = String(req.params.shareId || '').trim();
    const token = String(req.query.token || '').trim();

    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(shareId) || !token) {
      res.status(400).type('text/plain').send('Enlace de calendario compartido inválido.');
      return;
    }

    const tokenDigest = crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
    const cacheKey = `${shareId}:${tokenDigest}`;
    const bypassCache =
      String(req.headers['cache-control'] || '').toLowerCase().includes('no-cache') ||
      String(req.headers.pragma || '').toLowerCase().includes('no-cache');
    const cachedFeed = !bypassCache ? icsFeedCache.get(cacheKey) : undefined;
    if (cachedFeed && cachedFeed.expiresAt > Date.now()) {
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', `inline; filename="taskings-${shareId}.ics"`);
      res.setHeader('Cache-Control', 'public, max-age=15, must-revalidate');
      res.status(200).send(cachedFeed.icsBody);
      return;
    }

    let metaDoc: Record<string, any> | null = null;
    const allTaskDocs: Record<string, any>[] = [];
    let resolvedFromSupabase = false;

    // 1. Primary source: Supabase chronotask_shared_boards + chronotask_shared_tasks
    const serverSupabase = getServerSupabaseClient();
    if (serverSupabase) {
      try {
        const { data: sbMeta } = await serverSupabase
          .from('chronotask_shared_boards')
          .select('*')
          .eq('share_id', shareId)
          .maybeSingle();

        if (sbMeta) {
          if (sbMeta.active !== true || String(sbMeta.feed_token || '') !== token) {
            res.status(403).type('text/plain').send('Token inválido o calendario compartido desactivado.');
            return;
          }
          metaDoc = {
            scope: sbMeta.scope,
            ownerName: sbMeta.owner_name,
            sourceBoardName: sbMeta.source_board_name,
            active: sbMeta.active,
            feedToken: sbMeta.feed_token,
          };
          const { data: sbTasks } = await serverSupabase
            .from('chronotask_shared_tasks')
            .select('payload')
            .eq('share_id', shareId)
            .limit(500);
          (sbTasks || []).forEach((row: any) => {
            const t = row?.payload;
            if (t && t.id && t.status !== 'done') {
              allTaskDocs.push(t);
            }
          });
          resolvedFromSupabase = true;
        }
      } catch (supaErr) {
        console.warn('[ICS Feed] Supabase read fallback to DRP Firestore:', supaErr);
      }
    }

    try {
      // 2. Fallback DRP source: Firestore REST API (if share lives in Firebase DRP)
      if (!resolvedFromSupabase) {
        const fbConfig = loadFirebaseAppletConfig();
        if (!fbConfig.projectId || !fbConfig.apiKey) {
          res.status(404).type('text/plain').send('Calendario compartido no encontrado.');
          return;
        }

        const dbId = fbConfig.firestoreDatabaseId || '(default)';
        const baseFirestore = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
          fbConfig.projectId
        )}/databases/${encodeURIComponent(dbId)}/documents`;

        const metaResp = await fetch(
          `${baseFirestore}/shared_boards/${encodeURIComponent(shareId)}?key=${encodeURIComponent(fbConfig.apiKey)}`,
          { headers: { Accept: 'application/json' } }
        );
        if (!metaResp.ok) {
          res.status(404).type('text/plain').send('Calendario compartido no encontrado o revocado.');
          return;
        }

        metaDoc = unwrapFirestoreDoc(await metaResp.json());
        if (!metaDoc || metaDoc.active !== true || String(metaDoc.feedToken || '') !== token) {
          res.status(403).type('text/plain').send('Token inválido o calendario compartido desactivado.');
          return;
        }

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
      }

      if (!metaDoc) {
        res.status(404).type('text/plain').send('Calendario compartido no encontrado o revocado.');
        return;
      }

      const boardTitle =
        metaDoc.scope === 'master'
          ? `Taskings · Master (${metaDoc.ownerName || 'Compartido'})`
          : `Taskings · ${metaDoc.sourceBoardName || 'Tablero'}`;
      const nowStamp = toIcsUtcServer();

      const lines: string[] = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Taskings//Live Shared Feed 1.0//ES',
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
      icsFeedCache.set(cacheKey, { icsBody, expiresAt: Date.now() + ICS_CACHE_TTL_MS });

      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', `inline; filename="taskings-${shareId}.ics"`);
      res.setHeader('Cache-Control', 'public, max-age=15, must-revalidate');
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
