import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import type { DiscordAuthConfigStatus, PlayerProfile } from '../src/types/game.ts';
import {
  AccountLinkConflictError,
  consumeOAuthExchangeCode,
  consumeOAuthState,
  createAuthSession,
  createOAuthExchangeCode,
  createOAuthState,
  deleteAuthSession,
  getPlayerBySessionToken,
  reconcileDiscordExchangeWithZkLogin,
  unlinkDiscordFromPlayer,
  upsertDiscordPlayer,
  upsertZkLoginPlayer,
} from './db.ts';
import { createRateLimiter } from './rateLimit.ts';
import { resolveOptionalZkLogin } from './zklogin.ts';

export const SESSION_COOKIE_NAME = 'sq_session';
const DISCORD_AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';
const DISCORD_TOKEN_URL = 'https://discord.com/api/oauth2/token';
const DISCORD_ME_URL = 'https://discord.com/api/users/@me';
const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 14; // 14 days

export interface AuthenticatedRequest extends Request {
  player?: PlayerProfile;
  sessionToken?: string;
}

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

export function getDiscordConfigStatus(): DiscordAuthConfigStatus {
  const missingEnvVars: string[] = [];
  if (!sanitizeEnvValue(process.env.DISCORD_CLIENT_ID)) {
    missingEnvVars.push('DISCORD_CLIENT_ID');
  }
  if (!sanitizeEnvValue(process.env.DISCORD_CLIENT_SECRET)) {
    missingEnvVars.push('DISCORD_CLIENT_SECRET');
  }

  return {
    configured: missingEnvVars.length === 0,
    callbackPath: '/auth/callback',
    requiredScope: 'identify',
    missingEnvVars,
  };
}

function getConfiguredAppOrigins(): Set<string> {
  const allowed = new Set<string>();
  const rawAppUrls = [process.env.APP_URL, process.env.SHARED_APP_URL];

  for (const raw of rawAppUrls) {
    const trimmed = sanitizeEnvValue(raw);
    if (!trimmed || trimmed.includes('MY_APP_URL')) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      allowed.add(parsed.origin);

      // Automatically allow the paired AI Studio runtime origin (ais-dev-* <-> ais-pre-*)
      // without hardcoding either preview URL.
      const match = /^ais-(dev|pre)-(.+\.run\.app)$/i.exec(parsed.hostname);
      if (match && parsed.protocol === 'https:') {
        const siblingPrefix = match[1].toLowerCase() === 'dev' ? 'pre' : 'dev';
        allowed.add(`https://ais-${siblingPrefix}-${match[2].toLowerCase()}`);
      }
    } catch {
      // Ignore invalid APP_URL
    }
  }

  return allowed;
}

function getExplicitRedirectUris(): string[] {
  const raw = sanitizeEnvValue(process.env.DISCORD_REDIRECT_URI);
  if (!raw) return [];
  const uris: string[] = [];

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
        uris.push(parsed.toString());
      }
    } catch {
      // Ignore malformed URI entries
    }
  }

  return uris;
}

function getExplicitGoogleRedirectOrigins(): string[] {
  const raw = sanitizeEnvValue(process.env.GOOGLE_REDIRECT_URI);
  if (!raw) return [];
  const origins: string[] = [];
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
        origins.push(parsed.origin);
      }
    } catch {
      // Ignore malformed URI entries
    }
  }
  return origins;
}

function normalizeAllowedOrigin(
  originCandidate: string | undefined,
): string | null {
  if (!originCandidate) return null;
  try {
    const parsed = new URL(originCandidate.trim());
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null;

    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.origin;
    }

    if (parsed.protocol !== 'https:') {
      return null;
    }

    const configuredOrigins = getConfiguredAppOrigins();
    const explicitOrigins = new Set([
      ...getExplicitRedirectUris().map((uri) => new URL(uri).origin),
      ...getExplicitGoogleRedirectOrigins(),
    ]);

    if (
      configuredOrigins.has(parsed.origin) ||
      explicitOrigins.has(parsed.origin) ||
      parsed.hostname === 'suiquickfire.xyz' ||
      parsed.hostname === 'www.suiquickfire.xyz' ||
      parsed.hostname === 'ai.studio' ||
      parsed.hostname.endsWith('.ai.studio') ||
      parsed.hostname.endsWith('.run.app')
    ) {
      return parsed.origin;
    }

    return null;
  } catch {
    return null;
  }
}

export function isAllowedOrigin(originCandidate: string): boolean {
  return normalizeAllowedOrigin(originCandidate) !== null;
}

function extractOriginFromReferer(
  referer: string | undefined,
): string | undefined {
  if (!referer) return undefined;
  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}

