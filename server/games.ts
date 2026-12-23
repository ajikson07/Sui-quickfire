import crypto from 'node:crypto';
import type { Request, Router } from 'express';
import express from 'express';
import {
  SUI_QUESTION_BANK,
  getActiveQuestionPool,
} from '../src/data/suiQuestions.ts';
import { selectRoundQuestions } from '../src/engine/questionSelector.ts';
import {
  MAX_ROUND_SCORE,
  POINTS_PER_CORRECT,
  QUESTIONS_PER_ROUND,
  calculateRoundResult,
  getPerformanceTier,
} from '../src/engine/scoring.ts';
import { validateAnswerSubmission } from '../src/engine/validator.ts';
import { QUESTION_BANK_VERSION } from '../src/storage/historyStorage.ts';
import type {
  AnswerRecord,
  AvatarPresetId,
  LeaderboardScope,
  OptionLabel,
  PlayerProfile,
  PresentedQuestion,
  StoredGameSummary,
} from '../src/types/game.ts';
import {
  type AuthenticatedRequest,
  extractSessionToken,
  requireAuth,
} from './auth.ts';
import {
  ALLOWED_AVATAR_PRESETS,
  acceptChallenge,
  attributeInviteSignup,
  completeChallengeAttempt,
  createActiveGameSession,
  createChallenge,
  declineChallenge,
  deletePlayerAvatar,
  getActiveGameSession,
  getChallengeDetailForViewer,
  getInvitePreview,
  getLeaderboard,
  getOrCreatePlayerInvite,
  getPlayerAvatarById,
  getPlayerBySessionToken,
  getPlayerGameDetail,
  getPlayerProfile,
  insertCompletedGameSession,
  isValidInviteCodeFormat,
  listPlayerChallenges,
  listPlayerGames,
  startChallengeAttempt,
  updateChallengeSchedule,
  updatePlayerCustomProfile,
  upsertPlayerAvatar,
} from './db.ts';
import { createRateLimiter } from './rateLimit.ts';

interface SubmittedAnswerPayload {
  questionId: string;
  selectedLabel: OptionLabel | null;
  elapsedMs: number;
}

const VALID_LABELS = new Set<string>(['A', 'B', 'C']);

function resolveOptionalPlayer(req: Request): PlayerProfile | null {
  const { token } = extractSessionToken(req);
  if (!token) return null;
  return getPlayerBySessionToken(token);
}

function sanitizeDisplayName(raw: unknown): {
  valid: boolean;
  value: string | null;
  error?: string;
} {
  if (raw === null || raw === undefined) {
    return { valid: true, value: null };
  }
  if (typeof raw !== 'string') {
    return {
      valid: false,
      value: null,
      error: 'Display name must be a string or null.',
    };
  }
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) {
    return { valid: true, value: null };
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return {
      valid: false,
      value: null,
      error: 'Display name contains invalid characters.',
    };
  }
  if (trimmed.length < 2 || trimmed.length > 32) {
    return {
      valid: false,
      value: null,
      error: 'Display name must be between 2 and 32 characters.',
    };
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === 'sui player' ||
    lower === 'unknown player' ||
    lower === 'player 1'
  ) {
    return {
      valid: false,
      value: null,
      error: 'Please choose a personal display name rather than a generic placeholder.',
    };
  }
  return { valid: true, value: trimmed };
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 10 || value.length > 64) {
    return false;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  // Reject timestamps more than 5 minutes in the future
  if (parsed > Date.now() + 1000 * 60 * 5) return false;
  return true;
}

const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
const MIN_AVATAR_DIMENSION = 32;
const MAX_AVATAR_DIMENSION = 2048;

