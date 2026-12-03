import type {
  CoreQuestionCategory,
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
  'Beginner',
  'Intermediate',
  'Intermediate',
  'Intermediate',
  'Intermediate',
  'Advanced',
  'Advanced',
];

export const CATEGORY_QUOTAS_WITH_TECH: readonly CoreQuestionCategory[] = [
  'Sui fundamentals and everyday ecosystem knowledge',
  'Sui fundamentals and everyday ecosystem knowledge',
  'Sui fundamentals and everyday ecosystem knowledge',
  'Sui projects, products and applications',
  'Sui projects, products and applications',
  'Sui projects, products and applications',
  'Everyday usage, DeFi and digital assets',
  'Everyday usage, DeFi and digital assets',
  'Community, culture and ecosystem developments',
  'Technical knowledge',
];

export const CATEGORY_QUOTAS_COMMUNITY_FOCUSED: readonly CoreQuestionCategory[] = [
  'Sui fundamentals and everyday ecosystem knowledge',
  'Sui fundamentals and everyday ecosystem knowledge',
  'Sui fundamentals and everyday ecosystem knowledge',
  'Sui projects, products and applications',
  'Sui projects, products and applications',
  'Sui projects, products and applications',
  'Everyday usage, DeFi and digital assets',
  'Everyday usage, DeFi and digital assets',
  'Community, culture and ecosystem developments',
  'Community, culture and ecosystem developments',
];

export interface SelectionOptions {
  seenIds?: readonly string[];
  difficultyCurve?: readonly Difficulty[];
  categoryPlan?: readonly CoreQuestionCategory[];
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

function buildRoundCategoryPlan(
  count: number,
  explicitPlan?: readonly CoreQuestionCategory[],
): CoreQuestionCategory[] {
  if (explicitPlan && explicitPlan.length > 0) {
    return shuffleArray(
      Array.from(
        { length: count },
        (_, i) => explicitPlan[i % explicitPlan.length],
      ),
    );
  }

  // Average across rounds matches 30% / 30% / 20% / 15% / 5%:
  // 50% of 10-question rounds include 1 Technical + 1 Community question;
  // 50% of 10-question rounds include 0 Technical + 2 Community questions.
  const baseTemplate =
    Math.random() < 0.5
      ? CATEGORY_QUOTAS_WITH_TECH
      : CATEGORY_QUOTAS_COMMUNITY_FOCUSED;

  if (count === baseTemplate.length) {
    return shuffleArray(baseTemplate);
  }

  return shuffleArray(
    Array.from({ length: count }, (_, i) => baseTemplate[i % baseTemplate.length]),
  );
}

function normalizeProjectKey(projectName?: string): string | null {
  if (!projectName) return null;
  const normalized = projectName.trim().toLowerCase();
  if (!normalized || normalized === 'sui network' || normalized === 'sui') {
    return null;
  }
  return normalized;
}

/**
 * Selects `count` distinct questions using balanced community-first category
 * quotas (30/30/20/15/5), distinct project diversity per round, progressive
 * difficulty, and anti-repeat history.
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
  const categoryPlan = buildRoundCategoryPlan(count, options.categoryPlan);

  // Shuffle full active pool up front so selection draws unpredictably across the whole bank
  const shuffledPool = shuffleArray(activePool);

  const selected: Question[] = [];
  const usedIds = new Set<string>();
  const usedProjects = new Set<string>();

  for (let slot = 0; slot < count; slot += 1) {
    const targetDifficulty =
      difficultyCurve[slot % difficultyCurve.length] ?? 'Intermediate';
    const targetCategory = categoryPlan[slot];

    const candidate = pickBestCandidate(shuffledPool, {
      targetCategory,
      targetDifficulty,
      seenSet,
      usedIds,
      usedProjects,
    });

    if (!candidate) {
      break;
    }

    selected.push(candidate);
    usedIds.add(candidate.id);
    const projectKey = normalizeProjectKey(candidate.projectName);
    if (projectKey) {
      usedProjects.add(projectKey);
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
    targetCategory: CoreQuestionCategory;
    targetDifficulty: Difficulty;
    seenSet: Set<string>;
    usedIds: Set<string>;
    usedProjects: Set<string>;
  },
): Question | undefined {
  const notInRound = (q: Question) => !ctx.usedIds.has(q.id);
  const isUnseen = (q: Question) => !ctx.seenSet.has(q.id);
  const matchesCategory = (q: Question) => q.category === ctx.targetCategory;
  const matchesDiff = (q: Question) => q.difficulty === ctx.targetDifficulty;
  const freshProject = (q: Question) => {
    const key = normalizeProjectKey(q.projectName);
    return !key || !ctx.usedProjects.has(key);
  };

  // Priority tiers enforce:
  // 1) Target category ratio (30/30/20/15/5) + unseen + progressive difficulty + unique project
  // 2) Target category + unseen + unique project (relaxing exact difficulty slot if needed)
  // 3) Target category + seen fallback before ever overflowing into other categories
  // 4) Non-technical category fallback for smaller custom test banks
  const nonTechnical = (q: Question) => q.category !== 'Technical knowledge';

  const tiers: Array<(q: Question) => boolean> = [
    (q) =>
      notInRound(q) &&
      isUnseen(q) &&
      matchesCategory(q) &&
      matchesDiff(q) &&
      freshProject(q),
    (q) =>
      notInRound(q) && isUnseen(q) && matchesCategory(q) && matchesDiff(q),
    (q) =>
      notInRound(q) && isUnseen(q) && matchesCategory(q) && freshProject(q),
    (q) => notInRound(q) && isUnseen(q) && matchesCategory(q),
    (q) =>
      notInRound(q) &&
      matchesCategory(q) &&
      matchesDiff(q) &&
      freshProject(q),
    (q) => notInRound(q) && matchesCategory(q) && freshProject(q),
    (q) => notInRound(q) && matchesCategory(q),
    // Graceful fallbacks if a custom pool lacks the requested category
    (q) =>
      notInRound(q) &&
      isUnseen(q) &&
      nonTechnical(q) &&
      matchesDiff(q) &&
      freshProject(q),
    (q) => notInRound(q) && isUnseen(q) && nonTechnical(q) && freshProject(q),
    (q) => notInRound(q) && isUnseen(q) && freshProject(q),
    (q) => notInRound(q) && isUnseen(q),
    (q) => notInRound(q) && matchesDiff(q) && freshProject(q),
    (q) => notInRound(q) && freshProject(q),
    (q) => notInRound(q),
  ];

  for (const predicate of tiers) {
    const match = pool.find(predicate);
    if (match) return match;
  }

  return undefined;
}