export function resolveRedirectUri(
  requestedOrigin?: string,
  req?: Pick<Request, 'header'>,
): string | null {
  let activeOrigin: string | null = null;

  if (requestedOrigin) {
    activeOrigin = normalizeAllowedOrigin(requestedOrigin);
    if (!activeOrigin) {
      return null;
    }
  } else {
    const candidates: Array<string | undefined> = [
      req?.header('origin'),
      extractOriginFromReferer(req?.header('referer')),
    ];

    const appUrl = sanitizeEnvValue(process.env.APP_URL);
    if (appUrl && !appUrl.includes('MY_APP_URL')) {
      try {
        candidates.push(new URL(appUrl).origin);
      } catch {
        // Ignore invalid APP_URL
      }
    }

    for (const candidate of candidates) {
      const normalized = normalizeAllowedOrigin(candidate);
      if (normalized) {
        activeOrigin = normalized;
        break;
      }
    }
  }

  const explicitUris = getExplicitRedirectUris();
  if (activeOrigin) {
    const matchingExplicit = explicitUris.find(
      (uri) => new URL(uri).origin === activeOrigin,
    );
    if (matchingExplicit) {
      return matchingExplicit;
    }
    return `${activeOrigin}/auth/callback`;
  }

  if (explicitUris.length > 0) {
    return explicitUris[0];
  }

  return null;
}

export function parseCookieHeader(
  cookieHeader: string | undefined,
): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function extractSessionToken(req: Request): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const authHeader = req.header('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return { token: bearer, source: 'bearer' };
    }
  }

  const cookies = parseCookieHeader(req.header('cookie'));
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }

  return { token: null, source: null };
}

