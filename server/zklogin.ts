import crypto from 'node:crypto';
import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import { jwtToAddress } from '@mysten/sui/zklogin';
import {
  appendSessionCookie,
  extractSessionToken as extractDiscordSessionToken,
  isAllowedOrigin,
  parseCookieHeader,
} from './auth.ts';
import {
  AccountLinkConflictError,
  createAuthSession,
  getPlayerBySessionToken,
  upsertZkLoginPlayer,
} from './db.ts';
import { createRateLimiter } from './rateLimit.ts';
import {
  type GasSponsorshipStatus,
  type SponsorServiceOptions,
  getSponsorConfigStatus,
} from './suiSponsor.ts';

export const ZKLOGIN_SESSION_COOKIE_NAME = 'sq_zk_session';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ZKLOGIN_SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const OAUTH_STATE_TTL_MS = 1000 * 60 * 10; // 10 minutes

export interface VerifiedGoogleIdClaims {
  sub: string;
  aud: string;
  iss: string;
  nonce: string;
  exp: number;
  email?: string;
}

export interface ZkLoginSession {
  suiAddress: string;
  subHash: string;
  maxEpoch: number | null;
  issuedAtMs: number;
  expiresAtMs: number;
}

export interface ZkLoginRequest extends Request {
  zkLogin?: ZkLoginSession;
  zkLoginToken?: string;
}

export interface ZkLoginConfigStatus {
  googleConfigured: boolean;
  proverConfigured: boolean;
  proverMode: 'enoki' | 'custom' | 'none';
  hasPersistentSaltSecret: boolean;
  callbackPath: string;
  network: string;
  missingEnvVars: string[];
  gasSponsorship: GasSponsorshipStatus;
}

export interface ZkLoginRouterOptions {
  verifyIdToken?: (
    idToken: string,
    expectedClientId: string,
  ) => Promise<VerifiedGoogleIdClaims>;
  sponsorOptions?: SponsorServiceOptions;
}

interface JwksCacheEntry {
  keys: Array<Record<string, unknown>>;
  expiresAtMs: number;
}

let jwksCache: JwksCacheEntry | null = null;
const ephemeralSaltSecret = crypto.randomBytes(32);
const ephemeralSessionSecret = crypto.randomBytes(32);

function sanitizeEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getGoogleClientId(): string {
  return sanitizeEnvValue(process.env.GOOGLE_CLIENT_ID);
}

const ENOKI_API_BASE_URL = 'https://api.enoki.mystenlabs.com/v1';

function getZkLoginProverUrl(): string {
  return sanitizeEnvValue(process.env.ZKLOGIN_PROVER_URL);
}

function getEnokiApiKey(): string {
  return sanitizeEnvValue(process.env.ENOKI_API_KEY);
}

function getEnokiNetwork(): 'testnet' | 'mainnet' {
  const net = (process.env.SUI_NETWORK || 'testnet').trim().toLowerCase();
  return net === 'mainnet' ? 'mainnet' : 'testnet';
}

function extractEnokiErrorMessage(data: Record<string, unknown>, fallback: string): string {
  const errors = data.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const first = errors[0] as Record<string, unknown> | undefined;
    if (first && typeof first.message === 'string' && first.message.trim()) {
      return first.message;
    }
  }
  if (typeof data.message === 'string' && data.message.trim()) {
    return data.message;
  }
  return fallback;
}

function getSaltSecret(): Buffer {
  const raw = sanitizeEnvValue(process.env.ZKLOGIN_SALT_SECRET);
  if (raw) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  return ephemeralSaltSecret;
}

function getSessionSecret(): Buffer {
  const raw = sanitizeEnvValue(process.env.ZKLOGIN_SESSION_SECRET);
  if (raw) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  return ephemeralSessionSecret;
}

