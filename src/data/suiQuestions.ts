import type { CoreQuestionCategory, Question } from '../types/game.ts';
import { COMMUNITY_DEVELOPMENTS_QUESTIONS } from './questions/communityDevelopments.ts';
import { FUNDAMENTALS_EVERYDAY_QUESTIONS } from './questions/fundamentalsEveryday.ts';
import { PROJECTS_APPLICATIONS_QUESTIONS } from './questions/projectsApplications.ts';
import { RETIRED_LEGACY_QUESTIONS } from './questions/retired.ts';
import { TECHNICAL_KNOWLEDGE_QUESTIONS } from './questions/technicalKnowledge.ts';
import { USAGE_DEFI_ASSETS_QUESTIONS } from './questions/usageDefiAssets.ts';

export const QUESTION_CATEGORIES: readonly CoreQuestionCategory[] = [
  'Sui fundamentals and everyday ecosystem knowledge',
  'Sui projects, products and applications',
  'Everyday usage, DeFi and digital assets',
  'Community, culture and ecosystem developments',
  'Technical knowledge',
];

export const ACTIVE_QUESTIONS: Question[] = [
  ...FUNDAMENTALS_EVERYDAY_QUESTIONS,
  ...PROJECTS_APPLICATIONS_QUESTIONS,
  ...USAGE_DEFI_ASSETS_QUESTIONS,
  ...COMMUNITY_DEVELOPMENTS_QUESTIONS,
  ...TECHNICAL_KNOWLEDGE_QUESTIONS,
];

export const RETIRED_QUESTIONS: Question[] = [...RETIRED_LEGACY_QUESTIONS];

export const SUI_QUESTION_BANK: Question[] = [
  ...ACTIVE_QUESTIONS,
  ...RETIRED_QUESTIONS,
];

export function getActiveQuestionPool(
  bank: readonly Question[] = SUI_QUESTION_BANK,
): Question[] {
  return bank.filter((q) => (q.status ?? 'approved') === 'approved');
}

export function getQuestionCountByCategory(
  bank: readonly Question[] = SUI_QUESTION_BANK,
): Record<string, number> {
  const active = getActiveQuestionPool(bank);
  const counts: Record<string, number> = {};
  for (const cat of QUESTION_CATEGORIES) {
    counts[cat] = 0;
  }
  for (const q of active) {
    counts[q.category] = (counts[q.category] ?? 0) + 1;
  }
  return counts;
}
