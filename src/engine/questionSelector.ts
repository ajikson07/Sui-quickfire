import type {
  Difficulty,
  OptionLabel,
  PresentedOption,
  PresentedQuestion,
  Question,
} from '../types/game.ts';

export const OPTION_LABELS: readonly OptionLabel[] = ['A', 'B', 'C'];

export const DEFAULT_PROGRESSIVE_DIFFICULTIES: readonly Difficulty[] = [
  'Beginner',
  'Beginner',
  'Beginner',
  'Intermediate',
  'Intermediate',
  'Intermediate',
  'Intermediate',
  'Advanced',
  'Advanced',
  'Advanced',
];

export interface SelectionOptions {
  seenIds?: readonly string[];
  difficultyCurve?: readonly Difficulty[];
}

export function shuffleArray<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = copy[i];
    copy[i] = copy[j];
    copy[j] = temp;
  }
  return copy;
}

/**
 * Selects `count` distinct questions using balanced category diversity,
 * project diversity, progressive difficulty, and anti-repeat history.
 * Returns `PresentedQuestion[]` stripped of answer keys.
 */
export function selectRoundQuestions(
  bank: readonly Question[],
  count = 10,
  options: SelectionOptions = {},
): PresentedQuestion[] {
  const activePool = bank.filter((q) => (q.status ?? 'approved') === 'approved');

  if (activePool.length < count) {
    throw new Error(
      `Active question bank requires at least ${count} questions, found ${activePool.length}.`,
    );
  }

  const seenSet = new Set(options.seenIds ?? []);
  const difficultyCurve =
    options.difficultyCurve ?? DEFAULT_PROGRESSIVE_DIFFICULTIES;

  // Shuffle full active pool up front so selection draws unpredictably across the whole bank
  const shuffledPool = shuffleArray(activePool);

  const selected: Question[] = [];
  const usedIds = new Set<string>();
  const usedCategories = new Set<string>();
  const usedProjects = new Set<string>();

  for (let slot = 0; slot < count; slot += 1) {
    const targetDifficulty =
      difficultyCurve[slot % difficultyCurve.length] ?? 'Intermediate';

    const candidate = pickBestCandidate(shuffledPool, {
      targetDifficulty,
      seenSet,
      usedIds,
      usedCategories,
      usedProjects,
    });

    if (!candidate) {
      break;
    }

    selected.push(candidate);
    usedIds.add(candidate.id);
    usedCategories.add(candidate.category);
    if (candidate.projectName) {
      usedProjects.add(candidate.projectName.toLowerCase());
    }
  }

  let previousCorrectLabel: OptionLabel | null = null;
  let sameLabelStreak = 0;

  return selected.map((q) => {
    let indices: (0 | 1 | 2)[] = shuffleArray<0 | 1 | 2>([0, 1, 2]);
    let correctPos = indices.indexOf(q.correctIndex);
    let correctLabel = OPTION_LABELS[correctPos];

    // Prevent 3+ consecutive questions having the exact same correct answer letter
    if (correctLabel === previousCorrectLabel && sameLabelStreak >= 2) {
      const altPos = (correctPos + 1 + Math.floor(Math.random() * 2)) % 3;
      const swapped = [...indices] as (0 | 1 | 2)[];
      const temp = swapped[correctPos];
      swapped[correctPos] = swapped[altPos];
      swapped[altPos] = temp;
      indices = swapped;
      correctPos = indices.indexOf(q.correctIndex);
      correctLabel = OPTION_LABELS[correctPos];
    }

    if (correctLabel === previousCorrectLabel) {
      sameLabelStreak += 1;
    } else {
      previousCorrectLabel = correctLabel;
      sameLabelStreak = 1;
    }

    const presentedOptions = indices.map((originalIndex, position) => ({
      label: OPTION_LABELS[position],
      text: q.options[originalIndex],
      originalIndex,
    })) as [PresentedOption, PresentedOption, PresentedOption];

    return {
      id: q.id,
      question: q.question,
      category: q.category,
      subcategory: q.subcategory,
      difficulty: q.difficulty,
      projectName: q.projectName,
      options: presentedOptions,
    };
  });
}

function pickBestCandidate(
  pool: readonly Question[],
  ctx: {
    targetDifficulty: Difficulty;
    seenSet: Set<string>;
    usedIds: Set<string>;
    usedCategories: Set<string>;
    usedProjects: Set<string>;
  },
): Question | undefined {
  const notInRound = (q: Question) => !ctx.usedIds.has(q.id);
  const isUnseen = (q: Question) => !ctx.seenSet.has(q.id);
  const matchesDiff = (q: Question) => q.difficulty === ctx.targetDifficulty;
  const freshCategory = (q: Question) => !ctx.usedCategories.has(q.category);
  const freshProject = (q: Question) =>
    !q.projectName || !ctx.usedProjects.has(q.projectName.toLowerCase());

  // Priority tiers ensure: unseen > difficulty match & diversity > fallbacks
  const tiers: Array<(q: Question) => boolean> = [
    (q) =>
      notInRound(q) &&
      isUnseen(q) &&
      matchesDiff(q) &&
      freshCategory(q) &&
      freshProject(q),
    (q) =>
      notInRound(q) && isUnseen(q) && matchesDiff(q) && freshCategory(q),
    (q) =>
      notInRound(q) && isUnseen(q) && matchesDiff(q) && freshProject(q),
    (q) =>
      notInRound(q) &&
      isUnseen(q) &&
      freshCategory(q) &&
      freshProject(q),
    (q) => notInRound(q) && isUnseen(q) && matchesDiff(q),
    (q) => notInRound(q) && isUnseen(q),
    (q) =>
      notInRound(q) && matchesDiff(q) && freshCategory(q) && freshProject(q),
    (q) => notInRound(q) && matchesDiff(q) && freshCategory(q),
    (q) => notInRound(q) && matchesDiff(q) && freshProject(q),
    (q) => notInRound(q) && freshCategory(q) && freshProject(q),
    (q) => notInRound(q) && matchesDiff(q),
    (q) => notInRound(q),
  ];

  for (const predicate of tiers) {
    const match = pool.find(predicate);
    if (match) return match;
  }

  return undefined;
}
