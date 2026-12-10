import crypto from 'node:crypto';
import type { OptionOrder } from './questionBank.ts';

export type RoundMode = 'solo_practice' | 'solo_ranked' | 'challenge';

export interface RoundConfigSnapshot {
  questionsCount: number;
  questionDurationMs: number;
  pointsPerCorrect: number;
}

export interface RoundTokenClaims {
  v: 1;
  jti: string;
  roundId: string;
  mode: RoundMode;
  bankVersion: string;
  questionIds: string[];
  optionOrders: OptionOrder[];
  roundConfig: RoundConfigSnapshot;
  playerAddress: string | null;
  challengeId: string | null;
  questionIdsDigestHex: string | null;
  iat: number;
  exp: number;
}

export type RoundTokenVerificationResult =
  | { ok: true; claims: RoundTokenClaims }
  | { ok: false; code: 'INVALID_ROUND_TOKEN' | 'ROUND_TOKEN_EXPIRED'; error: string };

const TOKEN_PREFIX = 'sqf_rt_v1';
const MAX_CLOCK_SKEW_MS = 30_000;

function computeHmacSignature(secret: Buffer, unsignedToken: string): Buffer {
  return crypto.createHmac('sha256', secret).update(unsignedToken, 'utf8').digest();
}

export function createRoundToken(claims: RoundTokenClaims, hmacSecret: Buffer): string {
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const unsigned = `${TOKEN_PREFIX}.${payloadB64}`;
  const sigB64 = computeHmacSignature(hmacSecret, unsigned).toString('base64url');
  return `${unsigned}.${sigB64}`;
}

function isValidOptionOrder(candidate: unknown): candidate is OptionOrder {
  if (!Array.isArray(candidate) || candidate.length !== 3) return false;
  const set = new Set(candidate);
  return set.size === 3 && set.has(0) && set.has(1) && set.has(2);
}

export function verifyRoundToken(
  token: unknown,
  hmacSecret: Buffer,
  nowMs: number = Date.now(),
): RoundTokenVerificationResult {
  if (typeof token !== 'string' || token.length < 20 || token.length > 8192) {
    return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Malformed round token.' };
  }

  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Invalid round token format.' };
  }

  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) {
    return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Incomplete round token.' };
  }

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Invalid round token signature encoding.' };
  }

  const expectedSig = computeHmacSignature(hmacSecret, `${TOKEN_PREFIX}.${payloadB64}`);
  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Round token signature verification failed.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Corrupted round token payload.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Invalid round token claims.' };
  }

  const c = parsed as Record<string, unknown>;
  if (
    c.v !== 1 ||
    typeof c.jti !== 'string' ||
    typeof c.roundId !== 'string' ||
    (c.mode !== 'solo_practice' && c.mode !== 'solo_ranked' && c.mode !== 'challenge') ||
    typeof c.bankVersion !== 'string' ||
    !Array.isArray(c.questionIds) ||
    !Array.isArray(c.optionOrders) ||
    c.questionIds.length !== 10 ||
    c.optionOrders.length !== 10 ||
    typeof c.iat !== 'number' ||
    typeof c.exp !== 'number' ||
    !c.roundConfig ||
    typeof c.roundConfig !== 'object'
  ) {
    return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Round token claims failed schema check.' };
  }

  for (let i = 0; i < 10; i += 1) {
    if (typeof c.questionIds[i] !== 'string' || !c.questionIds[i]) {
      return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Invalid question ID inside round token.' };
    }
    if (!isValidOptionOrder(c.optionOrders[i])) {
      return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Invalid option mapping inside round token.' };
    }
  }

  if (c.iat > nowMs + MAX_CLOCK_SKEW_MS) {
    return { ok: false, code: 'INVALID_ROUND_TOKEN', error: 'Round token issue timestamp is in the future.' };
  }

  if (nowMs > c.exp) {
    return { ok: false, code: 'ROUND_TOKEN_EXPIRED', error: 'Round token has expired.' };
  }

  return { ok: true, claims: c as unknown as RoundTokenClaims };
}
