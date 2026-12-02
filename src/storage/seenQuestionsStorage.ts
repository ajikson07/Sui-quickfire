const SEEN_QUESTIONS_KEY = 'sui_quickfire_seen_v1';

export interface SeenQuestionsRepository {
  getSeenIds(): string[];
  recordSeenIds(newIds: readonly string[], totalBankSize: number): string[];
  clearSeenIds(): void;
}

export class LocalSeenQuestionsRepository implements SeenQuestionsRepository {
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

  getSeenIds(): string[] {
    if (!this.storage) return [];
    try {
      const raw = this.storage.getItem(SEEN_QUESTIONS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((id): id is string => typeof id === 'string');
    } catch {
      return [];
    }
  }

  recordSeenIds(newIds: readonly string[], totalBankSize: number): string[] {
    const existing = this.getSeenIds();
    const mergedSet = new Set([...existing, ...newIds]);

    // When nearly the entire pool has been explored, keep only the most recent round
    // so the pool opens back up without repeating the immediately preceding round.
    let nextIds: string[];
    if (totalBankSize > 0 && mergedSet.size >= Math.max(1, totalBankSize - newIds.length)) {
      nextIds = Array.from(new Set(newIds));
    } else {
      nextIds = Array.from(mergedSet);
    }

    if (this.storage) {
      try {
        this.storage.setItem(SEEN_QUESTIONS_KEY, JSON.stringify(nextIds));
      } catch {
        // Ignore quota errors gracefully
      }
    }

    return nextIds;
  }

  clearSeenIds(): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(SEEN_QUESTIONS_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

export const localSeenQuestionsRepository = new LocalSeenQuestionsRepository();
