export const CHALLENGE_GRACE_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const REMINDER_LEAD_MS = 10 * 60 * 1000; // 10 minutes before start
export const REMINDERS_CHANGED_EVENT = 'sq:match-reminders-changed';
const REMINDERS_STORAGE_KEY = 'sq_match_reminders_v1';

export interface MatchReminder {
  challengeId: string;
  title: string;
  url: string;
  startMs: number;
  endMs: number;
  notifiedSoon?: boolean;
  notifiedOpen?: boolean;
  dismissed?: boolean;
}

export function formatCountdownDuration(msRemaining: number): string {
  const clamped = Math.max(0, Math.floor(msRemaining / 1000));
  const days = Math.floor(clamped / 86400);
  const hours = Math.floor((clamped % 86400) / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;

  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m`;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}h ${pad(minutes)}m ${pad(seconds)}s`;
  }
  return `${minutes}m ${pad(seconds)}s`;
}

export function formatWindowRange(startMs: number, endMs: number): string {
  try {
    const startStr = new Date(startMs).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
    const endStr = new Date(endMs).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    });
    return `${startStr} – ${endStr}`;
  } catch {
    return '';
  }
}

function formatGoogleCalendarUtc(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

export function buildGoogleCalendarUrl(params: {
  title: string;
  description: string;
  url: string;
  startMs: number;
  endMs?: number;
}): string {
  const startMs = params.startMs;
  const endMs = params.endMs ?? startMs + CHALLENGE_GRACE_WINDOW_MS;
  const query = new URLSearchParams({
    action: 'TEMPLATE',
    text: params.title,
    dates: `${formatGoogleCalendarUtc(startMs)}/${formatGoogleCalendarUtc(endMs)}`,
    details: `${params.description}\n\nJoin match: ${params.url}`,
    location: params.url,
  });
  return `https://calendar.google.com/calendar/render?${query.toString()}`;
}

function emitRemindersChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REMINDERS_CHANGED_EVENT));
  }
}

export function getMatchReminders(): MatchReminder[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(REMINDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - CHALLENGE_GRACE_WINDOW_MS;
    const valid = parsed.filter(
      (item): item is MatchReminder =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as MatchReminder).challengeId === 'string' &&
        typeof (item as MatchReminder).startMs === 'number' &&
        typeof (item as MatchReminder).endMs === 'number' &&
        (item as MatchReminder).endMs > cutoff,
    );
    if (valid.length !== parsed.length) {
      window.localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(valid));
    }
    return valid;
  } catch {
    return [];
  }
}

function writeMatchReminders(list: MatchReminder[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(list));
    emitRemindersChanged();
  } catch {
    // Ignore storage quota errors
  }
}

export function saveMatchReminder(
  reminder: Omit<
    MatchReminder,
    'notifiedSoon' | 'notifiedOpen' | 'dismissed'
  >,
): MatchReminder[] {
  const existing = getMatchReminders();
  const prev = existing.find((r) => r.challengeId === reminder.challengeId);
  const nextItem: MatchReminder = {
    ...reminder,
    notifiedSoon:
      prev && prev.startMs === reminder.startMs ? prev.notifiedSoon : false,
    notifiedOpen:
      prev && prev.startMs === reminder.startMs ? prev.notifiedOpen : false,
    dismissed: false,
  };
  const updated = [
    ...existing.filter((r) => r.challengeId !== reminder.challengeId),
    nextItem,
  ];
  writeMatchReminders(updated);
  return updated;
}

export function removeMatchReminder(challengeId: string): MatchReminder[] {
  const updated = getMatchReminders().filter(
    (r) => r.challengeId !== challengeId,
  );
  writeMatchReminders(updated);
  return updated;
}

export function updateMatchReminder(
  challengeId: string,
  patch: Partial<Pick<MatchReminder, 'notifiedSoon' | 'notifiedOpen' | 'dismissed'>>,
): MatchReminder[] {
  const existing = getMatchReminders();
  let changed = false;
  const updated = existing.map((item) => {
    if (item.challengeId !== challengeId) return item;
    changed = true;
    return { ...item, ...patch };
  });
  if (changed) {
    writeMatchReminders(updated);
  }
  return updated;
}
