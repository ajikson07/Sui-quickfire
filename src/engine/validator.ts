import { SUI_QUESTION_BANK } from '../data/suiQuestions.ts';
import type {
  AnswerRecord,
  OptionLabel,
  PresentedQuestion,
  Question,
} from '../types/game.ts';
import { QUESTION_DURATION_MS } from './countdown.ts';
import { POINTS_PER_CORRECT } from './scoring.ts';

export { POINTS_PER_CORRECT };

export interface AnswerSubmission {
  presentedQuestion: PresentedQuestion;
  selectedLabel: OptionLabel | null;
  elapsedMs: number;
}

/**
 * Validates an answer submission against the authoritative question bank.
 * In Phase 2, this module can be swapped for a signed server API call
 * without altering UI components.
 */
export function validateAnswerSubmission(
  submission: AnswerSubmission,
  bank: readonly Question[] = SUI_QUESTION_BANK,
): AnswerRecord {
  const { presentedQuestion, selectedLabel, elapsedMs } = submission;
  const sourceQuestion = bank.find((q) => q.id === presentedQuestion.id);

  if (!sourceQuestion) {
    throw new Error(`Question not found in bank: ${presentedQuestion.id}`);
  }

  const correctPresentedOption = presentedQuestion.options.find(
    (opt) => opt.originalIndex === sourceQuestion.correctIndex,
  );

  if (!correctPresentedOption) {
    throw new Error(
      `Correct option mapping missing for question: ${presentedQuestion.id}`,
    );
  }

  const clampedElapsedMs = Math.max(
    0,
    Math.min(QUESTION_DURATION_MS, Math.round(elapsedMs)),
  );

  // Enforce strict 5-second deadline: any late submission or null selection counts as timeout
  const isTimedOut = selectedLabel === null || elapsedMs > QUESTION_DURATION_MS;

  if (isTimedOut) {
    return {
      questionId: sourceQuestion.id,
      questionText: sourceQuestion.question,
      category: sourceQuestion.category,
      subcategory: sourceQuestion.subcategory,
      difficulty: sourceQuestion.difficulty,
      projectName: sourceQuestion.projectName,
      selectedLabel: null,
      selectedText: null,
      correctLabel: correctPresentedOption.label,
      correctText: correctPresentedOption.text,
      outcome: 'timeout',
      pointsEarned: 0,
      responseTimeMs: QUESTION_DURATION_MS,
      explanation: sourceQuestion.explanation,
      sourceUrl: sourceQuestion.sourceUrl,
      verifiedDate: sourceQuestion.verifiedDate,
    };
  }

  const selectedOption = presentedQuestion.options.find(
    (opt) => opt.label === selectedLabel,
  );

  if (!selectedOption) {
    return {
      questionId: sourceQuestion.id,
      questionText: sourceQuestion.question,
      category: sourceQuestion.category,
      subcategory: sourceQuestion.subcategory,
      difficulty: sourceQuestion.difficulty,
      projectName: sourceQuestion.projectName,
      selectedLabel: null,
      selectedText: null,
      correctLabel: correctPresentedOption.label,
      correctText: correctPresentedOption.text,
      outcome: 'timeout',
      pointsEarned: 0,
      responseTimeMs: QUESTION_DURATION_MS,
      explanation: sourceQuestion.explanation,
      sourceUrl: sourceQuestion.sourceUrl,
      verifiedDate: sourceQuestion.verifiedDate,
    };
  }

  const isCorrect =
    selectedOption.originalIndex === sourceQuestion.correctIndex;

  return {
    questionId: sourceQuestion.id,
    questionText: sourceQuestion.question,
    category: sourceQuestion.category,
    subcategory: sourceQuestion.subcategory,
    difficulty: sourceQuestion.difficulty,
    projectName: sourceQuestion.projectName,
    selectedLabel: selectedOption.label,
    selectedText: selectedOption.text,
    correctLabel: correctPresentedOption.label,
    correctText: correctPresentedOption.text,
    outcome: isCorrect ? 'correct' : 'incorrect',
    pointsEarned: isCorrect ? POINTS_PER_CORRECT : 0,
    responseTimeMs: clampedElapsedMs,
    explanation: sourceQuestion.explanation,
    sourceUrl: sourceQuestion.sourceUrl,
    verifiedDate: sourceQuestion.verifiedDate,
  };
}