function isRequestHttps(req: Request): boolean {
  const xfProto = req.header('x-forwarded-proto');
  if (xfProto) {
    return xfProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return req.secure || req.protocol === 'https';
}

export function appendSessionCookie(
  req: Request,
  res: Response,
  token: string,
): void {
  const secure = isRequestHttps(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}`,
  ];

  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isRequestHttps(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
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

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const { token, source } = extractSessionToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  if (
    source === 'cookie' &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
    !hasValidMutationOrigin(req)
  ) {
    res.status(403).json({ error: 'Invalid request origin.' });
    return;
  }

  const player = getPlayerBySessionToken(token);
  if (!player) {
    res.status(401).json({ error: 'Session expired or invalid.' });
    return;
  }

  req.player = player;
  req.sessionToken = token;
  next();
}

function safeJsonForHtml(payload: unknown): string {
  return JSON.stringify(payload).replace(/</g, '\\u003c');
}

function renderCallbackHtml(
  payload:
    | { type: 'DISCORD_OAUTH_SUCCESS'; authCode: string }
    | { type: 'DISCORD_OAUTH_ERROR'; errorCode: string; message: string },
): string {
  const serialized = safeJsonForHtml(payload);
  const statusHeading =
    payload.type === 'DISCORD_OAUTH_SUCCESS'
      ? 'Discord connected'
      : 'Discord sign-in incomplete';
  const statusBody =
    payload.type === 'DISCORD_OAUTH_SUCCESS'
      ? 'Returning to SUI QUICKFIRE...'
      : payload.message;

  const escapedHeading = statusHeading
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const escapedBody = statusBody
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SUI QUICKFIRE · Discord Authentication</title>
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
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${escapedHeading}</h1>
      <p>${escapedBody}</p>
    </div>
    <script>
      (function () {
        var data = ${serialized};
        if (window.opener && typeof window.opener.postMessage === 'function') {
          window.opener.postMessage(data, window.location.origin);
          window.close();
          return;
        }
        if (data.type === 'DISCORD_OAUTH_SUCCESS') {
          window.location.replace('/?discord_code=' + encodeURIComponent(data.authCode));
        } else {
          window.location.replace('/?discord_error=' + encodeURIComponent(data.message || 'Authentication failed.'));
        }
      })();
    </script>
  </body>
</html>`;
}

interface DiscordTokenResponse {
  access_token?: string;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface DiscordUserApiResponse {
  id?: string;
  username?: string;
  global_name?: string | null;
  avatar?: string | null;
}

export function createAuthRouter(): Router {
  const router = express.Router();
  const authRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'auth_oauth',
    message: 'Too many authentication attempts. Please wait a moment and try again.',
  });

  router.get('/api/auth/discord/status', (_req, res) => {
    res.json(getDiscordConfigStatus());
  });

  router.get('/api/auth/discord/url', authRateLimiter, (req, res) => {
    const zkSession = resolveOptionalZkLogin(req);
    if (!zkSession) {
      res.status(401).json({
        error: 'ZKLOGIN_REQUIRED',
        message: 'Sign in with zkLogin first before connecting Discord.',
      });
      return;
    }

    const config = getDiscordConfigStatus();
    if (!config.configured) {
      res.status(503).json({
        error: 'DISCORD_NOT_CONFIGURED',
        message:
          'Discord OAuth2 credentials are not configured on the server yet. Add DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET.',
        missingEnvVars: config.missingEnvVars,
      });
      return;
    }

    const requestedOrigin =
      typeof req.query.redirectOrigin === 'string'
        ? req.query.redirectOrigin.trim()
        : undefined;
    const redirectUri = resolveRedirectUri(requestedOrigin, req);

    if (!redirectUri) {
      res.status(400).json({
        error: 'INVALID_REDIRECT_ORIGIN',
        message:
          'Unable to resolve an allowlisted OAuth callback URL. Configure APP_URL or DISCORD_REDIRECT_URI.',
      });
      return;
    }

    const state = createOAuthState(redirectUri, {
      suiAddress: zkSession.suiAddress,
      subHash: zkSession.subHash,
    });
    const params = new URLSearchParams({
      client_id: sanitizeEnvValue(process.env.DISCORD_CLIENT_ID),
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'identify',
      state,
      prompt: 'consent',
    });

    res.json({
      url: `${DISCORD_AUTHORIZE_URL}?${params.toString()}`,
      redirectUri,
      scope: 'identify',
    });
  });

  const handleDiscordCallback = async (req: Request, res: Response) => {
    const errorParam =
      typeof req.query.error === 'string' ? req.query.error : null;
    if (errorParam) {
      const desc =
        errorParam === 'access_denied'
          ? 'Discord authorization was cancelled.'
          : 'Discord returned an authorization error.';
      res.status(200).send(
        renderCallbackHtml({
          type: 'DISCORD_OAUTH_ERROR',
          errorCode: errorParam,
          message: desc,
        }),
      );
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state =
      typeof req.query.state === 'string' ? req.query.state.trim() : '';

    if (!code || !state) {
      res.status(400).send(
        renderCallbackHtml({
          type: 'DISCORD_OAUTH_ERROR',
          errorCode: 'MISSING_PARAMS',
          message: 'Missing Discord authorization code or state parameter.',
        }),
      );
      return;
    }

    const consumedState = consumeOAuthState(state);
    if (!consumedState) {
      res.status(400).send(
        renderCallbackHtml({
          type: 'DISCORD_OAUTH_ERROR',
          errorCode: 'INVALID_STATE',
          message:
            'Your Discord login session expired or failed state verification. Please try again.',
        }),
      );
      return;
    }

    const clientId = sanitizeEnvValue(process.env.DISCORD_CLIENT_ID);
    const clientSecret = sanitizeEnvValue(process.env.DISCORD_CLIENT_SECRET);
    if (!clientId || !clientSecret) {
      res.status(503).send(
        renderCallbackHtml({
          type: 'DISCORD_OAUTH_ERROR',
          errorCode: 'DISCORD_NOT_CONFIGURED',
          message: 'Discord OAuth2 credentials are missing on the server.',
        }),
      );
      return;
    }

    try {
      const tokenBody = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: consumedState.redirectUri,
      });

      const tokenResp = await fetch(DISCORD_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: tokenBody.toString(),
      });

      const tokenData = (await tokenResp.json()) as DiscordTokenResponse;
      if (!tokenResp.ok || !tokenData.access_token) {
        res.status(401).send(
          renderCallbackHtml({
            type: 'DISCORD_OAUTH_ERROR',
            errorCode: 'TOKEN_EXCHANGE_FAILED',
            message:
              'Failed to exchange Discord authorization code. Verify DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, and your Discord redirect URI.',
          }),
        );
        return;
      }

      const meResp = await fetch(DISCORD_ME_URL, {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/json',
        },
      });

      if (!meResp.ok) {
        res.status(401).send(
          renderCallbackHtml({
            type: 'DISCORD_OAUTH_ERROR',
            errorCode: 'DISCORD_PROFILE_FAILED',
            message: 'Unable to retrieve your Discord identity.',
          }),
        );
        return;
      }

      const discordUser = (await meResp.json()) as DiscordUserApiResponse;
      if (!discordUser.id || !discordUser.username) {
        res.status(401).send(
          renderCallbackHtml({
            type: 'DISCORD_OAUTH_ERROR',
            errorCode: 'DISCORD_IDENTITY_INCOMPLETE',
            message: 'Discord returned an incomplete user identity.',
          }),
        );
        return;
      }

      if (!consumedState.zkSuiAddress || !consumedState.zkSubHash) {
        res.status(401).send(
          renderCallbackHtml({
            type: 'DISCORD_OAUTH_ERROR',
            errorCode: 'ZKLOGIN_REQUIRED',
            message: 'Sign in with zkLogin first before connecting Discord.',
          }),
        );
        return;
      }

      const zkPlayer = upsertZkLoginPlayer({
        suiAddress: consumedState.zkSuiAddress,
        subHash: consumedState.zkSubHash,
      });

      const player = upsertDiscordPlayer(
        {
          discordUserId: discordUser.id,
          username: discordUser.username,
          globalName: discordUser.global_name ?? null,
          avatarHash: discordUser.avatar ?? null,
        },
        { currentPlayerId: zkPlayer.id },
      );

      const session = createAuthSession(player.id);
      const authCode = createOAuthExchangeCode(session.token);
      appendSessionCookie(req, res, session.token);

      res.status(200).send(
        renderCallbackHtml({
          type: 'DISCORD_OAUTH_SUCCESS',
          authCode,
        }),
      );
    } catch (err) {
      if (err instanceof AccountLinkConflictError) {
        res.status(409).send(
          renderCallbackHtml({
            type: 'DISCORD_OAUTH_ERROR',
            errorCode: err.code,
            message: err.message,
          }),
        );
        return;
      }
      res.status(500).send(
        renderCallbackHtml({
          type: 'DISCORD_OAUTH_ERROR',
          errorCode: 'OAUTH_CALLBACK_ERROR',
          message: 'Unexpected error while completing Discord authentication.',
        }),
      );
    }
  };

  router.get(
    ['/auth/callback', '/auth/callback/'],
    authRateLimiter,
    handleDiscordCallback,
  );

  router.post('/api/auth/session/exchange', authRateLimiter, (req, res) => {
    if (!hasValidMutationOrigin(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }

    const authCode =
      typeof req.body?.authCode === 'string' ? req.body.authCode.trim() : '';
    if (!authCode) {
      res.status(400).json({ error: 'Missing exchange code.' });
      return;
    }

    const sessionToken = consumeOAuthExchangeCode(authCode);
    if (!sessionToken) {
      res.status(401).json({ error: 'Invalid or expired exchange code.' });
      return;
    }

    let player = getPlayerBySessionToken(sessionToken);
    if (!player) {
      res.status(401).json({ error: 'Session no longer valid.' });
      return;
    }

    const zkSession = resolveOptionalZkLogin(req);
    if (!zkSession && !player.zkLoginLinked) {
      deleteAuthSession(sessionToken);
      res.status(401).json({
        error: 'ZKLOGIN_REQUIRED',
        message: 'Sign in with zkLogin first before connecting Discord.',
      });
      return;
    }

    if (zkSession) {
      try {
        player = reconcileDiscordExchangeWithZkLogin({
          exchangedSessionToken: sessionToken,
          exchangedPlayerId: player.id,
          suiAddress: zkSession.suiAddress,
          subHash: zkSession.subHash,
        });
      } catch (err) {
        if (err instanceof AccountLinkConflictError) {
          deleteAuthSession(sessionToken);
          res.status(409).json({
            error: err.code,
            message: err.message,
          });
          return;
        }
        throw err;
      }
    }

    // Re-issue HttpOnly cookie inside iframe partition AND return Bearer token for in-memory usage
    appendSessionCookie(req, res, sessionToken);
    res.json({
      authenticated: true,
      sessionToken,
      player,
    });
  });

  router.get('/api/auth/me', (req, res) => {
    const { token } = extractSessionToken(req);
    if (!token) {
      res.json({ authenticated: false, player: null });
      return;
    }

    const player = getPlayerBySessionToken(token);
    if (!player) {
      clearSessionCookie(req, res);
      res.json({ authenticated: false, player: null });
      return;
    }

    res.json({
      authenticated: true,
      sessionToken: token,
      player,
    });
  });

  router.post(
    '/api/auth/discord/unlink',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      try {
        const updated = unlinkDiscordFromPlayer(player.id);
        res.json({ player: updated });
      } catch (err) {
        if (err instanceof AccountLinkConflictError) {
          res.status(400).json({
            error: 'DISCORD_UNLINK_REQUIRES_ZKLOGIN',
            message: err.message,
          });
          return;
        }
        throw err;
      }
    },
  );

  router.post('/api/auth/logout', (req, res) => {
    const { token, source } = extractSessionToken(req);
    if (source === 'cookie' && !hasValidMutationOrigin(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    if (token) {
      deleteAuthSession(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  return router;
}