export function validateUploadedAvatarBuffer(
  buffer: Buffer,
  declaredMimeType?: string,
):
  | {
      ok: true;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      width: number;
      height: number;
    }
  | { ok: false; error: string } {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) {
    return { ok: false, error: 'Uploaded file is empty or too small.' };
  }
  if (buffer.length > MAX_AVATAR_BYTES) {
    return {
      ok: false,
      error: 'Profile photo must be 2 MB or smaller.',
    };
  }

  // Reject HTML/SVG/text masquerading as images
  const headText = buffer.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<html') ||
    headText.startsWith('<!doctype')
  ) {
    return {
      ok: false,
      error: 'SVG and HTML uploads are not allowed. Use PNG, JPEG, or WebP.',
    };
  }

  let detectedMime: 'image/jpeg' | 'image/png' | 'image/webp' | null = null;
  let width = 0;
  let height = 0;

  // 1. PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a &&
    buffer.subarray(12, 16).toString('ascii') === 'IHDR'
  ) {
    detectedMime = 'image/png';
    width = buffer.readUInt32BE(16);
    height = buffer.readUInt32BE(20);
  } else if (
    // 2. JPEG: FF D8 FF
    buffer.length >= 24 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    detectedMime = 'image/jpeg';
    let offset = 2;
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < buffer.length && buffer[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= buffer.length) break;
      const marker = buffer[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > buffer.length) break;
      const segmentLength = buffer.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buffer.length) break;
      const isSofMarker =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSofMarker && segmentLength >= 7 && offset + 7 <= buffer.length) {
        height = buffer.readUInt16BE(offset + 3);
        width = buffer.readUInt16BE(offset + 5);
        break;
      }
      offset += segmentLength;
    }
  } else if (
    // 3. WebP: RIFF....WEBP
    buffer.length >= 30 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    detectedMime = 'image/webp';
    const chunkHeader = buffer.subarray(12, 16).toString('ascii');
    if (chunkHeader === 'VP8 ' && buffer.length >= 30) {
      const startCode =
        buffer[23] === 0x9d && buffer[24] === 0x01 && buffer[25] === 0x2a;
      if (startCode) {
        width = buffer.readUInt16LE(26) & 0x3fff;
        height = buffer.readUInt16LE(28) & 0x3fff;
      }
    } else if (chunkHeader === 'VP8L' && buffer.length >= 25 && buffer[20] === 0x2f) {
      const bits = buffer.readUInt32LE(21);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    } else if (chunkHeader === 'VP8X' && buffer.length >= 30) {
      width = 1 + buffer[24] + (buffer[25] << 8) + (buffer[26] << 16);
      height = 1 + buffer[27] + (buffer[28] << 8) + (buffer[29] << 16);
    }
  }

  if (!detectedMime) {
    return {
      ok: false,
      error: 'Unsupported or corrupted image file. Please upload a valid PNG, JPEG, or WebP photo.',
    };
  }

  if (declaredMimeType) {
    const rawDeclared = declaredMimeType.split(';')[0].trim().toLowerCase();
    const cleanDeclared =
      rawDeclared === 'image/jpg' || rawDeclared === 'image/pjpeg'
        ? 'image/jpeg'
        : rawDeclared;
    if (
      cleanDeclared &&
      cleanDeclared !== 'application/octet-stream' &&
      cleanDeclared !== detectedMime
    ) {
      return {
        ok: false,
        error: 'Uploaded image content does not match the declared file type.',
      };
    }
  }

  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < MIN_AVATAR_DIMENSION ||
    height < MIN_AVATAR_DIMENSION ||
    width > MAX_AVATAR_DIMENSION ||
    height > MAX_AVATAR_DIMENSION
  ) {
    return {
      ok: false,
      error: `Image dimensions must be between ${MIN_AVATAR_DIMENSION}×${MIN_AVATAR_DIMENSION} and ${MAX_AVATAR_DIMENSION}×${MAX_AVATAR_DIMENSION} pixels.`,
    };
  }

  return { ok: true, mimeType: detectedMime, width, height };
}

function sanitizeScheduledAt(raw: unknown):
  | { ok: true; value: string | null }
  | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string' || raw.length > 64) {
    return { ok: false, error: 'Scheduled match time must be an ISO timestamp.' };
  }
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) {
    return { ok: false, error: 'Invalid scheduled match date/time.' };
  }
  const now = Date.now();
  if (parsed < now - 1000 * 60 * 5) {
    return { ok: false, error: 'Scheduled match time cannot be in the past.' };
  }
  if (parsed > now + 1000 * 60 * 60 * 24 * 14) {
    return {
      ok: false,
      error: 'Scheduled match time must be within the next 14 days.',
    };
  }
  return { ok: true, value: new Date(parsed).toISOString() };
}

function validateSubmittedAnswers(
  rawAnswers: unknown,
  presentedQuestions: PresentedQuestion[],
): { ok: true; answers: SubmittedAnswerPayload[] } | { ok: false; error: string } {
  if (
    !Array.isArray(rawAnswers) ||
    rawAnswers.length !== presentedQuestions.length
  ) {
    return {
      ok: false,
      error: `Expected exactly ${presentedQuestions.length} answers.`,
    };
  }

  const answers: SubmittedAnswerPayload[] = [];
  for (let i = 0; i < rawAnswers.length; i += 1) {
    const raw = rawAnswers[i] as Record<string, unknown> | null;
    const expectedQ = presentedQuestions[i];
    if (!raw || typeof raw !== 'object' || raw.questionId !== expectedQ.id) {
      return {
        ok: false,
        error: `Answer slot ${i + 1} does not match the issued question.`,
      };
    }

    const selectedLabel =
      raw.selectedLabel === null || raw.selectedLabel === undefined
        ? null
        : typeof raw.selectedLabel === 'string' &&
            VALID_LABELS.has(raw.selectedLabel)
          ? (raw.selectedLabel as OptionLabel)
          : undefined;

    if (selectedLabel === undefined) {
      return {
        ok: false,
        error: `Invalid selectedLabel at question ${i + 1}.`,
      };
    }

    const elapsedMs =
      typeof raw.elapsedMs === 'number' && Number.isFinite(raw.elapsedMs)
        ? raw.elapsedMs
        : 5001;

    answers.push({
      questionId: expectedQ.id,
      selectedLabel,
      elapsedMs,
    });
  }

  return { ok: true, answers };
}

