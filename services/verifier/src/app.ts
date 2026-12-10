import crypto from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { QUESTION_DURATION_MS } from '../../../src/engine/countdown.ts';
import { POINTS_PER_CORRECT } from '../../../src/engine/validator.ts';
import { computeQuestionIdsDigest, sha256 } from './bcsAttestation.ts';
import { type VerifierConfig, normalizeSuiAddress } from './config.ts';
import { gradeAndAttestRound } from './grading.ts';
import {
  VERIFIER_BANK_VERSION,
  VERIFIER_QUESTIONS_PER_ROUND,
  buildVerifierChallengeRound,
  buildVerifierSoloRound,
  getPublicBankMetadata,
  getPublicQuestionCatalog,
} from './questionBank.ts';
import { EphemeralTokenReplayGuard, createStatelessRateLimiter } from './rateLimit.ts';
import { type RoundMode, createRoundToken } from './roundToken.ts';

export interface VerifierAppOptions {
  config: VerifierConfig;
  preventTokenReuseInMemory?: boolean;
  disableRateLimits?: boolean;
}

export function deriveChallengeRoundId(challengeId: string, playerAddress: string): string {
  const digest = sha256(
    Buffer.from(`sui_quickfire_chl_round_v1:${challengeId}:${playerAddress}`, 'utf8'),
  );
  // 28 ASCII bytes ("chl_" + 24 hex chars) — well within Move's 8..=64 byte round_id limit
  return `chl_${digest.subarray(0, 12).toString('hex')}`;
}

