import type {
  AnswerRecord,
  PerformanceTier,
  RoundResult,
} from '../types/game.ts';
import { POINTS_PER_CORRECT } from './validator.ts';

export const QUESTIONS_PER_ROUND = 10;
export const MAX_ROUND_SCORE = QUESTIONS_PER_ROUND * POINTS_PER_CORRECT;

export function getPerformanceTier(score: number): PerformanceTier {
  if (score >= 1000) {
    return {
      label: 'Sui Master',
      summary: 'Perfect sweep across all 10 questions under the five-second clock.',
    };
  }
  if (score >= 900) {
    return {
      label: 'Sui Expert',
      summary: 'Sharp command of Sui architecture, Move semantics, and ecosystem fundamentals.',
    };
  }
  if (score >= 700) {
    return {
      label: 'Sui Knowledgeable',
      summary: 'Strong grasp of core Sui concepts with room for a clean sweep.',
    };
  }
  if (score >= 400) {
    return {
      label: 'Getting Familiar',
      summary: 'Solid foundation. A few more rounds will sharpen recall under pressure.',
    };
  }
  return {
    label: 'Sui Beginner',
    summary: 'Just getting started. Review the answers below and run it back.',
  };
}

export function calculateRoundResult(
  records: readonly AnswerRecord[],
  completedAt: string = new Date().toISOString(),
  id: string = generateRoundId(),
): RoundResult {
  const correctCount = records.filter((r) => r.outcome === 'correct').length;
  const incorrectCount = records.filter((r) => r.outcome === 'incorrect').length;
  const unansweredCount = records.filter((r) => r.outcome === 'timeout').length;

  const score = records.reduce((sum, r) => sum + r.pointsEarned, 0);
  const totalQuestions = records.length || QUESTIONS_PER_ROUND;
  const accuracyPercent = Math.round((correctCount / totalQuestions) * 100);

  const totalTimeMs = records.reduce((sum, r) => sum + r.responseTimeMs, 0);
  const averageResponseMs = Math.round(totalTimeMs / totalQuestions);

  return {
    id,
    score,
    maxScore: MAX_ROUND_SCORE,
    correctCount,
    incorrectCount,
    unansweredCount,
    accuracyPercent,
    averageResponseMs,
    totalTimeMs,
    performance: getPerformanceTier(score),
    completedAt,
    records: [...records],
  };
}

function generateRoundId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `round-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