function sanitizeGuestRecordForMigration(
  candidate: unknown,
): StoredGameSummary | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const item = candidate as Record<string, unknown>;

  if (
    typeof item.id !== 'string' ||
    item.id.trim().length === 0 ||
    item.id.length > 128
  ) {
    return null;
  }

  if (
    typeof item.score !== 'number' ||
    !Number.isInteger(item.score) ||
    item.score < 0 ||
    item.score > MAX_ROUND_SCORE ||
    item.score % POINTS_PER_CORRECT !== 0
  ) {
    return null;
  }

  if (
    typeof item.correctCount !== 'number' ||
    typeof item.incorrectCount !== 'number' ||
    typeof item.unansweredCount !== 'number' ||
    !Number.isInteger(item.correctCount) ||
    !Number.isInteger(item.incorrectCount) ||
    !Number.isInteger(item.unansweredCount) ||
    item.correctCount < 0 ||
    item.incorrectCount < 0 ||
    item.unansweredCount < 0 ||
    item.correctCount + item.incorrectCount + item.unansweredCount !==
      QUESTIONS_PER_ROUND ||
    item.correctCount * POINTS_PER_CORRECT !== item.score
  ) {
    return null;
  }

  if (!isValidIsoTimestamp(item.completedAt)) {
    return null;
  }

  const totalTimeMs =
    typeof item.totalTimeMs === 'number' &&
    Number.isFinite(item.totalTimeMs) &&
    item.totalTimeMs >= 0 &&
    item.totalTimeMs <= 120000
      ? Math.round(item.totalTimeMs)
      : 50000;

  const averageResponseMs =
    typeof item.averageResponseMs === 'number' &&
    Number.isFinite(item.averageResponseMs) &&
    item.averageResponseMs >= 0 &&
    item.averageResponseMs <= 5000
      ? Math.round(item.averageResponseMs)
      : Math.round(totalTimeMs / QUESTIONS_PER_ROUND);

  const startedAt = isValidIsoTimestamp(item.startedAt)
    ? item.startedAt
    : new Date(
        Math.max(0, new Date(item.completedAt).getTime() - totalTimeMs),
      ).toISOString();

  const accuracyPercent = Math.round(
    (item.correctCount / QUESTIONS_PER_ROUND) * 100,
  );

  // Sanitize optional answer records against known question bank metadata
  const bankById = new Map(SUI_QUESTION_BANK.map((q) => [q.id, q]));
  const safeRecords: AnswerRecord[] = [];
  if (Array.isArray(item.records)) {
    for (const rawRec of item.records.slice(0, QUESTIONS_PER_ROUND)) {
      if (!rawRec || typeof rawRec !== 'object') continue;
      const rec = rawRec as Record<string, unknown>;
      const qId = typeof rec.questionId === 'string' ? rec.questionId : '';
      const q = bankById.get(qId);
      if (!q) continue;

      const selectedLabel =
        typeof rec.selectedLabel === 'string' &&
        VALID_LABELS.has(rec.selectedLabel)
          ? (rec.selectedLabel as OptionLabel)
          : null;
      const correctLabel =
        typeof rec.correctLabel === 'string' &&
        VALID_LABELS.has(rec.correctLabel)
          ? (rec.correctLabel as OptionLabel)
          : 'A';
      const outcome =
        rec.outcome === 'correct' ||
        rec.outcome === 'incorrect' ||
        rec.outcome === 'timeout'
          ? rec.outcome
          : selectedLabel === null
            ? 'timeout'
            : 'incorrect';
      const responseTimeMs =
        typeof rec.responseTimeMs === 'number' &&
        Number.isFinite(rec.responseTimeMs)
          ? Math.max(0, Math.min(5000, Math.round(rec.responseTimeMs)))
          : 5000;

      safeRecords.push({
        questionId: q.id,
        questionText: q.question,
        category: q.category,
        subcategory: q.subcategory,
        difficulty: q.difficulty,
        projectName: q.projectName,
        selectedLabel,
        selectedText:
          typeof rec.selectedText === 'string'
            ? rec.selectedText.slice(0, 300)
            : null,
        correctLabel,
        correctText: q.options[q.correctIndex],
        outcome,
        pointsEarned: outcome === 'correct' ? POINTS_PER_CORRECT : 0,
        responseTimeMs,
        explanation: q.explanation,
        sourceUrl: q.sourceUrl,
        verifiedDate: q.verifiedDate,
      });
    }
  }

  return {
    id: item.id.trim(),
    score: item.score,
    correctCount: item.correctCount,
    incorrectCount: item.incorrectCount,
    unansweredCount: item.unansweredCount,
    accuracyPercent,
    averageResponseMs,
    totalTimeMs,
    performanceLabel: getPerformanceTier(item.score).label,
    startedAt,
    completedAt: item.completedAt,
    questionBankVersion:
      typeof item.questionBankVersion === 'string' &&
      item.questionBankVersion.length <= 40
        ? item.questionBankVersion
        : 'phase1-local',
    records: safeRecords,
  };
}