export function createVerifierApp(options: VerifierAppOptions): Express {
  const { config } = options;
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) {
    app.set('trust proxy', 1);
  }

  const replayGuard =
    options.preventTokenReuseInMemory !== false ? new EphemeralTokenReplayGuard() : undefined;

  // Baseline security & no-cache headers so responses never leak into shared caches
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const origin = req.header('origin');
    if (origin && config.allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '32kb' }));

  const noopMiddleware = (_req: Request, _res: Response, next: NextFunction) => next();

  const issueLimiter = options.disableRateLimits
    ? noopMiddleware
    : createStatelessRateLimiter({
        windowMs: 60_000,
        maxRequests: 30,
        keyPrefix: 'verifier_issue',
        keySelector: (req) => {
          const p = typeof req.body?.playerAddress === 'string' ? req.body.playerAddress.trim().toLowerCase() : '';
          return p ? `addr:${p}` : null;
        },
        message: 'Too many round issuance requests. Please wait a few seconds.',
      });

  const verifyLimiter = options.disableRateLimits
    ? noopMiddleware
    : createStatelessRateLimiter({
        windowMs: 60_000,
        maxRequests: 30,
        keyPrefix: 'verifier_verify',
        keySelector: (req) => {
          const p = typeof req.body?.playerAddress === 'string' ? req.body.playerAddress.trim().toLowerCase() : '';
          return p ? `addr:${p}` : null;
        },
        message: 'Too many answer verification requests. Please wait a few seconds.',
      });

  const readLimiter = options.disableRateLimits
    ? noopMiddleware
    : createStatelessRateLimiter({
        windowMs: 60_000,
        maxRequests: 60,
        keyPrefix: 'verifier_read',
      });

  app.get('/health', (_req, res) => {
    const meta = getPublicBankMetadata();
    res.json({
      ok: true,
      service: 'sui-quickfire-verifier',
      suiNetwork: config.suiNetwork,
      packageId: config.packageId,
      gameConfigId: config.gameConfigId,
      leaderboardId: config.leaderboardId,
      bankVersion: meta.bankVersion,
      totalQuestionsCount: meta.totalQuestionsCount,
      activeApprovedCount: meta.activeApprovedCount,
      verifierPubkeyHex: config.verifierPublicKeyHex,
      ephemeralKeys: config.ephemeralKeys,
      roundTokenTtlMs: config.roundTokenTtlMs,
    });
  });

  app.get('/v1/questions/public', readLimiter, (req, res) => {
    const includeRetired = req.query.includeRetired === 'true';
    const meta = getPublicBankMetadata();
    const questions = getPublicQuestionCatalog({ includeRetired });
    res.json({
      bankVersion: meta.bankVersion,
      totalQuestionsCount: meta.totalQuestionsCount,
      activeApprovedCount: meta.activeApprovedCount,
      returnedCount: questions.length,
      categories: meta.categories,
      questions,
    });
  });

  app.post('/v1/rounds/issue', issueLimiter, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawMode = body.mode === undefined ? 'solo_practice' : body.mode;

    if (
      rawMode !== 'solo_practice' &&
      rawMode !== 'solo_ranked' &&
      rawMode !== 'challenge'
    ) {
      res.status(400).json({
        error: 'INVALID_MODE',
        message: 'mode must be "solo_practice", "solo_ranked", or "challenge".',
      });
      return;
    }
    const mode: RoundMode = rawMode;

    let playerAddress: string | null = null;
    if (body.playerAddress !== undefined && body.playerAddress !== null) {
      if (typeof body.playerAddress !== 'string') {
        res.status(400).json({
          error: 'INVALID_PLAYER_ADDRESS',
          message: 'playerAddress must be a hex Sui address string.',
        });
        return;
      }
      try {
        playerAddress = normalizeSuiAddress(body.playerAddress);
      } catch {
        res.status(400).json({
          error: 'INVALID_PLAYER_ADDRESS',
          message: 'Invalid Sui playerAddress format.',
        });
        return;
      }
    }

    if ((mode === 'solo_ranked' || mode === 'challenge') && !playerAddress) {
      res.status(400).json({
        error: 'PLAYER_ADDRESS_REQUIRED',
        message: `Mode "${mode}" requires a valid Sui playerAddress.`,
      });
      return;
    }

    let challengeId: string | null = null;
    if (body.challengeId !== undefined && body.challengeId !== null) {
      if (typeof body.challengeId !== 'string') {
        res.status(400).json({
          error: 'INVALID_CHALLENGE_ID',
          message: 'challengeId must be a hex Sui object ID string.',
        });
        return;
      }
      try {
        challengeId = normalizeSuiAddress(body.challengeId);
      } catch {
        res.status(400).json({
          error: 'INVALID_CHALLENGE_ID',
          message: 'Invalid Sui challengeId format.',
        });
        return;
      }
    }

    if (mode === 'challenge' && !challengeId) {
      res.status(400).json({
        error: 'CHALLENGE_ID_REQUIRED',
        message: 'Challenge mode requires challengeId.',
      });
      return;
    }
    if (mode !== 'challenge' && challengeId !== null) {
      res.status(400).json({
        error: 'UNEXPECTED_CHALLENGE_ID',
        message: 'challengeId is only valid in challenge mode.',
      });
      return;
    }

    const seenIds = Array.isArray(body.seenIds)
      ? body.seenIds.filter((x): x is string => typeof x === 'string').slice(0, 500)
      : [];

    let publicQuestions;
    let questionIds: string[];
    let optionOrders;
    let questionIdsDigestHex: string | null = null;

    if (mode === 'challenge') {
      if (!Array.isArray(body.questionIds)) {
        res.status(400).json({
          error: 'QUESTION_IDS_REQUIRED',
          message: 'Challenge issuance requires the 10 committed questionIds.',
        });
        return;
      }
      const built = buildVerifierChallengeRound(body.questionIds as string[]);
      if (!built.ok) {
        res.status(400).json({ error: 'INVALID_QUESTION_IDS', message: built.error });
        return;
      }
      publicQuestions = built.publicQuestions;
      questionIds = built.questionIds;
      optionOrders = built.optionOrders;
      questionIdsDigestHex = `0x${computeQuestionIdsDigest(questionIds).toString('hex')}`;
    } else {
      const built = buildVerifierSoloRound(seenIds);
      publicQuestions = built.publicQuestions;
      questionIds = built.questionIds;
      optionOrders = built.optionOrders;
    }

    const iat = Date.now();
    const exp = iat + config.roundTokenTtlMs;
    const roundId =
      mode === 'challenge'
        ? deriveChallengeRoundId(challengeId!, playerAddress!)
        : `rnd_${crypto.randomBytes(12).toString('hex')}`;

    const roundConfig = {
      questionsCount: VERIFIER_QUESTIONS_PER_ROUND,
      questionDurationMs: QUESTION_DURATION_MS,
      pointsPerCorrect: POINTS_PER_CORRECT,
    };

    const roundToken = createRoundToken(
      {
        v: 1,
        jti: crypto.randomUUID(),
        roundId,
        mode,
        bankVersion: VERIFIER_BANK_VERSION,
        questionIds,
        optionOrders,
        roundConfig,
        playerAddress,
        challengeId,
        questionIdsDigestHex,
        iat,
        exp,
      },
      config.roundTokenHmacSecret,
    );

    res.status(201).json({
      roundToken,
      roundId,
      mode,
      bankVersion: VERIFIER_BANK_VERSION,
      issuedAtMs: iat,
      expiresAtMs: exp,
      roundConfig,
      playerAddress,
      challengeId,
      questionIdsDigestHex,
      questions: publicQuestions,
    });
  });

  app.post('/v1/rounds/verify', verifyLimiter, (req, res) => {
    const rawBody = req.body;
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      res.status(400).json({ error: 'INVALID_BODY', message: 'JSON object body required.' });
      return;
    }

    const outcome = gradeAndAttestRound({
      rawBody: rawBody as Record<string, unknown>,
      config,
      replayGuard,
    });

    if (!outcome.ok) {
      res.status(outcome.status).json({
        error: outcome.code,
        message: outcome.error,
      });
      return;
    }

    res.status(200).json({
      roundId: outcome.roundId,
      mode: outcome.mode,
      bankVersion: outcome.bankVersion,
      result: outcome.result,
      answersDigestHex: outcome.answersDigestHex,
      attestation: outcome.attestation,
    });
  });

  // Safe error handler that never leaks secrets, answer keys, or stack traces
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const isSyntaxError =
      err instanceof SyntaxError && 'status' in (err as { status?: number });
    if (isSyntaxError) {
      res.status(400).json({ error: 'INVALID_JSON', message: 'Malformed JSON request body.' });
      return;
    }
    res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Verification service error.' });
  });

  return app;
}
