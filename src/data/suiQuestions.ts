import type { CoreQuestionCategory, Question } from '../types/game.ts';
import { AI_EMERGING_QUESTIONS } from './questions/aiEmerging.ts';
import { ARCHITECTURE_QUESTIONS } from './questions/architecture.ts';
import { DEFI_QUESTIONS } from './questions/defi.ts';
import { DEVELOPER_QUESTIONS } from './questions/developer.ts';
import { DEVELOPMENTS_QUESTIONS } from './questions/developments.ts';
import { FUNDAMENTALS_QUESTIONS } from './questions/fundamentals.ts';
import { GAMING_QUESTIONS } from './questions/gaming.ts';
import { INFRASTRUCTURE_QUESTIONS } from './questions/infrastructure.ts';
import { NFTS_QUESTIONS } from './questions/nfts.ts';
import { PROJECTS_BUILDERS_QUESTIONS } from './questions/projectsBuilders.ts';
import { WALLETS_IDENTITY_QUESTIONS } from './questions/walletsIdentity.ts';

export const QUESTION_CATEGORIES: readonly CoreQuestionCategory[] = [
  'Sui fundamentals',
  'Technology and architecture',
  'Developer ecosystem',
  'DeFi and financial applications',
  'Infrastructure and Sui Stack',
  'Gaming and entertainment',
  'NFTs, digital assets and marketplaces',
  'Wallets, identity and payments',
  'AI and emerging technologies',
  'Ecosystem projects and builders',
  'Ecosystem developments',
];

export const SUI_QUESTION_BANK: Question[] = [
  ...FUNDAMENTALS_QUESTIONS,
  ...ARCHITECTURE_QUESTIONS,
  ...DEVELOPER_QUESTIONS,
  ...DEFI_QUESTIONS,
  ...INFRASTRUCTURE_QUESTIONS,
  ...GAMING_QUESTIONS,
  ...NFTS_QUESTIONS,
  ...WALLETS_IDENTITY_QUESTIONS,
  ...AI_EMERGING_QUESTIONS,
  ...PROJECTS_BUILDERS_QUESTIONS,
  ...DEVELOPMENTS_QUESTIONS,
];

export function getActiveQuestionPool(
  bank: Question[] = SUI_QUESTION_BANK,
): Question[] {
  return bank.filter((q) => (q.status ?? 'approved') === 'approved');
}

export function getQuestionCountByCategory(
  bank: Question[] = SUI_QUESTION_BANK,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const cat of QUESTION_CATEGORIES) {
    counts[cat] = 0;
  }
  for (const q of bank) {
    counts[q.category] = (counts[q.category] ?? 0) + 1;
  }
  return counts;
}
