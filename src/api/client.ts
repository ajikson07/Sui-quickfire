import type {
  AvatarPresetId,
  ChallengeDetail,
  ChallengeSummary,
  DiscordAuthConfigStatus,
  InvitePreview,
  LeaderboardResponse,
  LeaderboardScope,
  MigrationSummary,
  OptionLabel,
  PersistedGameDetail,
  PersistedGameSummary,
  PlayerInviteSummary,
  PlayerProfile,
  PresentedQuestion,
  PublicPlayerIdentity,
  RoundResult,
  StoredGameSummary,
} from '../types/game';

let inMemorySessionToken: string | null = null;

export function setInMemorySessionToken(token: string | null): void {
  inMemorySessionToken = token;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  missingEnvVars?: string[];

  constructor(
    message: string,
    status: number,
    code?: string,
    missingEnvVars?: string[],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.missingEnvVars = missingEnvVars;
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  headers.set('X-Requested-With', 'XMLHttpRequest');

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (inMemorySessionToken) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;

  if (!response.ok) {
    const message =
      typeof data.message === 'string'
        ? data.message
        : typeof data.error === 'string'
          ? data.error
          : `Request failed (${response.status})`;
    throw new ApiError(
      message,
      response.status,
      typeof data.error === 'string' ? data.error : undefined,
      Array.isArray(data.missingEnvVars)
        ? data.missingEnvVars.filter(
            (v): v is string => typeof v === 'string',
          )
        : undefined,
    );
  }

  return data as T;
}

export async function getDiscordAuthStatus(): Promise<DiscordAuthConfigStatus> {
  return apiFetch<DiscordAuthConfigStatus>('/api/auth/discord/status');
}

export async function getDiscordAuthorizeUrl(
  redirectOrigin: string,
): Promise<{ url: string; redirectUri: string; scope: 'identify' }> {
  const params = new URLSearchParams({ redirectOrigin });
  return apiFetch<{ url: string; redirectUri: string; scope: 'identify' }>(
    `/api/auth/discord/url?${params.toString()}`,
  );
}

export async function exchangeDiscordAuthCode(authCode: string): Promise<{
  authenticated: boolean;
  sessionToken: string;
  player: PlayerProfile;
}> {
  const result = await apiFetch<{
    authenticated: boolean;
    sessionToken: string;
    player: PlayerProfile;
  }>('/api/auth/session/exchange', {
    method: 'POST',
    body: JSON.stringify({ authCode }),
  });
  setInMemorySessionToken(result.sessionToken);
  return result;
}

export async function fetchCurrentSession(): Promise<{
  authenticated: boolean;
  player: PlayerProfile | null;
}> {
  const result = await apiFetch<{
    authenticated: boolean;
    sessionToken?: string;
    player: PlayerProfile | null;
  }>('/api/auth/me');

  if (result.authenticated && result.sessionToken) {
    setInMemorySessionToken(result.sessionToken);
  } else if (!result.authenticated) {
    setInMemorySessionToken(null);
  }

  return {
    authenticated: result.authenticated,
    player: result.player,
  };
}

export async function logoutSession(): Promise<void> {
  try {
    await apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  } finally {
    setInMemorySessionToken(null);
  }
}

export async function updatePlayerProfile(payload: {
  customDisplayName: string | null;
  customAvatarPreset: AvatarPresetId;
}): Promise<{ player: PlayerProfile }> {
  return apiFetch<{ player: PlayerProfile }>('/api/player/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function fetchPlayerHistory(): Promise<{
  games: PersistedGameSummary[];
  player: PlayerProfile;
}> {
  return apiFetch<{ games: PersistedGameSummary[]; player: PlayerProfile }>(
    '/api/player/history',
  );
}

export async function fetchPlayerGameDetail(
  gameId: string,
): Promise<{ game: PersistedGameDetail }> {
  return apiFetch<{ game: PersistedGameDetail }>(
    `/api/player/history/${encodeURIComponent(gameId)}`,
  );
}

export async function startAuthenticatedRound(seenIds: string[]): Promise<{
  sessionId: string;
  startedAt: string;
  questionBankVersion: string;
  questions: PresentedQuestion[];
}> {
  return apiFetch<{
    sessionId: string;
    startedAt: string;
    questionBankVersion: string;
    questions: PresentedQuestion[];
  }>('/api/games/start', {
    method: 'POST',
    body: JSON.stringify({ seenIds }),
  });
}

export async function completeAuthenticatedRound(
  sessionId: string,
  answers: Array<{
    questionId: string;
    selectedLabel: OptionLabel | null;
    elapsedMs: number;
  }>,
): Promise<{
  result: RoundResult;
  savedGame: PersistedGameDetail | null;
  player: PlayerProfile;
}> {
  return apiFetch<{
    result: RoundResult;
    savedGame: PersistedGameDetail | null;
    player: PlayerProfile;
  }>(`/api/games/${encodeURIComponent(sessionId)}/complete`, {
    method: 'POST',
    body: JSON.stringify({ answers }),
  });
}

export async function migrateGuestGames(games: StoredGameSummary[]): Promise<{
  summary: MigrationSummary;
  player: PlayerProfile;
  games: PersistedGameSummary[];
}> {
  return apiFetch<{
    summary: MigrationSummary;
    player: PlayerProfile;
    games: PersistedGameSummary[];
  }>('/api/games/migrate', {
    method: 'POST',
    body: JSON.stringify({ games }),
  });
}

export async function fetchLeaderboard(
  scope: LeaderboardScope = 'all_time',
  limit = 50,
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams({
    scope,
    limit: String(limit),
  });
  return apiFetch<LeaderboardResponse>(`/api/leaderboard?${params.toString()}`);
}

export async function createFriendChallenge(): Promise<{
  challenge: ChallengeDetail;
}> {
  return apiFetch<{ challenge: ChallengeDetail }>('/api/challenges', {
    method: 'POST',
  });
}

export async function fetchPlayerChallenges(): Promise<{
  challenges: ChallengeSummary[];
}> {
  return apiFetch<{ challenges: ChallengeSummary[] }>('/api/challenges');
}

export async function fetchChallengeDetail(challengeId: string): Promise<{
  challenge: ChallengeDetail;
}> {
  return apiFetch<{ challenge: ChallengeDetail }>(
    `/api/challenges/${encodeURIComponent(challengeId)}`,
  );
}

export async function acceptFriendChallenge(challengeId: string): Promise<{
  challenge: ChallengeDetail;
}> {
  return apiFetch<{ challenge: ChallengeDetail }>(
    `/api/challenges/${encodeURIComponent(challengeId)}/accept`,
    { method: 'POST' },
  );
}

export async function declineFriendChallenge(challengeId: string): Promise<{
  challenge: ChallengeDetail;
}> {
  return apiFetch<{ challenge: ChallengeDetail }>(
    `/api/challenges/${encodeURIComponent(challengeId)}/decline`,
    { method: 'POST' },
  );
}

export async function startChallengeRound(challengeId: string): Promise<{
  sessionId: string;
  challengeId: string;
  startedAt: string;
  questionBankVersion: string;
  questions: PresentedQuestion[];
}> {
  return apiFetch<{
    sessionId: string;
    challengeId: string;
    startedAt: string;
    questionBankVersion: string;
    questions: PresentedQuestion[];
  }>(`/api/challenges/${encodeURIComponent(challengeId)}/start`, {
    method: 'POST',
  });
}

export async function completeChallengeRound(
  challengeId: string,
  sessionId: string,
  answers: Array<{
    questionId: string;
    selectedLabel: OptionLabel | null;
    elapsedMs: number;
  }>,
): Promise<{
  result: RoundResult;
  savedGame: PersistedGameDetail | null;
  player: PlayerProfile;
  challenge: ChallengeDetail;
}> {
  return apiFetch<{
    result: RoundResult;
    savedGame: PersistedGameDetail | null;
    player: PlayerProfile;
    challenge: ChallengeDetail;
  }>(`/api/challenges/${encodeURIComponent(challengeId)}/complete`, {
    method: 'POST',
    body: JSON.stringify({ sessionId, answers }),
  });
}

export async function fetchMyInvite(): Promise<{ invite: PlayerInviteSummary }> {
  return apiFetch<{ invite: PlayerInviteSummary }>('/api/invites/me');
}

export async function fetchInvitePreview(
  inviteCode: string,
): Promise<InvitePreview> {
  return apiFetch<InvitePreview>(
    `/api/invites/${encodeURIComponent(inviteCode)}`,
  );
}

export async function attributeInvite(inviteCode: string): Promise<{
  attributed: boolean;
  reason?: string;
  inviter?: PublicPlayerIdentity;
}> {
  return apiFetch<{
    attributed: boolean;
    reason?: string;
    inviter?: PublicPlayerIdentity;
  }>(`/api/invites/${encodeURIComponent(inviteCode)}/attribute`, {
    method: 'POST',
  });
}

