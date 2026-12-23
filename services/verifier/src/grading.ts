import { QUESTION_DURATION_MS } from '../../../src/engine/countdown.ts';
import { getPerformanceTier } from '../../../src/engine/scoring.ts';
import { POINTS_PER_CORRECT } from '../../../src/engine/validator.ts';
import type { AnswerRecord, OptionLabel, RoundResult } from '../../../src/types/game.ts';
import {
  encodeChallengeAttestation,
  encodeRoundAttestation,
  sha256,
  signAttestationBytes,
} from './bcsAttestation.ts';
import { normalizeSuiAddress, type VerifierConfig } from './config.ts';
import {
  VERIFIER_BANK_VERSION,
  VERIFIER_QUESTIONS_PER_ROUND,
  getPrivateQuestionById,
} from './questionBank.ts';
import { type RoundMode, type RoundTokenClaims, verifyRoundToken } from './roundToken.ts';
import type { EphemeralTokenReplayGuard } from './rateLimit.ts';

const VALID_OPTION_LABELS = new Set<string>(['A', 'B', 'C']);
const OPTION_LABEL_INDEX: Record<OptionLabel, 0 | 1 | 2> = { A: 0, B: 1, C: 2 };
const INDEX_TO_LABEL: readonly OptionLabel[] = ['A', 'B', 'C'];

export interface SubmittedRoundAnswer {
  questionId: string;
  selectedLabel: OptionLabel | null;
  elapsedMs: number;
}

export interface VerifyRoundRequest {
  roundToken: string;
  playerAddress?: string | null;
  challengeId?: string | null;
  answers: unknown;
}

export type AttestationOutput =
  | {
      kind: 'RoundAttestation';
      configId: string;
      verifierPubkeyHex: string;
      bcsHex: string;
      signatureHex: string;
      payload: {
        roundIdHex: string;
        player: string;
        score: number;
        correctCount: number;
        accuracyPct: number;
        totalTimeMs: number;
        bankVersionHex: string;
        answersDigestHex: string;
        issuedAtMs: number;
      };
    }
  | {
      kind: 'ChallengeScoreAttestation';
      configId: string;
      challengeId: string;
      verifierPubkeyHex: string;
      bcsHex: string;
      signatureHex: string;
      payload: {
        challengeId: string;
        roundIdHex: string;
        player: string;
        questionIdsDigestHex: string;
        score: number;
        correctCount: number;
        accuracyPct: number;
        totalTimeMs: number;
        answersDigestHex: string;
        issuedAtMs: number;
      };
    };

export type GradeRoundOutcome =
  | {
      ok: true;
      roundId: string;
      mode: RoundMode;
      bankVersion: string;
      result: RoundResult;
      answersDigestHex: string;
      attestation: AttestationOutput | null;
    }
  | {
      ok: false;
      status: number;
      code: string;
      error: string;
    };

const FORBIDDEN_CLIENT_SCORE_FIELDS = new Set([
  'score',
  'finalScore',
  'correctCount',
  'correctAnswers',
  'correctIndex',
  'correctLabel',
  'pointsEarned',
  'accuracyPercent',
  'attestation',
  'signature',
]);

export function containsForbiddenClientScoreFields(
  rawBody: Record<string, unknown>,
): string | null {
  for (const key of Object.keys(rawBody)) {
    if (FORBIDDEN_CLIENT_SCORE_FIELDS.has(key)) {
      return key;
    }
  }
  return null;
}