export function getZkLoginConfigStatus(
  sponsorOptions?: SponsorServiceOptions,
): ZkLoginConfigStatus {
  const enokiKey = getEnokiApiKey();
  const proverUrl = getZkLoginProverUrl();
  const proverMode: ZkLoginConfigStatus['proverMode'] = enokiKey
    ? 'enoki'
    : proverUrl
      ? 'custom'
      : 'none';
  const proverConfigured = proverMode !== 'none';
  const missingEnvVars: string[] = [];
  if (!getGoogleClientId()) missingEnvVars.push('GOOGLE_CLIENT_ID');
  if (!proverConfigured) missingEnvVars.push('ENOKI_API_KEY');
  const hasPersistentSaltSecret =
    Boolean(enokiKey) || Boolean(sanitizeEnvValue(process.env.ZKLOGIN_SALT_SECRET));
  return {
    googleConfigured: Boolean(getGoogleClientId()),
    proverConfigured,
    proverMode,
    hasPersistentSaltSecret,
    callbackPath: '/auth/google/callback',
    network: (process.env.SUI_NETWORK || 'testnet').trim().toLowerCase() || 'testnet',
    missingEnvVars,
    gasSponsorship: getSponsorConfigStatus(sponsorOptions),
  };
}

function getExplicitGoogleRedirectUris(): string[] {
  const raw = sanitizeEnvValue(process.env.GOOGLE_REDIRECT_URI);
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const candidate = sanitizeEnvValue(part);
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (
        parsed.protocol === 'https:' ||
        (parsed.protocol === 'http:' &&
          (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))
      ) {
        out.push(parsed.toString());
      }
    } catch {
      // Ignore malformed URI
    }
  }
  return out;
}

export function resolveGoogleRedirectUri(
  requestedOrigin?: string,
  req?: Pick<Request, 'header'>,
): string | null {
  const explicitUris = getExplicitGoogleRedirectUris();
  let activeOrigin: string | null = null;

  if (requestedOrigin) {
    if (!isAllowedOrigin(requestedOrigin)) {
      return null;
    }
    activeOrigin = new URL(requestedOrigin).origin;
  } else {
    const referer = req?.header('referer');
    let refererOrigin: string | undefined;
    if (referer) {
      try {
        refererOrigin = new URL(referer).origin;
      } catch {
        refererOrigin = undefined;
      }
    }
    const candidates = [
      req?.header('origin'),
      refererOrigin,
      sanitizeEnvValue(process.env.APP_URL),
      sanitizeEnvValue(process.env.SHARED_APP_URL),
    ];
    for (const candidate of candidates) {
      if (candidate && isAllowedOrigin(candidate)) {
        activeOrigin = new URL(candidate).origin;
        break;
      }
    }
  }

  if (activeOrigin) {
    const matching = explicitUris.find(
      (uri) => new URL(uri).origin === activeOrigin,
    );
    if (matching) return matching;
    return `${activeOrigin}/auth/google/callback`;
  }

  return explicitUris[0] ?? null;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64url');
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, 'base64url');
}

function signHmacToken(prefix: string, payload: unknown): string {
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${prefix}.${body}`, 'utf8')
    .digest('base64url');
  return `${prefix}.${body}.${sig}`;
}

function verifyHmacToken<T>(prefix: string, token: string): T | null {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== prefix) return null;
  const [, body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${prefix}.${body}`, 'utf8')
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    return JSON.parse(base64UrlDecode(body).toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function deriveStatelessUserSalt(params: {
  iss: string;
  aud: string;
  sub: string;
}): string {
  // 16-byte (128-bit) unsigned BigInt salt derived deterministically via HKDF-SHA256
  const saltBytes = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      getSaltSecret(),
      Buffer.from(`google:${params.aud}:${params.sub}`, 'utf8'),
      Buffer.from('sui-quickfire-zklogin-salt-v1', 'utf8'),
      16,
    ),
  );
  // Ensure positive non-zero 128-bit scalar cleanly within BN254 field
  return BigInt(`0x${saltBytes.toString('hex')}`).toString(10);
}

export function issueZkLoginSessionToken(params: {
  suiAddress: string;
  subHash: string;
  maxEpoch: number | null;
  nowMs?: number;
}): { token: string; session: ZkLoginSession } {
  const nowMs = params.nowMs ?? Date.now();
  const expiresAtMs = nowMs + ZKLOGIN_SESSION_TTL_MS;
  const session: ZkLoginSession = {
    suiAddress: params.suiAddress.toLowerCase(),
    subHash: params.subHash,
    maxEpoch: params.maxEpoch,
    issuedAtMs: nowMs,
    expiresAtMs,
  };
  return {
    token: signHmacToken('sq_zk_v1', session),
    session,
  };
}