export function createGamesRouter(): Router {
  const router = express.Router();

  const gameWriteLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 45,
    keyPrefix: 'games_write',
    message: 'Too many game actions in a short window. Please wait a few seconds and try again.',
  });

  const publicReadLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 90,
    keyPrefix: 'games_read',
    message: 'Too many leaderboard or invite requests. Please wait a few seconds.',
  });

  const avatarProxyLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    keyPrefix: 'avatar_proxy',
    message: 'Too many avatar requests. Please wait a few seconds.',
  });

  // Phase 4: Global & Weekly Leaderboards (strictly verified authenticated games)
  router.get('/api/leaderboard', publicReadLimiter, (req, res) => {
    const scopeParam =
      typeof req.query.scope === 'string' ? req.query.scope.trim() : 'all_time';
    const scope: LeaderboardScope =
      scopeParam === 'weekly' ? 'weekly' : 'all_time';
    const limitParam =
      typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    const player = resolveOptionalPlayer(req);

    const leaderboard = getLeaderboard({
      scope,
      currentPlayerId: player?.id ?? null,
      limit: Number.isFinite(limitParam) ? limitParam : 50,
    });

    res.json(leaderboard);
  });

  // Player Profile & Stats
  router.get(
    '/api/player/profile',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      res.json({ player: req.player });
    },
  );

  router.patch(
    '/api/player/profile',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const body = (req.body ?? {}) as Record<string, unknown>;

      // Reject attempts to alter immutable identity or score fields
      const forbiddenKeys = [
        'id',
        'discordUserId',
        'discord_user_id',
        'suiAddress',
        'sui_address',
        'zkLoginLinked',
        'discordLinked',
        'zklogin_sub_hash',
        'primary_auth_method',
        'highestScore',
        'averageScore',
        'totalGamesPlayed',
        'onChainConfirmedGames',
        'offChainVerifiedGames',
        'stats',
        'score',
      ];
      for (const key of forbiddenKeys) {
        if (key in body) {
          res.status(403).json({
            error: `Field "${key}" cannot be modified by clients.`,
          });
          return;
        }
      }

      const nameCheck = sanitizeDisplayName(
        'customDisplayName' in body
          ? body.customDisplayName
          : player.customDisplayName,
      );
      if (!nameCheck.valid) {
        res.status(400).json({ error: nameCheck.error });
        return;
      }

      const requestedPreset =
        'customAvatarPreset' in body
          ? body.customAvatarPreset
          : player.customAvatarPreset;
      if (
        typeof requestedPreset !== 'string' ||
        !ALLOWED_AVATAR_PRESETS.includes(requestedPreset as AvatarPresetId)
      ) {
        res.status(400).json({ error: 'Invalid avatar preset selection.' });
        return;
      }
      if (requestedPreset === 'custom' && !player.avatarUrl) {
        res.status(400).json({
          error: 'Upload a profile picture before selecting custom photo.',
        });
        return;
      }

      const updated = updatePlayerCustomProfile(player.id, {
        customDisplayName: nameCheck.value,
        customAvatarPreset: requestedPreset as AvatarPresetId,
      });

      res.json({ player: updated });
    },
  );

  // Upload or replace circular profile picture (JPEG, PNG, WebP up to 2 MB)
  router.post(
    '/api/player/avatar',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res, next) => {
      express.raw({
        type: [
          'image/jpeg',
          'image/jpg',
          'image/pjpeg',
          'image/png',
          'image/webp',
          'application/octet-stream',
        ],
        limit: '2mb',
      })(req, res, (err) => {
        if (!err) {
          next();
          return;
        }
        const typedErr = err as Error & { type?: string; status?: number };
        if (typedErr?.type === 'entity.too.large' || typedErr?.status === 413) {
          res.status(413).json({
            error: 'Profile photo must be 2 MB or smaller.',
          });
          return;
        }
        next(err);
      });
    },
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({
          error:
            'Send raw binary image data with Content-Type image/png, image/jpeg, or image/webp.',
        });
        return;
      }

      const validated = validateUploadedAvatarBuffer(
        req.body,
        typeof req.headers['content-type'] === 'string'
          ? req.headers['content-type']
          : undefined,
      );
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }

      const updated = upsertPlayerAvatar({
        playerId: player.id,
        mimeType: validated.mimeType,
        width: validated.width,
        height: validated.height,
        data: new Uint8Array(req.body),
      });

      res.status(200).json({
        player: updated,
        avatarUrl: updated?.avatarUrl ?? null,
      });
    },
  );

  router.delete(
    '/api/player/avatar',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const updated = deletePlayerAvatar(player.id);
      res.json({ player: updated });
    },
  );

  router.get(
    '/api/avatars/custom/:avatarId',
    avatarProxyLimiter,
    (req, res) => {
      const avatarId = String(req.params.avatarId || '').trim();
      const avatar = getPlayerAvatarById(avatarId);
      if (!avatar) {
        res.status(404).json({ error: 'Profile image not found.' });
        return;
      }
      res.setHeader('Content-Type', avatar.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(Buffer.from(avatar.data));
    },
  );

  // Player Persistent Game History (strictly scoped to authenticated player)
  router.get(
    '/api/player/history',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const limitParam =
        typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
      const games = listPlayerGames(
        player.id,
        Number.isFinite(limitParam) ? limitParam : 50,
      );
      res.json({ games, player });
    },
  );

  router.get(
    '/api/player/history/:gameId',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const gameId = String(req.params.gameId || '').trim();
      if (!gameId) {
        res.status(400).json({ error: 'Invalid game ID.' });
        return;
      }

      const detail = getPlayerGameDetail(gameId, player.id);
      if (!detail) {
        res.status(404).json({ error: 'Game record not found.' });
        return;
      }

      res.json({ game: detail });
    },
  );

  // Authoritative Game Session Lifecycle for Authenticated Players
  router.post(
    '/api/games/start',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const rawSeen = Array.isArray(req.body?.seenIds)
        ? req.body.seenIds
            .filter((item: unknown): item is string => typeof item === 'string')
            .slice(0, 500)
        : [];

      const activePool = getActiveQuestionPool(SUI_QUESTION_BANK);
      const presentedQuestions = selectRoundQuestions(
        activePool,
        QUESTIONS_PER_ROUND,
        { seenIds: rawSeen },
      );

      const session = createActiveGameSession({
        playerId: player.id,
        presentedQuestions,
        questionBankVersion: QUESTION_BANK_VERSION,
      });

      res.status(201).json({
        sessionId: session.id,
        startedAt: session.startedAt,
        questionBankVersion: session.questionBankVersion,
        questions: session.presentedQuestions,
      });
    },
  );

  router.post(
    '/api/games/:sessionId/complete',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const sessionId = String(req.params.sessionId || '').trim();
      const session = getActiveGameSession(sessionId, player.id);

      if (!session) {
        res.status(404).json({ error: 'Game session not found.' });
        return;
      }
      if (session.challengeId) {
        res.status(400).json({
          error:
            'Challenge sessions must be completed via the challenge completion endpoint.',
        });
        return;
      }
      if (session.completed) {
        res.status(409).json({ error: 'Game session already completed.' });
        return;
      }
      const expiresAtMs = Date.parse(session.expiresAt);
      if (Number.isFinite(expiresAtMs) && Date.now() > expiresAtMs) {
        res.status(410).json({
          error: 'GAME_SESSION_EXPIRED',
          message:
            'This game session expired after 15 minutes. Please start a fresh round.',
        });
        return;
      }

      const validation = validateSubmittedAnswers(
        req.body?.answers,
        session.presentedQuestions,
      );
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      // Authoritatively validate every answer and compute score server-side
      const validatedRecords = validation.answers.map((ans, idx) =>
        validateAnswerSubmission(
          {
            presentedQuestion: session.presentedQuestions[idx],
            selectedLabel: ans.selectedLabel,
            elapsedMs: ans.elapsedMs,
          },
          SUI_QUESTION_BANK,
        ),
      );

      const completedAt = new Date().toISOString();
      const roundResult = calculateRoundResult(
        validatedRecords,
        completedAt,
        session.id,
      );

      const inserted = insertCompletedGameSession({
        id: session.id,
        playerId: player.id,
        activeSessionId: session.id,
        clientRecordId: null,
        startedAt: session.startedAt,
        completedAt: roundResult.completedAt,
        finalScore: roundResult.score,
        totalQuestions: validatedRecords.length,
        correctAnswers: roundResult.correctCount,
        incorrectAnswers: roundResult.incorrectCount,
        unansweredQuestions: roundResult.unansweredCount,
        accuracyPercent: roundResult.accuracyPercent,
        averageResponseMs: roundResult.averageResponseMs,
        totalTimeMs: roundResult.totalTimeMs,
        performanceLabel: roundResult.performance.label,
        questionIds: session.questionIds,
        selectedAnswers: validatedRecords.map((r) => r.selectedLabel),
        correctAnswersList: validatedRecords.map((r) => r.correctLabel),
        records: validatedRecords,
        questionBankVersion: session.questionBankVersion,
        recordOrigin: 'authenticated',
        verificationStatus: 'verified_server',
      });

      if (!inserted) {
        res.status(409).json({ error: 'Game session already recorded.' });
        return;
      }

      const updatedProfile = getPlayerProfile(player.id);
      const savedGame = getPlayerGameDetail(session.id, player.id);

      res.status(201).json({
        result: roundResult,
        savedGame,
        player: updatedProfile,
      });
    },
  );

  // Phase 4: Friend Challenges
  router.post(
    '/api/challenges',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const scheduleCheck = sanitizeScheduledAt(req.body?.scheduledAt);
      if (!scheduleCheck.ok) {
        res.status(400).json({ error: scheduleCheck.error });
        return;
      }

      const activePool = getActiveQuestionPool(SUI_QUESTION_BANK);
      const presentedQuestions = selectRoundQuestions(
        activePool,
        QUESTIONS_PER_ROUND,
      );

      const challenge = createChallenge({
        creatorPlayerId: player.id,
        presentedQuestions,
        questionBankVersion: QUESTION_BANK_VERSION,
        scheduledAtIso: scheduleCheck.value,
      });

      res.status(201).json({ challenge });
    },
  );

  router.patch(
    '/api/challenges/:challengeId/schedule',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const challengeId = String(req.params.challengeId || '').trim();
      if (!challengeId || challengeId.length > 64) {
        res.status(400).json({ error: 'Invalid challenge ID.' });
        return;
      }
      const scheduleCheck = sanitizeScheduledAt(req.body?.scheduledAt);
      if (!scheduleCheck.ok) {
        res.status(400).json({ error: scheduleCheck.error });
        return;
      }

      const outcome = updateChallengeSchedule(
        challengeId,
        player.id,
        scheduleCheck.value,
      );
      if (!outcome.ok) {
        if (outcome.reason === 'not_found') {
          res.status(404).json({ error: 'Challenge not found.' });
          return;
        }
        if (outcome.reason === 'forbidden') {
          res.status(403).json({
            error: 'Only the challenge creator can update the scheduled time.',
          });
          return;
        }
        res.status(409).json({
          error:
            'Schedule can only be updated while the challenge is pending or accepted and before either player begins.',
        });
        return;
      }

      res.json({ challenge: outcome.challenge });
    },
  );

  router.get(
    '/api/challenges',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const limitParam =
        typeof req.query.limit === 'string' ? Number(req.query.limit) : 30;
      const challenges = listPlayerChallenges(
        player.id,
        Number.isFinite(limitParam) ? limitParam : 30,
      );
      res.json({ challenges });
    },
  );

  router.get('/api/challenges/:challengeId', (req, res) => {
    const challengeId = String(req.params.challengeId || '').trim();
    if (!challengeId || challengeId.length > 64) {
      res.status(400).json({ error: 'Invalid challenge ID.' });
      return;
    }

    const viewer = resolveOptionalPlayer(req);
    const result = getChallengeDetailForViewer(challengeId, viewer?.id ?? null);

    if (!result.found) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }

    if (result.forbidden) {
      res
        .status(403)
        .json({ error: 'This challenge already has two participants.' });
      return;
    }

    res.json({ challenge: result.challenge });
  });

  router.post(
    '/api/challenges/:challengeId/accept',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const challengeId = String(req.params.challengeId || '').trim();
      if (!challengeId || challengeId.length > 64) {
        res.status(400).json({ error: 'Invalid challenge ID.' });
        return;
      }

      const accepted = acceptChallenge(challengeId, player.id);
      if (!accepted.ok) {
        if (accepted.reason === 'not_found') {
          res.status(404).json({ error: 'Challenge not found.' });
          return;
        }
        if (accepted.reason === 'expired') {
          res.status(410).json({ error: 'This challenge link has expired.' });
          return;
        }
        if (accepted.reason === 'declined') {
          res.status(409).json({ error: 'This challenge was declined.' });
          return;
        }
        if (accepted.reason === 'own_challenge') {
          res.status(400).json({
            error:
              'You created this challenge. Share the link with a friend to compete.',
          });
          return;
        }
        if (accepted.reason === 'already_taken') {
          res.status(403).json({
            error: 'This challenge is reserved or already accepted by another player.',
          });
          return;
        }
        res.status(409).json({ error: 'This challenge is already completed.' });
        return;
      }

      res.json({ challenge: accepted.challenge });
    },
  );

  router.post(
    '/api/challenges/:challengeId/decline',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const challengeId = String(req.params.challengeId || '').trim();
      if (!challengeId || challengeId.length > 64) {
        res.status(400).json({ error: 'Invalid challenge ID.' });
        return;
      }

      const declined = declineChallenge(challengeId, player.id);
      if (!declined.ok) {
        if (declined.reason === 'not_found') {
          res.status(404).json({ error: 'Challenge not found.' });
          return;
        }
        if (declined.reason === 'expired') {
          res.status(410).json({ error: 'This challenge has expired.' });
          return;
        }
        if (declined.reason === 'forbidden') {
          res.status(403).json({
            error: 'Only the invited challenger can decline this challenge.',
          });
          return;
        }
        res.status(409).json({
          error: 'Only pending challenges can be declined.',
        });
        return;
      }

      res.json({ challenge: declined.challenge });
    },
  );

  router.post(
    '/api/challenges/:challengeId/start',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const challengeId = String(req.params.challengeId || '').trim();
      if (!challengeId || challengeId.length > 64) {
        res.status(400).json({ error: 'Invalid challenge ID.' });
        return;
      }

      const started = startChallengeAttempt(challengeId, player.id);
      if (!started.ok) {
        if (started.reason === 'not_found') {
          res.status(404).json({ error: 'Challenge not found.' });
          return;
        }
        if (started.reason === 'expired') {
          res.status(410).json({ error: 'This challenge has expired.' });
          return;
        }
        if (started.reason === 'declined') {
          res.status(409).json({ error: 'This challenge was declined.' });
          return;
        }
        if (started.reason === 'forbidden') {
          res.status(403).json({
            error: 'You must accept or own this challenge before playing.',
          });
          return;
        }
        if (started.reason === 'already_completed') {
          res.status(409).json({
            error: 'This challenge has already been completed.',
          });
          return;
        }
        if (started.reason === 'not_started_yet') {
          res.status(409).json({
            error: started.opensAt
              ? `This scheduled match opens at ${new Date(started.opensAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`
              : 'This scheduled match has not opened yet.',
          });
          return;
        }
        res.status(409).json({
          error:
            'You have already started or completed your attempt for this challenge.',
        });
        return;
      }

      res.status(201).json({
        sessionId: started.session.id,
        challengeId,
        startedAt: started.session.startedAt,
        questionBankVersion: started.session.questionBankVersion,
        questions: started.session.presentedQuestions,
      });
    },
  );

  router.post(
    '/api/challenges/:challengeId/complete',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const challengeId = String(req.params.challengeId || '').trim();
      const sessionId =
        typeof req.body?.sessionId === 'string'
          ? req.body.sessionId.trim()
          : '';

      if (!challengeId || !sessionId) {
        res
          .status(400)
          .json({ error: 'Challenge ID and session ID are required.' });
        return;
      }

      const session = getActiveGameSession(sessionId, player.id);
      if (!session || session.challengeId !== challengeId) {
        res
          .status(404)
          .json({ error: 'Challenge game session not found.' });
        return;
      }
      if (session.completed) {
        res.status(409).json({ error: 'Challenge attempt already submitted.' });
        return;
      }
      const expiresAtMs = Date.parse(session.expiresAt);
      if (Number.isFinite(expiresAtMs) && Date.now() > expiresAtMs) {
        res.status(410).json({
          error: 'GAME_SESSION_EXPIRED',
          message:
            'This challenge session expired after 15 minutes and cannot be submitted.',
        });
        return;
      }

      const validation = validateSubmittedAnswers(
        req.body?.answers,
        session.presentedQuestions,
      );
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const validatedRecords = validation.answers.map((ans, idx) =>
        validateAnswerSubmission(
          {
            presentedQuestion: session.presentedQuestions[idx],
            selectedLabel: ans.selectedLabel,
            elapsedMs: ans.elapsedMs,
          },
          SUI_QUESTION_BANK,
        ),
      );

      const completedAt = new Date().toISOString();
      const roundResult = calculateRoundResult(
        validatedRecords,
        completedAt,
        session.id,
      );

      const completion = completeChallengeAttempt({
        challengeId,
        sessionId: session.id,
        playerId: player.id,
        startedAt: session.startedAt,
        roundResult,
        questionIds: session.questionIds,
        validatedRecords,
        questionBankVersion: session.questionBankVersion,
      });

      if (!completion.ok) {
        if (completion.reason === 'not_found') {
          res.status(404).json({ error: 'Challenge not found.' });
          return;
        }
        if (completion.reason === 'expired') {
          res.status(410).json({ error: 'This challenge has expired.' });
          return;
        }
        if (completion.reason === 'declined') {
          res.status(409).json({ error: 'This challenge was declined.' });
          return;
        }
        if (completion.reason === 'forbidden') {
          res
            .status(403)
            .json({ error: 'You are not a participant in this challenge.' });
          return;
        }
        res.status(409).json({
          error: 'Challenge attempt has already been submitted.',
        });
        return;
      }

      const updatedProfile = getPlayerProfile(player.id);
      const savedGame = getPlayerGameDetail(session.id, player.id);

      res.status(201).json({
        result: roundResult,
        savedGame,
        player: updatedProfile,
        challenge: completion.challenge,
      });
    },
  );

  // Guest-to-Discord Historical Game Migration (idempotent & non-verified)
  router.post(
    '/api/games/migrate',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const rawGames = req.body?.games;

      if (!Array.isArray(rawGames)) {
        res.status(400).json({ error: 'Expected an array of guest games.' });
        return;
      }

      const capped = rawGames.slice(0, 50);
      let migratedCount = 0;
      let skippedDuplicateCount = 0;
      let rejectedCount = 0;

      for (const candidate of capped) {
        const sanitized = sanitizeGuestRecordForMigration(candidate);
        if (!sanitized) {
          rejectedCount += 1;
          continue;
        }

        const records = sanitized.records ?? [];
        const inserted = insertCompletedGameSession({
          id: `mig_${crypto.randomUUID()}`,
          playerId: player.id,
          clientRecordId: sanitized.id,
          startedAt: sanitized.startedAt ?? sanitized.completedAt,
          completedAt: sanitized.completedAt,
          finalScore: sanitized.score,
          totalQuestions: QUESTIONS_PER_ROUND,
          correctAnswers: sanitized.correctCount,
          incorrectAnswers: sanitized.incorrectCount,
          unansweredQuestions: sanitized.unansweredCount,
          accuracyPercent: sanitized.accuracyPercent,
          averageResponseMs: sanitized.averageResponseMs,
          totalTimeMs: sanitized.totalTimeMs,
          performanceLabel: sanitized.performanceLabel,
          questionIds: records.map((r) => r.questionId),
          selectedAnswers: records.map((r) => r.selectedLabel),
          correctAnswersList: records.map((r) => r.correctLabel),
          records,
          questionBankVersion:
            sanitized.questionBankVersion ?? 'phase1-local',
          recordOrigin: 'migrated_guest',
          verificationStatus: 'unverified_migrated',
        });

        if (inserted) {
          migratedCount += 1;
        } else {
          skippedDuplicateCount += 1;
        }
      }

      const updatedProfile = getPlayerProfile(player.id);
      const games = listPlayerGames(player.id, 50);

      res.json({
        summary: {
          migratedCount,
          skippedDuplicateCount,
          rejectedCount,
        },
        player: updatedProfile,
        games,
      });
    },
  );

  // Phase 5: Player Invites & Genuine Attribution
  router.get(
    '/api/invites/me',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const invite = getOrCreatePlayerInvite(player.id);
      res.json({ invite });
    },
  );

  router.get('/api/invites/:inviteCode', publicReadLimiter, (req, res) => {
    const inviteCode = String(req.params.inviteCode || '').trim();
    if (!isValidInviteCodeFormat(inviteCode)) {
      res.status(400).json({ error: 'Invalid invite code format.' });
      return;
    }

    const preview = getInvitePreview(inviteCode);
    if (!preview) {
      res.status(404).json({ error: 'Invite link not found.' });
      return;
    }

    res.json(preview);
  });

  router.post(
    '/api/invites/:inviteCode/attribute',
    gameWriteLimiter,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const player = req.player!;
      const inviteCode = String(req.params.inviteCode || '').trim();
      if (!isValidInviteCodeFormat(inviteCode)) {
        res.status(400).json({ error: 'Invalid invite code format.' });
        return;
      }

      const outcome = attributeInviteSignup(inviteCode, player.id);
      if (outcome.reason === 'not_found') {
        res.status(404).json({ error: 'Invite code not found.' });
        return;
      }

      res.json(outcome);
    },
  );

  // Phase 5: Same-origin validated Discord avatar proxy for untainted HTML5 <canvas> PNG rendering
  router.get(
    '/api/avatars/discord/:discordUserId/:avatarHash',
    avatarProxyLimiter,
    async (req, res) => {
    const discordUserId = String(req.params.discordUserId || '').trim();
    const avatarHash = String(req.params.avatarHash || '').trim();

    if (
      !/^\d{15,24}$/.test(discordUserId) ||
      !/^[a-zA-Z0-9_-]{4,128}$/.test(avatarHash)
    ) {
      res.status(400).json({ error: 'Invalid Discord avatar parameters.' });
      return;
    }

    const upstreamUrl = `https://cdn.discordapp.com/avatars/${discordUserId}/${avatarHash}.png?size=256`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const upstream = await fetch(upstreamUrl, {
        signal: controller.signal,
        headers: {
          Accept: 'image/png,image/webp,image/jpeg,image/*',
        },
      });

      if (!upstream.ok) {
        res.status(404).json({ error: 'Avatar not found.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || '';
      if (!contentType.toLowerCase().startsWith('image/')) {
        res.status(502).json({ error: 'Invalid upstream image response.' });
        return;
      }

      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (buffer.length === 0 || buffer.length > 512 * 1024) {
        res.status(502).json({ error: 'Invalid avatar payload size.' });
        return;
      }

      res.setHeader('Content-Type', contentType.split(';')[0].trim());
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.send(buffer);
    } catch {
      res.status(504).json({ error: 'Unable to fetch Discord avatar.' });
    } finally {
      clearTimeout(timeout);
    }
  });

  return router;
}
