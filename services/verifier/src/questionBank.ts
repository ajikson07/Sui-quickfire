import {
  QUESTION_CATEGORIES,
  SUI_QUESTION_BANK,
  getActiveQuestionPool,
} from '../../../src/data/suiQuestions.ts';
import {
  OPTION_LABELS,
  selectRoundQuestions,
  shuffleArray,
} from '../../../src/engine/questionSelector.ts';
import { QUESTION_BANK_VERSION } from '../../../src/storage/historyStorage.ts';
import type {
  CoreQuestionCategory,
  Difficulty,
  OptionLabel,
  Question,
  QuestionCategory,
} from '../../../src/types/game.ts';

/**
 * Public question summary safe for unauthenticated/browser catalogs.
 * Explicitly strips `correctIndex`, `explanation`, `sourceUrl`, and `verifiedDate`.
 */
export interface PublicQuestionSummary {
  id: string;
  question: string;
  options: [string, string, string];
  category: QuestionCategory;
  subcategory: string;
  difficulty: Difficulty;
  projectName?: string;
}

/**
 * Public round option sent to the client during active gameplay.
 * Notice `originalIndex` is omitted from HTTP responses and stored only inside
 * the server-signed HMAC round token so clients cannot infer answer positions.
 */
export interface VerifierPresentedOption {
  label: OptionLabel;
  text: string;
}

export interface VerifierPresentedQuestion {
  id: string;
  question: string;
  category: QuestionCategory;
  subcategory: string;
  difficulty: Difficulty;
  projectName?: string;
  options: [VerifierPresentedOption, VerifierPresentedOption, VerifierPresentedOption];
}

export type OptionOrder = [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2];

export const VERIFIER_BANK_VERSION = QUESTION_BANK_VERSION;
export const VERIFIER_QUESTIONS_PER_ROUND = 10;

// Private authoritative lookup map — never serialized or exported in HTTP responses
const PRIVATE_QUESTION_MAP: ReadonlyMap<string, Question> = new Map(
  SUI_QUESTION_BANK.map((q) => [q.id, q]),
);

const APPROVED_ACTIVE_POOL: readonly Question[] = getActiveQuestionPool(SUI_QUESTION_BANK);

export function getPrivateQuestionById(questionId: string): Question | undefined {
  return PRIVATE_QUESTION_MAP.get(questionId);
}

export function getPublicBankMetadata(): {
  bankVersion: string;
  totalQuestionsCount: number;
  activeApprovedCount: number;
  categories: readonly CoreQuestionCategory[];
} {
  return {
    bankVersion: VERIFIER_BANK_VERSION,
    totalQuestionsCount: SUI_QUESTION_BANK.length,
    activeApprovedCount: APPROVED_ACTIVE_POOL.length,
    categories: QUESTION_CATEGORIES,
  };
}

export function getPublicQuestionCatalog(options?: {
  includeRetired?: boolean;
}): PublicQuestionSummary[] {
  const source = options?.includeRetired ? SUI_QUESTION_BANK : APPROVED_ACTIVE_POOL;
  return source.map((q) => ({
    id: q.id,
    question: q.question,
    options: [q.options[0], q.options[1], q.options[2]],
    category: q.category,
    subcategory: q.subcategory,
    difficulty: q.difficulty,
    ...(q.projectName ? { projectName: q.projectName } : {}),
  }));
}

/**
 * Selects a balanced 10-question solo round using the existing engine rules,
 * stripping both answer keys and option originalIndex from the public payload
 * while retaining `optionOrders` for the server-signed round token.
 */
export function buildVerifierSoloRound(seenIds: readonly string[] = []): {
  publicQuestions: VerifierPresentedQuestion[];
  questionIds: string[];
  optionOrders: OptionOrder[];
} {
  const presented = selectRoundQuestions(
    APPROVED_ACTIVE_POOL,
    VERIFIER_QUESTIONS_PER_ROUND,
    { seenIds },
  );

  const publicQuestions: VerifierPresentedQuestion[] = [];
  const questionIds: string[] = [];
  const optionOrders: OptionOrder[] = [];

  for (const item of presented) {
    questionIds.push(item.id);
    optionOrders.push([
      item.options[0].originalIndex,
      item.options[1].originalIndex,
      item.options[2].originalIndex,
    ]);
    publicQuestions.push({
      id: item.id,
      question: item.question,
      category: item.category,
      subcategory: item.subcategory,
      difficulty: item.difficulty,
      ...(item.projectName ? { projectName: item.projectName } : {}),
      options: [
        { label: item.options[0].label, text: item.options[0].text },
        { label: item.options[1].label, text: item.options[1].text },
        { label: item.options[2].label, text: item.options[2].text },
      ],
    });
  }

  return { publicQuestions, questionIds, optionOrders };
}

/**
 * Builds public presentation for a specific ordered list of 10 challenge question IDs.
 * Randomizes option display order per participant while keeping `optionOrders` sealed
 * inside that participant's HMAC round token.
 */
export function buildVerifierChallengeRound(questionIds: readonly string[]): {
  ok: true;
  publicQuestions: VerifierPresentedQuestion[];
  questionIds: string[];
  optionOrders: OptionOrder[];
} | { ok: false; error: string } {
  if (questionIds.length !== VERIFIER_QUESTIONS_PER_ROUND) {
    return {
      ok: false,
      error: `Challenge requires exactly ${VERIFIER_QUESTIONS_PER_ROUND} question IDs.`,
    };
  }

  const seen = new Set<string>();
  const resolved: Question[] = [];

  for (const rawId of questionIds) {
    if (typeof rawId !== 'string' || !rawId.trim()) {
      return { ok: false, error: 'All challenge question IDs must be non-empty strings.' };
    }
    const qId = rawId.trim();
    if (seen.has(qId)) {
      return { ok: false, error: `Duplicate question ID in challenge: ${qId}` };
    }
    const q = PRIVATE_QUESTION_MAP.get(qId);
    if (!q) {
      return { ok: false, error: `Unknown question ID: ${qId}` };
    }
    seen.add(qId);
    resolved.push(q);
  }

  const publicQuestions: VerifierPresentedQuestion[] = [];
  const normalizedIds: string[] = [];
  const optionOrders: OptionOrder[] = [];

  for (const q of resolved) {
    const order = shuffleArray<0 | 1 | 2>([0, 1, 2]) as OptionOrder;
    normalizedIds.push(q.id);
    optionOrders.push(order);
    publicQuestions.push({
      id: q.id,
      question: q.question,
      category: q.category,
      subcategory: q.subcategory,
      difficulty: q.difficulty,
      ...(q.projectName ? { projectName: q.projectName } : {}),
      options: [
        { label: OPTION_LABELS[0], text: q.options[order[0]] },
        { label: OPTION_LABELS[1], text: q.options[order[1]] },
        { label: OPTION_LABELS[2], text: q.options[order[2]] },
      ],
    });
  }

  return {
    ok: true,
    publicQuestions,
    questionIds: normalizedIds,
    optionOrders,
  };
}