export function verifyZkLoginSessionToken(
  token: string,
  nowMs: number = Date.now(),
): ZkLoginSession | null {
  const decoded = verifyHmacToken<ZkLoginSession>('sq_zk_v1', token);
  if (!decoded) return null;
  if (
    typeof decoded.suiAddress !== 'string' ||
    !/^0x[0-9a-f]{64}$/.test(decoded.suiAddress) ||
    typeof decoded.expiresAtMs !== 'number' ||
    nowMs > decoded.expiresAtMs
  ) {
    return null;
  }
  return decoded;
}

async function fetchGoogleJwks(): Promise<Array<Record<string, unknown>>> {
  const now = Date.now();
  if (jwksCache && now < jwksCache.expiresAtMs) {
    return jwksCache.keys;
  }

  const resp = await fetch(GOOGLE_JWKS_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    throw new Error(`Unable to fetch Google OIDC JWKS (${resp.status}).`);
  }

  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch
    ? Math.max(60_000, Math.min(3600_000, Number(maxAgeMatch[1]) * 1000))
    : 300_000;

  const json = (await resp.json()) as {
    keys?: Array<Record<string, unknown>>;
  };
  if (!Array.isArray(json.keys) || json.keys.length === 0) {
    throw new Error('Google JWKS response contained no signing keys.');
  }

  jwksCache = { keys: json.keys, expiresAtMs: now + ttlMs };
  return json.keys;
}

export async function verifyGoogleIdTokenWithJwks(
  idToken: string,
  expectedClientId: string,
): Promise<VerifiedGoogleIdClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    payload = JSON.parse(
      base64UrlDecode(payloadB64).toString('utf8'),
    ) as Record<string, unknown>;
  } catch {
    throw new Error('Invalid JWT encoding.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported or missing JWT signing algorithm/key ID.');
  }

  const keys = await fetchGoogleJwks();
  let matchingKey = keys.find((k) => k.kid === header.kid);
  if (!matchingKey) {
    // Force refresh once on key rotation miss
    jwksCache = null;
    const freshKeys = await fetchGoogleJwks();
    matchingKey = freshKeys.find((k) => k.kid === header.kid);
  }
  if (!matchingKey) {
    throw new Error('Google signing key not found for JWT kid.');
  }

  const publicKey = crypto.createPublicKey({
    key: matchingKey as crypto.JsonWebKey,
    format: 'jwk',
  });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = base64UrlDecode(sigB64);

  const validSig = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
  if (!validSig) {
    throw new Error('Google ID token signature verification failed.');
  }

  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') {
    throw new Error('Invalid Google ID token issuer.');
  }

  const aud = typeof payload.aud === 'string' ? payload.aud : '';
  if (!expectedClientId || aud !== expectedClientId) {
    throw new Error('Google ID token audience does not match GOOGLE_CLIENT_ID.');
  }

  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!exp || exp <= nowSec) {
    throw new Error('Google ID token has expired.');
  }

  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const nonce = typeof payload.nonce === 'string' ? payload.nonce : '';
  if (!sub || !nonce) {
    throw new Error('Google ID token is missing required sub or nonce claim.');
  }

  return {
    sub,
    aud,
    iss,
    nonce,
    exp,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
}

export function extractZkLoginToken(req: Request): {
  token: string | null;
  source: 'header' | 'bearer' | 'cookie' | null;
} {
  // Dedicated header allows sending BOTH Discord Bearer token and zkLogin session together
  const dedicatedHeader = req.header('x-zklogin-token')?.trim();
  if (dedicatedHeader) {
    return { token: dedicatedHeader, source: 'header' };
  }

  const authHeader = req.header('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.startsWith('sq_zk_v1.')) {
      return { token: bearer, source: 'bearer' };
    }
  }

  const cookies = parseCookieHeader(req.header('cookie'));
  const cookieToken = cookies[ZKLOGIN_SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }

  // Fallback for Discord session token presence check only (never treats Discord token as zkLogin)
  void extractDiscordSessionToken;
  return { token: null, source: null };
}