function validateSubmittedAnswers(
  rawAnswers: unknown,
  claims: RoundTokenClaims,
): { ok: true; answers: SubmittedRoundAnswer[] } | { ok: false; error: string } {
  if (!Array.isArray(rawAnswers) || rawAnswers.length !== VERIFIER_QUESTIONS_PER_ROUND) {
    return {
      ok: false,
      error: `Expected exactly ${VERIFIER_QUESTIONS_PER_ROUND} answer entries.`,
    };
  }

  const parsed: SubmittedRoundAnswer[] = [];
  for (let i = 0; i < claims.questionIds.length; i += 1) {
    const item = rawAnswers[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `Answer slot ${i + 1} must be an object.` };
    }

    const rec = item as Record<string, unknown>;
    const forbidden = containsForbiddenClientScoreFields(rec);
    if (forbidden) {
      return {
        ok: false,
        error: `Answer slot ${i + 1} must not supply client-calculated field "${forbidden}".`,
      };
    }

    if (typeof rec.questionId !== 'string' || rec.questionId !== claims.questionIds[i]) {
      return {
        ok: false,
        error: `Answer slot ${i + 1} questionId does not match issued round.`,
      };
    }

    let selectedLabel: OptionLabel | null;
    if (rec.selectedLabel === null || rec.selectedLabel === undefined) {
      selectedLabel = null;
    } else if (
      typeof rec.selectedLabel === 'string' &&
      VALID_OPTION_LABELS.has(rec.selectedLabel)
    ) {
      selectedLabel = rec.selectedLabel as OptionLabel;
    } else {
      return {
        ok: false,
        error: `Invalid selectedLabel at slot ${i + 1}. Must be "A", "B", "C", or null.`,
      };
    }

    if (typeof rec.elapsedMs !== 'number' || !Number.isFinite(rec.elapsedMs) || rec.elapsedMs < 0) {
      return {
        ok: false,
        error: `Invalid elapsedMs at slot ${i + 1}. Must be a non-negative number.`,
      };
    }

    parsed.push({
      questionId: rec.questionId,
      selectedLabel,
      elapsedMs: rec.elapsedMs,
    });
  }

  return { ok: true, answers: parsed };
}

