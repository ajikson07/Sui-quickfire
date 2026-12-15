import type {
  AnyRoundAttestation,
  AvatarPresetId,
  ChallengeDetail,
  ChallengeSummary,
  DiscordAuthConfigStatus,
  DiscordLinkAttestationPayload,
  InvitePreview,
  IssuedVerifierRound,
  LeaderboardResponse,
  LeaderboardScope,
  MigrationSummary,
  OnChainChallengeDetail,
  OnChainLeaderboardResponse,
  OnChainPlayerProfile,
  OnChainRecordStatus,
  OptionLabel,
  PersistedGameDetail,
  PersistedGameSummary,
  PlayerInviteSummary,
  PlayerProfile,
  PresentedQuestion,
  PublicPlayerIdentity,
  RoundAnswerSubmission,
  RoundMode,
  RoundResult,
  StoredGameSummary,
  SuiNetworkStatus,
  ZkLoginSessionState,
} from '../types/game';

let inMemorySessionToken: string | null = null;
let inMemoryZkLoginToken: string | null = null;

export function setInMemorySessionToken(token: string | null): void {
  inMemorySessionToken = token;
}

export function setInMemoryZkLoginToken(token: string | null): void {
  inMemoryZkLoginToken = token;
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
  options: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const { timeoutMs, signal: externalSignal, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers);
  headers.set('Accept', 'application/json');
  headers.set('X-Requested-With', 'XMLHttpRequest');

  if (fetchOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (inMemorySessionToken) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }
  if (inMemoryZkLoginToken) {
    headers.set('X-ZkLogin-Token', inMemoryZkLoginToken);
  }

  let timeoutController: AbortController | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let combinedSignal: AbortSignal | undefined = externalSignal ?? undefined;
  let timedOut = false;

  if (typeof timeoutMs === 'number' && timeoutMs > 0) {
    timeoutController = new AbortController();
    const forwardAbort = () => timeoutController?.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        timeoutController.abort();
      } else {
        externalSignal.addEventListener('abort', forwardAbort, { once: true });
      }
    }
    timeoutId = setTimeout(() => {
      timedOut = true;
      timeoutController?.abort();
    }, timeoutMs);
    combinedSignal = timeoutController.signal;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...fetchOptions,
      headers,
      credentials: 'include',
      signal: combinedSignal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        'Upload timed out. Please check your connection and try again.',
        408,
        'REQUEST_TIMEOUT',
      );
    }
    throw err;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }

  const rawText = await response.text().catch(() => '');
  let data: Record<string, unknown> = {};
  let parsedJsonOk = true;
  if (rawText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      } else {
        parsedJsonOk = false;
      }
    } catch {
      parsedJsonOk = false;
    }
  }

  if (!response.ok) {
    const fallbackStatusMessage =
      response.status === 413
        ? 'Profile photo must be 2 MB or smaller.'
        : `Request failed (${response.status})`;
    const message =
      typeof data.message === 'string'
        ? data.message
        : typeof data.error === 'string'
          ? data.error
          : fallbackStatusMessage;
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

  if (!parsedJsonOk) {
    throw new ApiError(
      'Server returned an unexpected response format. Please retry.',
      502,
      'INVALID_JSON_RESPONSE',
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

export async function unlinkDiscordAccount(): Promise<{
  player: PlayerProfile;
}> {
  return apiFetch<{ player: PlayerProfile }>('/api/auth/discord/unlink', {
    method: 'POST',
  });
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

export async function uploadPlayerAvatar(
  imageBlob: Blob,
  signal?: AbortSignal,
): Promise<{ player: PlayerProfile; avatarUrl: string | null }> {
  const rawMime = imageBlob.type.trim().toLowerCase();
  const mime =
    rawMime === 'image/jpg'
      ? 'image/jpeg'
      : rawMime === 'image/jpeg' ||
          rawMime === 'image/png' ||
          rawMime === 'image/webp'
        ? rawMime
        : 'application/octet-stream';
  return apiFetch<{ player: PlayerProfile; avatarUrl: string | null }>(
    '/api/player/avatar',
    {
      method: 'POST',
      headers: {
        'Content-Type': mime,
      },
      body: imageBlob,
      signal,
      timeoutMs: 25_000,
    },
  );
}

export async function deletePlayerAvatar(): Promise<{ player: PlayerProfile }> {
  return apiFetch<{ player: PlayerProfile }>('/api/player/avatar', {
    method: 'DELETE',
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

export async function createFriendChallenge(options?: {
  scheduledAt?: string | null;
}): Promise<{
  challenge: ChallengeDetail;
}> {
  return apiFetch<{ challenge: ChallengeDetail }>('/api/challenges', {
    method: 'POST',
    body:
      options?.scheduledAt !== undefined
        ? JSON.stringify({ scheduledAt: options.scheduledAt })
        : undefined,
  });
}

export async function updateChallengeSchedule(
  challengeId: string,
  scheduledAt: string | null,
): Promise<{ challenge: ChallengeDetail }> {
  return apiFetch<{ challenge: ChallengeDetail }>(
    `/api/challenges/${encodeURIComponent(challengeId)}/schedule`,
    {
      method: 'PATCH',
      body: JSON.stringify({ scheduledAt }),
    },
  );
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

export async function fetchVerifierHealth(): Promise<{
  ok: boolean;
  bankVersion: string;
  totalQuestionsCount: number;
  activeApprovedCount: number;
  verifierPubkeyHex: string;
  ephemeralKeys: boolean;
}> {
  return apiFetch('/api/verifier/health');
}

export async function issueVerifierRound(payload: {
  mode?: RoundMode;
  seenIds?: string[];
  playerAddress?: string | null;
  challengeId?: string | null;
}): Promise<IssuedVerifierRound> {
  return apiFetch<IssuedVerifierRound>('/api/verifier/v1/rounds/issue', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function verifyVerifierRound(payload: {
  roundToken: string;
  playerAddress?: string | null;
  challengeId?: string | null;
  answers: RoundAnswerSubmission[];
}): Promise<{
  roundId: string;
  mode: RoundMode;
  bankVersion: string;
  result: RoundResult;
  answersDigestHex: string;
  attestation: AnyRoundAttestation | null;
  savedGame?: PersistedGameDetail | null;
  player?: PlayerProfile | null;
}> {
  return apiFetch('/api/verifier/v1/rounds/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getZkLoginStatus(): Promise<{
  googleConfigured: boolean;
  proverConfigured: boolean;
  hasPersistentSaltSecret: boolean;
  callbackPath: string;
  network: string;
  missingEnvVars: string[];
  gasSponsorship?: {
    enabled: boolean;
    mode: 'wallet' | 'enoki' | 'none';
    sponsorAddress: string | null;
  };
}> {
  return apiFetch('/api/zklogin/status');
}

export async function getZkLoginAuthorizeUrl(params: {
  nonce: string;
  redirectOrigin: string;
}): Promise<{ url: string; redirectUri: string; state: string }> {
  const qs = new URLSearchParams({
    nonce: params.nonce,
    redirectOrigin: params.redirectOrigin,
  });
  return apiFetch(`/api/zklogin/url?${qs.toString()}`);
}

export async function createZkLoginSession(payload: {
  idToken: string;
  state?: string;
  maxEpoch?: number;
}): Promise<{
  authenticated: boolean;
  sessionToken: string;
  appSessionToken: string | null;
  suiAddress: string;
  userSalt: string;
  maxEpoch: number | null;
  expiresAtMs: number;
  hasPersistentSaltSecret: boolean;
  player: PlayerProfile | null;
}> {
  const res = await apiFetch<{
    authenticated: boolean;
    sessionToken: string;
    appSessionToken: string | null;
    suiAddress: string;
    userSalt: string;
    maxEpoch: number | null;
    expiresAtMs: number;
    hasPersistentSaltSecret: boolean;
    player: PlayerProfile | null;
  }>('/api/zklogin/session', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setInMemoryZkLoginToken(res.sessionToken);
  if (res.appSessionToken) {
    setInMemorySessionToken(res.appSessionToken);
  }
  return res;
}

export async function fetchCurrentZkLoginSession(): Promise<
  ZkLoginSessionState & {
    sessionToken?: string;
    appSessionToken?: string | null;
    player?: PlayerProfile | null;
  }
> {
  const res = await apiFetch<
    ZkLoginSessionState & {
      sessionToken?: string;
      appSessionToken?: string | null;
      player?: PlayerProfile | null;
    }
  >('/api/zklogin/me');
  if (res.authenticated && res.sessionToken) {
    setInMemoryZkLoginToken(res.sessionToken);
  } else if (!res.authenticated) {
    setInMemoryZkLoginToken(null);
  }
  if (res.authenticated && res.appSessionToken) {
    setInMemorySessionToken(res.appSessionToken);
  }
  return res;
}

export async function logoutZkLoginSession(): Promise<void> {
  try {
    await apiFetch('/api/zklogin/logout', { method: 'POST' });
  } finally {
    setInMemoryZkLoginToken(null);
  }
}

export async function requestZkLoginProof(payload: {
  jwt: string;
  extendedEphemeralPublicKey: string;
  maxEpoch: number;
  jwtRandomness: string;
  salt: string;
}): Promise<unknown> {
  return apiFetch('/api/sui/zklogin/prove', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function requestSponsoredTransaction(payload: {
  transactionKindBytes: string;
  jwt?: string;
}): Promise<{
  mode: 'wallet' | 'enoki';
  bytes: string;
  digest: string | null;
  sponsorSignature: string | null;
  sponsorAddress: string | null;
}> {
  return apiFetch('/api/sui/sponsor', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function executeSponsoredTransaction(payload: {
  digest: string;
  signature: string;
}): Promise<{ digest: string }> {
  return apiFetch('/api/sui/sponsor/execute', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchSuiStatus(): Promise<SuiNetworkStatus> {
  return apiFetch<SuiNetworkStatus>('/api/sui/status');
}

export async function fetchOnChainLeaderboard(
  scope: LeaderboardScope = 'all_time',
  playerAddress?: string | null,
): Promise<OnChainLeaderboardResponse> {
  const params = new URLSearchParams({ scope });
  if (playerAddress) {
    params.set('player', playerAddress);
  }
  return apiFetch<OnChainLeaderboardResponse>(
    `/api/sui/leaderboard?${params.toString()}`,
  );
}

export async function fetchOnChainProfile(address?: string): Promise<{
  address: string;
  exists: boolean;
  profile: OnChainPlayerProfile | null;
}> {
  const path = address
    ? `/api/sui/profile/${encodeURIComponent(address)}`
    : '/api/sui/profile';
  return apiFetch(path);
}

export async function fetchOnChainChallenges(playerAddress?: string | null): Promise<{
  challenges: OnChainChallengeDetail[];
}> {
  const qs = playerAddress
    ? `?player=${encodeURIComponent(playerAddress)}`
    : '';
  return apiFetch(`/api/sui/challenges${qs}`);
}

export async function fetchOnChainChallengeDetail(challengeId: string): Promise<{
  challenge: OnChainChallengeDetail;
}> {
  return apiFetch(`/api/sui/challenges/${encodeURIComponent(challengeId)}`);
}

export async function prepareOnChainChallenge(): Promise<{
  questionIds: string[];
  bankVersion: string;
  questionIdsDigestHex: string;
}> {
  return apiFetch('/api/sui/challenges/prepare', { method: 'POST' });
}

export async function scheduleOnChainChallenge(
  challengeId: string,
  scheduledAt: string,
): Promise<{ challenge: OnChainChallengeDetail }> {
  return apiFetch<{ challenge: OnChainChallengeDetail }>(
    `/api/sui/challenges/${encodeURIComponent(challengeId)}/schedule`,
    {
      method: 'POST',
      body: JSON.stringify({ scheduledAt }),
    },
  );
}

export async function attestDiscordLink(): Promise<DiscordLinkAttestationPayload> {
  return apiFetch<DiscordLinkAttestationPayload>(
    '/api/sui/discord-link/attest',
    { method: 'POST' },
  );
}

export async function fetchPendingRoundAttestation(roundId: string): Promise<{
  roundId: string;
  onChainStatus: OnChainRecordStatus;
  attestation: AnyRoundAttestation | null;
}> {
  return apiFetch(
    `/api/sui/rounds/${encodeURIComponent(roundId)}/attestation`,
  );
}

export async function updateRoundOnChainStatus(
  roundId: string,
  status: 'recording' | 'delayed' | 'failed',
  error?: string | null,
): Promise<{
  roundId: string;
  onChainStatus: OnChainRecordStatus;
  onChainError: string | null;
}> {
  return apiFetch(`/api/sui/rounds/${encodeURIComponent(roundId)}/status`, {
    method: 'POST',
    body: JSON.stringify({ status, error: error ?? null }),
  });
}

export async function confirmRoundOnChain(
  roundId: string,
  txDigest: string,
): Promise<{
  confirmed: boolean;
  roundId: string;
  txDigest: string;
  game: PersistedGameDetail | null;
  player: PlayerProfile | null;
}> {
  return apiFetch(`/api/sui/rounds/${encodeURIComponent(roundId)}/confirm`, {
    method: 'POST',
    body: JSON.stringify({ txDigest }),
  });
}