function isRequestHttps(req: Request): boolean {
  const xfProto = req.header('x-forwarded-proto');
  if (xfProto) {
    return xfProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return req.secure || req.protocol === 'https';
}

function appendZkLoginCookie(req: Request, res: Response, token: string): void {
  const secure = isRequestHttps(req);
  const parts = [
    `${ZKLOGIN_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(ZKLOGIN_SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function clearZkLoginCookie(req: Request, res: Response): void {
  const secure = isRequestHttps(req);
  const parts = [
    `${ZKLOGIN_SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function hasValidMutationOrigin(req: Request): boolean {
  if (req.header('x-requested-with') === 'XMLHttpRequest') {
    return true;
  }
  const origin = req.header('origin');
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host;
    const expectedHost = (
      req.header('x-forwarded-host') ||
      req.header('host') ||
      ''
    )
      .split(',')[0]
      .trim();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

export function resolveOptionalZkLogin(req: ZkLoginRequest): ZkLoginSession | null {
  const { token, source } = extractZkLoginToken(req);
  if (!token) return null;
  if (
    source === 'cookie' &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
    !hasValidMutationOrigin(req)
  ) {
    return null;
  }
  const session = verifyZkLoginSessionToken(token);
  if (session) {
    req.zkLogin = session;
    req.zkLoginToken = token;
  }
  return session;
}

export function requireZkLogin(
  req: ZkLoginRequest,
  res: Response,
  next: NextFunction,
): void {
  const { token, source } = extractZkLoginToken(req);
  if (!token) {
    res.status(401).json({
      error: 'ZKLOGIN_REQUIRED',
      message: 'Google zkLogin authentication is required for ranked Sui actions.',
    });
    return;
  }

  if (
    source === 'cookie' &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
    !hasValidMutationOrigin(req)
  ) {
    res.status(403).json({ error: 'INVALID_ORIGIN', message: 'Invalid request origin.' });
    return;
  }

  const session = verifyZkLoginSessionToken(token);
  if (!session) {
    res.status(401).json({
      error: 'ZKLOGIN_EXPIRED',
      message: 'Your Google zkLogin session expired or is invalid. Sign in again.',
    });
    return;
  }

  req.zkLogin = session;
  req.zkLoginToken = token;
  next();
}

function renderGoogleCallbackHtml(): string {
  // Parses fragment (#id_token=...&state=...) strictly client-side and posts back to opener,
  // or redirects back into the app with a hash fragment when mobile browsers drop window.opener.
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SUI QUICKFIRE · zkLogin</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #040812;
        color: #f8fafc;
        font-family: system-ui, -apple-system, sans-serif;
        padding: 24px;
      }
      .card {
        max-width: 380px;
        width: 100%;
        border: 1px solid rgba(77, 162, 255, 0.25);
        background: #081020;
        border-radius: 18px;
        padding: 24px;
        text-align: center;
      }
      h1 { font-size: 18px; margin: 0 0 8px; }
      p { font-size: 14px; color: #94a3b8; margin: 0; line-height: 1.5; }
      .btn {
        display: none;
        margin-top: 16px;
        padding: 12px 18px;
        border-radius: 12px;
        background: linear-gradient(90deg, #4da2ff, #22d3ee);
        color: #030712;
        font-weight: 700;
        font-size: 14px;
        text-decoration: none;
      }
    </style>
  </head>
  <body>
    <div class="card">
      <h1 id="title">Completing zkLogin...</h1>
      <p id="desc">Returning securely to SUI QUICKFIRE...</p>
      <a id="continueLink" class="btn" href="/">Continue to SUI QUICKFIRE</a>
    </div>
    <script>
      (function () {
        var rawHash = window.location.hash ? window.location.hash.slice(1) : '';
        var hashParams = new URLSearchParams(rawHash);
        var queryParams = new URLSearchParams(window.location.search || '');
        var error = hashParams.get('error') || queryParams.get('error');
        var idToken = hashParams.get('id_token');
        var state = hashParams.get('state') || queryParams.get('state') || '';
        var errorMessage = error === 'access_denied'
          ? 'Google authorization was cancelled.'
          : (error || 'Google sign-in did not return an ID token.');

        var payload = idToken
          ? {
              type: 'GOOGLE_ZKLOGIN_OAUTH_SUCCESS',
              idToken: idToken,
              state: state
            }
          : {
              type: 'GOOGLE_ZKLOGIN_OAUTH_ERROR',
              errorCode: error || 'MISSING_ID_TOKEN',
              message: errorMessage
            };

        if (window.opener && typeof window.opener.postMessage === 'function') {
          try {
            window.opener.postMessage(payload, '*');
            window.close();
            return;
          } catch (_err) {
            // Fall through to BroadcastChannel / same-tab redirect
          }
        }

        if (typeof BroadcastChannel === 'function') {
          try {
            var bc = new BroadcastChannel('sui_quickfire_zklogin_oauth');
            bc.postMessage(payload);
            bc.close();
          } catch (_bcErr) {
            // Ignore BroadcastChannel restriction
          }
        }

        var returnUrl = idToken
          ? '/#zklogin_id_token=' + encodeURIComponent(idToken) +
            (state ? '&zklogin_state=' + encodeURIComponent(state) : '')
          : '/#zklogin_error=' + encodeURIComponent(errorMessage);

        var link = document.getElementById('continueLink');
        if (link) {
          link.setAttribute('href', returnUrl);
          link.style.display = 'inline-block';
        }
        window.location.replace(returnUrl);
      })();
    </script>
  </body>
</html>`;
}

export function createZkLoginRouter(options: ZkLoginRouterOptions = {}): Router {
  const router = express.Router();
  const verifyToken = options.verifyIdToken ?? verifyGoogleIdTokenWithJwks;

  const authRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'zklogin_auth',
    message: 'Too many zkLogin requests. Please wait a moment and try again.',
  });

  router.get('/api/zklogin/status', (_req, res) => {
    res.json(getZkLoginConfigStatus(options.sponsorOptions));
  });

  router.get('/api/zklogin/url', authRateLimiter, (req, res) => {
    const clientId = getGoogleClientId();
    if (!clientId) {
      res.status(503).json({
        error: 'GOOGLE_ZKLOGIN_NOT_CONFIGURED',
        message:
          'Google zkLogin is not configured on this server yet (missing GOOGLE_CLIENT_ID). Guest solo rounds remain available.',
        missingEnvVars: ['GOOGLE_CLIENT_ID'],
      });
      return;
    }

    const nonce = typeof req.query.nonce === 'string' ? req.query.nonce.trim() : '';
    if (!nonce || nonce.length < 16 || nonce.length > 128) {
      res.status(400).json({
        error: 'INVALID_NONCE',
        message: 'A valid zkLogin ephemeral nonce is required.',
      });
      return;
    }

    const requestedOrigin =
      typeof req.query.redirectOrigin === 'string'
        ? req.query.redirectOrigin.trim()
        : undefined;
    const redirectUri = resolveGoogleRedirectUri(requestedOrigin, req);
    if (!redirectUri) {
      res.status(400).json({
        error: 'INVALID_REDIRECT_ORIGIN',
        message: 'Unable to resolve an allowlisted Google OAuth redirect URI.',
      });
      return;
    }

    const state = signHmacToken('sq_zk_state_v1', {
      nonce,
      redirectUri,
      iat: Date.now(),
      exp: Date.now() + OAUTH_STATE_TTL_MS,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'id_token',
      scope: 'openid',
      nonce,
      state,
      prompt: 'select_account',
    });

    res.json({
      url: `${GOOGLE_AUTH_URL}?${params.toString()}`,
      redirectUri,
      state,
    });
  });

  router.get(['/auth/google/callback', '/auth/google/callback/'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(renderGoogleCallbackHtml());
  });

  router.post('/api/zklogin/session', authRateLimiter, async (req, res) => {
    if (!hasValidMutationOrigin(req)) {
      res.status(403).json({ error: 'INVALID_ORIGIN', message: 'Invalid request origin.' });
      return;
    }

    const clientId = getGoogleClientId();
    if (!clientId) {
      res.status(503).json({
        error: 'GOOGLE_ZKLOGIN_NOT_CONFIGURED',
        message: 'Google zkLogin is not configured on this server (missing GOOGLE_CLIENT_ID).',
      });
      return;
    }

    const idToken =
      typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      res.status(400).json({
        error: 'MISSING_ID_TOKEN',
        message: 'Google OIDC idToken is required.',
      });
      return;
    }

    const stateToken =
      typeof req.body?.state === 'string' ? req.body.state.trim() : '';
    let expectedNonce: string | null = null;
    if (stateToken) {
      const stateClaims = verifyHmacToken<{
        nonce?: string;
        exp?: number;
      }>('sq_zk_state_v1', stateToken);
      if (
        !stateClaims ||
        typeof stateClaims.nonce !== 'string' ||
        typeof stateClaims.exp !== 'number' ||
        Date.now() > stateClaims.exp
      ) {
        res.status(401).json({
          error: 'INVALID_OAUTH_STATE',
          message: 'Google zkLogin OAuth state expired or failed verification.',
        });
        return;
      }
      expectedNonce = stateClaims.nonce;
    }

    let claims: VerifiedGoogleIdClaims;
    try {
      claims = await verifyToken(idToken, clientId);
    } catch (err) {
      res.status(401).json({
        error: 'INVALID_GOOGLE_ID_TOKEN',
        message:
          err instanceof Error
            ? err.message
            : 'Google ID token verification failed.',
      });
      return;
    }

    if (expectedNonce && claims.nonce !== expectedNonce) {
      res.status(401).json({
        error: 'NONCE_MISMATCH',
        message: 'Google ID token nonce does not match the issued zkLogin session state.',
      });
      return;
    }

    const maxEpoch =
      typeof req.body?.maxEpoch === 'number' &&
      Number.isInteger(req.body.maxEpoch) &&
      req.body.maxEpoch > 0
        ? req.body.maxEpoch
        : null;

    const enokiApiKey = getEnokiApiKey();
    let userSalt: string;
    let suiAddress: string;

    if (enokiApiKey) {
      try {
        const enokiResp = await fetch(`${ENOKI_API_BASE_URL}/zklogin`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${enokiApiKey}`,
            'zklogin-jwt': idToken,
            Accept: 'application/json',
            'Request-Id': crypto.randomUUID(),
          },
        });
        const enokiJson = (await enokiResp.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
        if (!enokiResp.ok) {
          res.status(502).json({
            error: 'ENOKI_ZKLOGIN_ERROR',
            message: extractEnokiErrorMessage(
              enokiJson,
              `Enoki zkLogin identity lookup failed (${enokiResp.status}). Verify your ENOKI_API_KEY and Google Client ID registration in Enoki Portal.`,
            ),
          });
          return;
        }
        const data = (enokiJson.data ?? {}) as Record<string, unknown>;
        if (typeof data.salt !== 'string' || typeof data.address !== 'string') {
          res.status(502).json({
            error: 'ENOKI_ZKLOGIN_ERROR',
            message: 'Enoki zkLogin response was missing salt or address.',
          });
          return;
        }
        userSalt = data.salt;
        suiAddress = data.address.toLowerCase();
      } catch (err) {
        res.status(502).json({
          error: 'ENOKI_UNREACHABLE',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to reach Mysten Enoki zkLogin endpoint.',
        });
        return;
      }
    } else {
      userSalt = deriveStatelessUserSalt({
        iss: claims.iss,
        aud: claims.aud,
        sub: claims.sub,
      });
      suiAddress = jwtToAddress(idToken, userSalt, false).toLowerCase();
    }

    const subHash = crypto
      .createHash('sha256')
      .update(`${claims.iss}:${claims.aud}:${claims.sub}`, 'utf8')
      .digest('hex');

    const { token, session } = issueZkLoginSessionToken({
      suiAddress,
      subHash,
      maxEpoch,
    });

    const { token: existingAppToken } = extractDiscordSessionToken(req);
    const existingAppPlayer = existingAppToken
      ? getPlayerBySessionToken(existingAppToken)
      : null;

    let player;
    try {
      player = upsertZkLoginPlayer({
        suiAddress: session.suiAddress,
        subHash: session.subHash,
        currentPlayerId: existingAppPlayer?.id ?? null,
      });
    } catch (err) {
      if (err instanceof AccountLinkConflictError) {
        res.status(409).json({
          error: err.code,
          message: err.message,
        });
        return;
      }
      throw err;
    }

    const appSessionToken =
      existingAppPlayer && existingAppPlayer.id === player.id && existingAppToken
        ? existingAppToken
        : createAuthSession(player.id).token;

    appendZkLoginCookie(req, res, token);
    appendSessionCookie(req, res, appSessionToken);

    res.json({
      authenticated: true,
      sessionToken: token,
      appSessionToken,
      player,
      suiAddress: session.suiAddress,
      userSalt,
      maxEpoch: session.maxEpoch,
      expiresAtMs: session.expiresAtMs,
      hasPersistentSaltSecret:
        Boolean(enokiApiKey) || Boolean(sanitizeEnvValue(process.env.ZKLOGIN_SALT_SECRET)),
    });
  });

  router.get('/api/zklogin/me', (req: ZkLoginRequest, res) => {
    const session = resolveOptionalZkLogin(req);
    if (!session) {
      res.json({
        authenticated: false,
        suiAddress: null,
        maxEpoch: null,
        expiresAtMs: null,
        appSessionToken: null,
        player: null,
      });
      return;
    }

    const { token: existingAppToken } = extractDiscordSessionToken(req);
    let player = existingAppToken ? getPlayerBySessionToken(existingAppToken) : null;
    let appSessionToken = existingAppToken;

    if (!player || player.suiAddress !== session.suiAddress) {
      try {
        player = upsertZkLoginPlayer({
          suiAddress: session.suiAddress,
          subHash: session.subHash,
          currentPlayerId: player && !player.suiAddress ? player.id : null,
        });
      } catch {
        player = upsertZkLoginPlayer({
          suiAddress: session.suiAddress,
          subHash: session.subHash,
        });
      }
      appSessionToken = createAuthSession(player.id).token;
      appendSessionCookie(req, res, appSessionToken);
    }

    res.json({
      authenticated: true,
      sessionToken: req.zkLoginToken,
      appSessionToken,
      player,
      suiAddress: session.suiAddress,
      maxEpoch: session.maxEpoch,
      expiresAtMs: session.expiresAtMs,
    });
  });

  router.post('/api/zklogin/logout', (req, res) => {
    const { source } = extractZkLoginToken(req);
    if (source === 'cookie' && !hasValidMutationOrigin(req)) {
      res.status(403).json({ error: 'INVALID_ORIGIN', message: 'Invalid request origin.' });
      return;
    }
    clearZkLoginCookie(req, res);
    res.json({ ok: true });
  });

  function normalizeAndValidateZkProof(raw: unknown): {
    proofPoints: Record<string, unknown>;
    issBase64Details: Record<string, unknown>;
    headerBase64: string;
    addressSeed?: string;
  } | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const top = raw as Record<string, unknown>;
    const candidate =
      top.data && typeof top.data === 'object' && !Array.isArray(top.data)
        ? (top.data as Record<string, unknown>)
        : top;

    const proofPoints = candidate.proofPoints;
    const issBase64Details = candidate.issBase64Details;
    const headerBase64 = candidate.headerBase64;

    if (
      !proofPoints ||
      typeof proofPoints !== 'object' ||
      Array.isArray(proofPoints) ||
      !issBase64Details ||
      typeof issBase64Details !== 'object' ||
      Array.isArray(issBase64Details) ||
      typeof headerBase64 !== 'string' ||
      headerBase64.trim().length === 0
    ) {
      return null;
    }

    const normalized: {
      proofPoints: Record<string, unknown>;
      issBase64Details: Record<string, unknown>;
      headerBase64: string;
      addressSeed?: string;
    } = {
      proofPoints: proofPoints as Record<string, unknown>,
      issBase64Details: issBase64Details as Record<string, unknown>,
      headerBase64: headerBase64.trim(),
    };
    if (typeof candidate.addressSeed === 'string' && candidate.addressSeed.trim()) {
      normalized.addressSeed = candidate.addressSeed.trim();
    }
    return normalized;
  }

  router.post(
    '/api/sui/zklogin/prove',
    authRateLimiter,
    requireZkLogin,
    async (req: ZkLoginRequest, res) => {
      const enokiApiKey = getEnokiApiKey();
      const proverUrl = getZkLoginProverUrl();
      if (!enokiApiKey && !proverUrl) {
        res.status(503).json({
          error: 'PROVER_NOT_CONFIGURED',
          message:
            'No Sui Testnet zkLogin prover is configured (set ENOKI_API_KEY or a self-hosted Testnet ZKLOGIN_PROVER_URL). Ranked on-chain transactions require a Testnet zkLogin prover.',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      if (
        typeof body.jwt !== 'string' ||
        typeof body.extendedEphemeralPublicKey !== 'string' ||
        typeof body.jwtRandomness !== 'string' ||
        typeof body.salt !== 'string' ||
        typeof body.maxEpoch !== 'number'
      ) {
        res.status(400).json({
          error: 'INVALID_PROVER_INPUT',
          message:
            'Expected jwt, extendedEphemeralPublicKey, maxEpoch, jwtRandomness, and salt.',
        });
        return;
      }

      if (enokiApiKey) {
        try {
          const enokiResp = await fetch(`${ENOKI_API_BASE_URL}/zklogin/zkp`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${enokiApiKey}`,
              'zklogin-jwt': body.jwt,
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'Request-Id': crypto.randomUUID(),
            },
            body: JSON.stringify({
              network: getEnokiNetwork(),
              ephemeralPublicKey: body.extendedEphemeralPublicKey,
              maxEpoch: body.maxEpoch,
              randomness: body.jwtRandomness,
            }),
          });

          const enokiJson = (await enokiResp.json().catch(() => ({}))) as Record<
            string,
            unknown
          >;
          if (!enokiResp.ok) {
            res.status(502).json({
              error: 'ZKLOGIN_PROVER_ERROR',
              message: extractEnokiErrorMessage(
                enokiJson,
                `Enoki zkLogin proof request failed (${enokiResp.status}).`,
              ),
            });
            return;
          }
          const validatedProof = normalizeAndValidateZkProof(enokiJson);
          if (!validatedProof) {
            console.warn(
              '[zkLogin] Enoki prover returned incomplete proof payload. Keys:',
              Object.keys(enokiJson),
            );
            res.status(502).json({
              error: 'ZKLOGIN_PROVER_INCOMPLETE',
              message: extractEnokiErrorMessage(
                enokiJson,
                'Signing proof service returned an incomplete payload. Please sign out, sign in with zkLogin again, and retry.',
              ),
            });
            return;
          }
          res.json(validatedProof);
          return;
        } catch (err) {
          res.status(502).json({
            error: 'ZKLOGIN_PROVER_UNREACHABLE',
            message:
              err instanceof Error
                ? err.message
                : 'Unable to reach Mysten Enoki prover endpoint.',
          });
          return;
        }
      }

      try {
        const proverResp = await fetch(proverUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            jwt: body.jwt,
            extendedEphemeralPublicKey: body.extendedEphemeralPublicKey,
            maxEpoch: body.maxEpoch,
            jwtRandomness: body.jwtRandomness,
            salt: body.salt,
            keyClaimName: 'sub',
          }),
        });

        const data = (await proverResp.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
        if (!proverResp.ok) {
          res.status(502).json({
            error: 'ZKLOGIN_PROVER_ERROR',
            message:
              typeof data.message === 'string'
                ? data.message
                : `zkLogin prover request failed (${proverResp.status}).`,
          });
          return;
        }
        const validatedProof = normalizeAndValidateZkProof(data);
        if (!validatedProof) {
          console.warn(
            '[zkLogin] Configured prover returned incomplete proof payload. Keys:',
            Object.keys(data),
          );
          res.status(502).json({
            error: 'ZKLOGIN_PROVER_INCOMPLETE',
            message:
              typeof data.message === 'string' && data.message.trim()
                ? data.message
                : 'Signing proof service returned an incomplete payload. Verify ZKLOGIN_PROVER_URL and try signing in with zkLogin again.',
          });
          return;
        }
        res.json(validatedProof);
      } catch (err) {
        res.status(502).json({
          error: 'ZKLOGIN_PROVER_UNREACHABLE',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to reach configured zkLogin prover.',
        });
      }
    },
  );

  return router;
}