export function gradeAndAttestRound(params: {
  rawBody: Record<string, unknown>;
  config: VerifierConfig;
  replayGuard?: EphemeralTokenReplayGuard;
  nowMs?: number;
}): GradeRoundOutcome {
  const { rawBody, config, replayGuard } = params;
  const nowMs = params.nowMs ?? Date.now();

  const forbiddenTopLevel = containsForbiddenClientScoreFields(rawBody);
  if (forbiddenTopLevel) {
    return {
      ok: false,
      status: 400,
      code: 'CLIENT_SCORE_REJECTED',
      error: `Client-calculated field "${forbiddenTopLevel}" is not accepted. Scores are computed server-side.`,
    };
  }

  const tokenCheck = verifyRoundToken(rawBody.roundToken, config.roundTokenHmacSecret, nowMs);
  if (!tokenCheck.ok) {
    return {
      ok: false,
      status: tokenCheck.code === 'ROUND_TOKEN_EXPIRED' ? 410 : 401,
      code: tokenCheck.code,
      error: tokenCheck.error,
    };
  }

  const claims = tokenCheck.claims;

  if (claims.bankVersion !== VERIFIER_BANK_VERSION) {
    return {
      ok: false,
      status: 409,
      code: 'BANK_VERSION_MISMATCH',
      error: `Round token bank version "${claims.bankVersion}" does not match active server bank "${VERIFIER_BANK_VERSION}".`,
    };
  }

  // Validate optional/required playerAddress binding
  let submittedPlayerAddress: string | null = null;
  if (rawBody.playerAddress !== undefined && rawBody.playerAddress !== null) {
    if (typeof rawBody.playerAddress !== 'string') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_PLAYER_ADDRESS',
        error: 'playerAddress must be a hex Sui address string.',
      };
    }
    try {
      submittedPlayerAddress = normalizeSuiAddress(rawBody.playerAddress);
    } catch {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_PLAYER_ADDRESS',
        error: 'Invalid Sui playerAddress format.',
      };
    }
  }

  if (claims.mode === 'solo_ranked' || claims.mode === 'challenge') {
    if (!claims.playerAddress || !submittedPlayerAddress) {
      return {
        ok: false,
        status: 400,
        code: 'PLAYER_ADDRESS_REQUIRED',
        error: `Mode "${claims.mode}" requires a valid playerAddress matching the issued round.`,
      };
    }
    if (claims.playerAddress !== submittedPlayerAddress) {
      return {
        ok: false,
        status: 403,
        code: 'PLAYER_IDENTITY_MISMATCH',
        error: 'Submitted playerAddress does not match the issued round token.',
      };
    }
  } else if (
    claims.playerAddress !== null &&
    submittedPlayerAddress !== null &&
    claims.playerAddress !== submittedPlayerAddress
  ) {
    return {
      ok: false,
      status: 403,
      code: 'PLAYER_IDENTITY_MISMATCH',
      error: 'Submitted playerAddress does not match the issued round token.',
    };
  }

  // Validate challenge binding
  let submittedChallengeId: string | null = null;
  if (rawBody.challengeId !== undefined && rawBody.challengeId !== null) {
    if (typeof rawBody.challengeId !== 'string') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_CHALLENGE_ID',
        error: 'challengeId must be a hex Sui object ID string.',
      };
    }
    try {
      submittedChallengeId = normalizeSuiAddress(rawBody.challengeId);
    } catch {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_CHALLENGE_ID',
        error: 'Invalid Sui challengeId format.',
      };
    }
  }

  if (claims.mode === 'challenge') {
    if (!claims.challengeId || !claims.questionIdsDigestHex || !submittedChallengeId) {
      return {
        ok: false,
        status: 400,
        code: 'CHALLENGE_ID_REQUIRED',
        error: 'Challenge submission requires challengeId matching the issued round.',
      };
    }
    if (claims.challengeId !== submittedChallengeId) {
      return {
        ok: false,
        status: 403,
        code: 'CHALLENGE_IDENTITY_MISMATCH',
        error: 'Submitted challengeId does not match the issued round token.',
      };
    }
  } else if (submittedChallengeId !== null) {
    return {
      ok: false,
      status: 400,
      code: 'CHALLENGE_IDENTITY_MISMATCH',
      error: 'challengeId cannot be supplied for a non-challenge round.',
    };
  }

  // Validate answers BEFORE consuming replay token so malformed schema retries don't burn valid rounds,
  // or consume immediately once answer payload is structurally valid to stop guessing.
  const answersCheck = validateSubmittedAnswers(rawBody.answers, claims);
  if (!answersCheck.ok) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_ANSWERS_PAYLOAD',
      error: answersCheck.error,
    };
  }

  if (replayGuard && !replayGuard.tryConsume(claims.jti, claims.exp, nowMs)) {
    return {
      ok: false,
      status: 409,
      code: 'ROUND_TOKEN_ALREADY_SUBMITTED',
      error:
        'This round token has already been graded on this verifier instance. Start a new round.',
    };
  }

  const records: AnswerRecord[] = [];
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;
  let score = 0;
  let totalTimeMs = 0;

  for (let i = 0; i < claims.questionIds.length; i += 1) {
    const qId = claims.questionIds[i];
    const order = claims.optionOrders[i];
    const submitted = answersCheck.answers[i];
    const q = getPrivateQuestionById(qId);

    if (!q) {
      return {
        ok: false,
        status: 500,
        code: 'QUESTION_LOOKUP_FAILED',
        error: 'Unable to grade issued round against server question bank.',
      };
    }

    const correctPos = order.indexOf(q.correctIndex);
    if (correctPos < 0 || correctPos > 2) {
      return {
        ok: false,
        status: 500,
        code: 'OPTION_MAPPING_FAILED',
        error: 'Unable to map question option order.',
      };
    }

    const correctLabel = INDEX_TO_LABEL[correctPos];
    const correctText = q.options[q.correctIndex];
    const isTimedOut =
      submitted.selectedLabel === null || submitted.elapsedMs > QUESTION_DURATION_MS;

    if (isTimedOut) {
      unansweredCount += 1;
      totalTimeMs += QUESTION_DURATION_MS;
      records.push({
        questionId: q.id,
        questionText: q.question,
        category: q.category,
        subcategory: q.subcategory,
        difficulty: q.difficulty,
        projectName: q.projectName,
        selectedLabel: null,
        selectedText: null,
        correctLabel,
        correctText,
        outcome: 'timeout',
        pointsEarned: 0,
        responseTimeMs: QUESTION_DURATION_MS,
        explanation: q.explanation,
        sourceUrl: q.sourceUrl,
        verifiedDate: q.verifiedDate,
      });
      continue;
    }

    const clampedElapsedMs = Math.max(
      0,
      Math.min(QUESTION_DURATION_MS, Math.round(submitted.elapsedMs)),
    );
    const chosenOriginalIdx = order[OPTION_LABEL_INDEX[submitted.selectedLabel!]];
    const selectedText = q.options[chosenOriginalIdx];
    const isCorrect = chosenOriginalIdx === q.correctIndex;

    if (isCorrect) {
      correctCount += 1;
      score += POINTS_PER_CORRECT;
    } else {
      incorrectCount += 1;
    }
    totalTimeMs += clampedElapsedMs;

    records.push({
      questionId: q.id,
      questionText: q.question,
      category: q.category,
      subcategory: q.subcategory,
      difficulty: q.difficulty,
      projectName: q.projectName,
      selectedLabel: submitted.selectedLabel,
      selectedText,
      correctLabel,
      correctText,
      outcome: isCorrect ? 'correct' : 'incorrect',
      pointsEarned: isCorrect ? POINTS_PER_CORRECT : 0,
      responseTimeMs: clampedElapsedMs,
      explanation: q.explanation,
      sourceUrl: q.sourceUrl,
      verifiedDate: q.verifiedDate,
    });
  }

  const accuracyPercent = Math.round((correctCount / VERIFIER_QUESTIONS_PER_ROUND) * 100);
  const averageResponseMs = Math.round(totalTimeMs / VERIFIER_QUESTIONS_PER_ROUND);
  const completedAt = new Date(nowMs).toISOString();

  const result: RoundResult = {
    id: claims.roundId,
    score,
    maxScore: VERIFIER_QUESTIONS_PER_ROUND * POINTS_PER_CORRECT,
    correctCount,
    incorrectCount,
    unansweredCount,
    accuracyPercent,
    averageResponseMs,
    totalTimeMs,
    performance: getPerformanceTier(score),
    completedAt,
    records,
  };

  // Commitment digest over canonical graded summary (zero plaintext answers stored on-chain)
  const answersDigest = sha256(
    Buffer.from(
      JSON.stringify({
        roundId: claims.roundId,
        playerAddress: claims.playerAddress,
        challengeId: claims.challengeId,
        bankVersion: claims.bankVersion,
        records: records.map((r) => ({
          q: r.questionId,
          s: r.selectedLabel,
          o: r.outcome,
          t: r.responseTimeMs,
        })),
      }),
      'utf8',
    ),
  );
  const answersDigestHex = `0x${answersDigest.toString('hex')}`;

  const roundIdBytes = Buffer.from(claims.roundId, 'utf8');
  const bankVersionBytes = Buffer.from(claims.bankVersion, 'utf8');

  // Deployed Sui Move contracts validate `score == correct_count * 100`, while app/verifier UI & DB use 10 pts/question (max 100).
  const onChainScore = correctCount * 100;

  let attestation: AttestationOutput | null = null;

  if (claims.mode === 'solo_ranked') {
    const bcsBytes = encodeRoundAttestation({
      configId: config.gameConfigId,
      roundIdBytes,
      player: claims.playerAddress!,
      score: onChainScore,
      correctCount,
      accuracyPct: accuracyPercent,
      totalTimeMs,
      bankVersionBytes,
      answersDigest,
      issuedAtMs: nowMs,
    });
    const sigBytes = signAttestationBytes(config.verifierPrivateKey, bcsBytes);
    attestation = {
      kind: 'RoundAttestation',
      configId: config.gameConfigId,
      verifierPubkeyHex: config.verifierPublicKeyHex,
      bcsHex: `0x${bcsBytes.toString('hex')}`,
      signatureHex: `0x${sigBytes.toString('hex')}`,
      payload: {
        roundIdHex: `0x${roundIdBytes.toString('hex')}`,
        player: claims.playerAddress!,
        score: onChainScore,
        correctCount,
        accuracyPct: accuracyPercent,
        totalTimeMs,
        bankVersionHex: `0x${bankVersionBytes.toString('hex')}`,
        answersDigestHex,
        issuedAtMs: nowMs,
      },
    };
  } else if (claims.mode === 'challenge') {
    const questionIdsDigest = Buffer.from(claims.questionIdsDigestHex!.slice(2), 'hex');
    const bcsBytes = encodeChallengeAttestation({
      configId: config.gameConfigId,
      challengeId: claims.challengeId!,
      roundIdBytes,
      player: claims.playerAddress!,
      questionIdsDigest,
      score: onChainScore,
      correctCount,
      accuracyPct: accuracyPercent,
      totalTimeMs,
      answersDigest,
      issuedAtMs: nowMs,
    });
    const sigBytes = signAttestationBytes(config.verifierPrivateKey, bcsBytes);
    attestation = {
      kind: 'ChallengeScoreAttestation',
      configId: config.gameConfigId,
      challengeId: claims.challengeId!,
      verifierPubkeyHex: config.verifierPublicKeyHex,
      bcsHex: `0x${bcsBytes.toString('hex')}`,
      signatureHex: `0x${sigBytes.toString('hex')}`,
      payload: {
        challengeId: claims.challengeId!,
        roundIdHex: `0x${roundIdBytes.toString('hex')}`,
        player: claims.playerAddress!,
        questionIdsDigestHex: claims.questionIdsDigestHex!,
        score: onChainScore,
        correctCount,
        accuracyPct: accuracyPercent,
        totalTimeMs,
        answersDigestHex,
        issuedAtMs: nowMs,
      },
    };
  }

  return {
    ok: true,
    roundId: claims.roundId,
    mode: claims.mode,
    bankVersion: claims.bankVersion,
    result,
    answersDigestHex,
    attestation,
  };
}
