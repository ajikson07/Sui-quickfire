export const QUESTION_DURATION_MS = 5000;
export const TRANSITION_DELAY_MS = 650;
export const URGENT_THRESHOLD_MS = 2000;

export interface CountdownSnapshot {
  remainingMs: number;
  elapsedMs: number;
  progress: number; // 1.0 at start -> 0.0 at expiry
  isUrgent: boolean;
  isExpired: boolean;
}

export function createDeadline(startTimestampMs: number): number {
  return startTimestampMs + QUESTION_DURATION_MS;
}

export function getCountdownSnapshot(
  startTimestampMs: number,
  deadlineMs: number,
  nowMs: number,
): CountdownSnapshot {
  const rawRemaining = deadlineMs - nowMs;
  const remainingMs = Math.max(0, Math.min(QUESTION_DURATION_MS, rawRemaining));
  const elapsedMs = Math.max(
    0,
    Math.min(QUESTION_DURATION_MS, nowMs - startTimestampMs),
  );
  const progress = remainingMs / QUESTION_DURATION_MS;

  return {
    remainingMs,
    elapsedMs,
    progress,
    isUrgent: remainingMs > 0 && remainingMs <= URGENT_THRESHOLD_MS,
    isExpired: rawRemaining <= 0,
  };
}

export function formatSeconds(ms: number): string {
  const clamped = Math.max(0, ms);
  return (clamped / 1000).toFixed(1);
}
