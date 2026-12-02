import crypto from 'node:crypto';
import type { Request, Router } from 'express';
import express from 'express';
import {
  SUI_QUESTION_BANK,
  getActiveQuestionPool,
} from '../src/data/suiQuestions.ts';
import { selectRoundQuestions } from '../src/engine/questionSelector.ts';
import {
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
  getActiveGameSession,
  getChallengeDetailForViewer,
  getInvitePreview,
  getLeaderboard,
  getOrCreatePlayerInvite,
  getPlayerBySessionToken,
  getPlayerGameDetail,
  getPlayerProfile,
  insertCompletedGameSession,
  isValidInviteCodeFormat,
  listPlayerChallenges,
  listPlayerGames,
  startChallengeAttempt,
  updatePlayerCustomProfile,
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
    item.score > 1000 ||
    item.score % 100 !== 0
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
    item.correctCount * 100 !== item.score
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
        pointsEarned: outcome === 'correct' ? 100 : 0,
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
        'highestScore',
        'averageScore',
        'totalGamesPlayed',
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

      const updated = updatePlayerCustomProfile(player.id, {
        customDisplayName: nameCheck.value,
        customAvatarPreset: requestedPreset as AvatarPresetId,
      });

      res.json({ player: updated });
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
      const activePool = getActiveQuestionPool(SUI_QUESTION_BANK);
      const presentedQuestions = selectRoundQuestions(
        activePool,
        QUESTIONS_PER_ROUND,
      );

      const challenge = createChallenge({
        creatorPlayerId: player.id,
        presentedQuestions,
        questionBankVersion: QUESTION_BANK_VERSION,
      });

      res.status(201).json({ challenge });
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
