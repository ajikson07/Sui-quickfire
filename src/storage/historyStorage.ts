import type {
  LocalGameStats,
  RoundResult,
  StoredGameSummary,
} from '../types/game';

const STORAGE_KEY = 'sui_quickfire_history_v1';
const SCORE_SCALE_MIGRATION_KEY = 'sui_quickfire_score_scale_100_v1';
const MAX_STORED_ROUNDS = 50;

export interface GameHistoryRepository {
  getHistory(): StoredGameSummary[];
  saveRound(result: RoundResult): StoredGameSummary[];
  getStats(history?: StoredGameSummary[]): LocalGameStats;
  clearHistory(): void;
}

export const QUESTION_BANK_VERSION = 'v4.0-300q';

export function toStoredSummary(
  result: RoundResult,
  startedAt?: string,
): StoredGameSummary {
  return {
    id: result.id,
    score: result.score,
    correctCount: result.correctCount,
    incorrectCount: result.incorrectCount,
    unansweredCount: result.unansweredCount,
    accuracyPercent: result.accuracyPercent,
    averageResponseMs: result.averageResponseMs,
    totalTimeMs: result.totalTimeMs,
    performanceLabel: result.performance.label,
    startedAt:
      startedAt ??
      new Date(
        Math.max(0, new Date(result.completedAt).getTime() - result.totalTimeMs),
      ).toISOString(),
    completedAt: result.completedAt,
    questionBankVersion: QUESTION_BANK_VERSION,
    records: result.records,
  };
}

const MIGRATION_DECISION_KEY_PREFIX = 'sui_quickfire_migration_handled_';

export class LocalGameHistoryRepository implements GameHistoryRepository {
  private storage: Storage | null;

  constructor(storage?: Storage | null) {
    if (storage !== undefined) {
      this.storage = storage;
    } else if (typeof window !== 'undefined' && window.localStorage) {
      this.storage = window.localStorage;
    } else {
      this.storage = null;
    }
  }

  getHistory(): StoredGameSummary[] {
    if (!this.storage) {
      return [];
    }

    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      const needsScaleMigration =
        this.storage.getItem(SCORE_SCALE_MIGRATION_KEY) !== '1';
      if (!raw) {
        if (needsScaleMigration) {
          this.storage.setItem(SCORE_SCALE_MIGRATION_KEY, '1');
        }
        return [];
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const valid = parsed.filter(isValidStoredSummary);

      if (needsScaleMigration) {
        let changed = false;
        const migrated = valid.map((entry) => {
          if (entry.correctCount > 0 && entry.score === entry.correctCount * 100) {
            changed = true;
            return {
              ...entry,
              score: entry.correctCount * 10,
              records: Array.isArray(entry.records)
                ? entry.records.map((rec) =>
                    rec.pointsEarned === 100 ? { ...rec, pointsEarned: 10 } : rec,
                  )
                : entry.records,
            };
          }
          return entry;
        });
        if (changed) {
          this.storage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        }
        this.storage.setItem(SCORE_SCALE_MIGRATION_KEY, '1');
        return migrated;
      }

      return valid;
    } catch {
      return [];
    }
  }

  saveRound(result: RoundResult, startedAt?: string): StoredGameSummary[] {
    const summary = toStoredSummary(result, startedAt);
    const existing = this.getHistory();
    const updated = [summary, ...existing].slice(0, MAX_STORED_ROUNDS);

    if (this.storage) {
      try {
        this.storage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // Ignore quota errors gracefully
      }
    }

    return updated;
  }

  getHandledIdsForDiscordUser(accountKey: string | null | undefined): string[] {
    if (!this.storage || !accountKey) return [];
    try {
      const raw = this.storage.getItem(
        `${MIGRATION_DECISION_KEY_PREFIX}${accountKey}`,
      );
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string')
        : [];
    } catch {
      return [];
    }
  }

  markIdsHandledForDiscordUser(
    accountKey: string | null | undefined,
    recordIds: readonly string[],
  ): void {
    if (!this.storage || !accountKey || recordIds.length === 0) return;
    try {
      const merged = Array.from(
        new Set([...this.getHandledIdsForDiscordUser(accountKey), ...recordIds]),
      );
      this.storage.setItem(
        `${MIGRATION_DECISION_KEY_PREFIX}${accountKey}`,
        JSON.stringify(merged),
      );
    } catch {
      // Ignore storage errors
    }
  }

  getPendingMigrationRounds(accountKey: string | null | undefined): StoredGameSummary[] {
    if (!accountKey) return [];
    const handled = new Set(this.getHandledIdsForDiscordUser(accountKey));
    return this.getHistory().filter((entry) => !handled.has(entry.id));
  }

  getStats(history?: StoredGameSummary[]): LocalGameStats {
    const entries = history ?? this.getHistory();
    if (entries.length === 0) {
      return {
        gamesPlayed: 0,
        personalBest: 0,
        averageScore: 0,
      };
    }

    let personalBest = 0;
    let totalScore = 0;

    for (const entry of entries) {
      if (entry.score > personalBest) {
        personalBest = entry.score;
      }
      totalScore += entry.score;
    }

    return {
      gamesPlayed: entries.length,
      personalBest,
      averageScore: Math.round(totalScore / entries.length),
    };
  }

  clearHistory(): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

function isValidStoredSummary(item: unknown): item is StoredGameSummary {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.score === 'number' &&
    typeof candidate.correctCount === 'number' &&
    typeof candidate.incorrectCount === 'number' &&
    typeof candidate.unansweredCount === 'number' &&
    typeof candidate.accuracyPercent === 'number' &&
    typeof candidate.averageResponseMs === 'number' &&
    typeof candidate.completedAt === 'string'
  );
}

export const localHistoryRepository = new LocalGameHistoryRepository();
