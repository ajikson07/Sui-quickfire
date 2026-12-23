import { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import {
  ApiError,
  attributeInvite,
  completeAuthenticatedRound,
  completeChallengeRound,
  confirmRoundOnChain,
  createZkLoginSession,
  exchangeDiscordAuthCode,
  fetchCurrentSession,
  fetchCurrentZkLoginSession,
  fetchInvitePreview,
  fetchMyInvite,
  fetchOnChainProfile,
  fetchPendingRoundAttestation,
  fetchPlayerHistory,
  fetchVerifierHealth,
  getDiscordAuthorizeUrl,
  getZkLoginAuthorizeUrl,
  getZkLoginStatus,
  issueVerifierRound,
  logoutSession,
  logoutZkLoginSession,
  startAuthenticatedRound,
  startChallengeRound,
  unlinkDiscordAccount,
  updatePlayerProfile,
  updateRoundOnChainStatus,
  verifyVerifierRound,
} from './api/client';
import { ChallengesScreen } from './components/ChallengesScreen';
import { DiscordEntryGate } from './components/DiscordEntryGate';
import { GameplayArena } from './components/GameplayArena';
import { HistoryScreen } from './components/HistoryScreen';
import { HomeScreen } from './components/HomeScreen';
import { HowToPlayScreen } from './components/HowToPlayScreen';
import { LeaderboardScreen } from './components/LeaderboardScreen';
import { ProfileScreen, type ProfileTab } from './components/ProfileScreen';
import {
  type OnChainTxState,
  type ResultProvenance,
  ResultsScreen,
  type RoundSaveStatus,
} from './components/ResultsScreen';
import { TopBar } from './components/TopBar';
import { localHistoryRepository } from './storage/historyStorage';
import { localSeenQuestionsRepository } from './storage/seenQuestionsStorage';
import { shortenSuiAddress } from './sui/constants';
import {
  buildCreateProfileTx,
  buildSubmitChallengeScoreTx,
  buildSubmitVerifiedRoundTx,
  buildUpdateProfilePreferencesTx,
} from './sui/transactions';
import {
  attachVerifiedZkLoginCredentials,
  checkEphemeralSigningReadiness,
  clearZkLoginClientCredentials,
  executeZkLoginTransaction,
  getPendingZkLoginMaxEpoch,
  getTestnetSuiBalanceMist,
  hasActiveEphemeralSigningSession,
  prepareEphemeralZkLoginAuth,
} from './sui/zkloginClient';
import type {
  AnyRoundAttestation,
  AvatarPresetId,
  ChallengeScoreAttestationPayload,
  GameView,
  InvitePreview,
  OnChainPlayerProfile,
  PersistedGameSummary,
  PlayerInviteSummary,
  PlayerProfile,
  PresentedQuestion,
  RoundAnswerSubmission,
  RoundAttestationPayload,
  RoundMode,
  RoundResult,
  StoredGameSummary,
  VerifierRoundQuestion,
  ZkLoginSessionState,
} from './types/game';
import { soundFx } from './utils/audio';
import {
  formatCountdownDuration,
  getMatchReminders,
  type MatchReminder,
  REMINDER_LEAD_MS,
  REMINDERS_CHANGED_EVENT,
  updateMatchReminder,
} from './utils/challengeSchedule';
import { buildInviteUrl } from './utils/share';

const PENDING_CHALLENGE_STORAGE_KEY = 'sq_pending_challenge_id';
const PENDING_INVITE_STORAGE_KEY = 'sq_pending_invite_code';
const PENDING_ATTESTATIONS_STORAGE_KEY = 'sq_pending_challenge_attestations_v1';
const PENDING_CHALLENGE_SUBMIT_KEY = 'sq_pending_challenge_submit_id';
const DISCORD_ENTRY_STORAGE_KEY = 'sq_discord_entry_required';

function detectDiscordEntryFromBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const fromParam = (
      params.get('from') ??
      params.get('source') ??
      params.get('entry') ??
      ''
    )
      .trim()
      .toLowerCase();
    const discordParam = (
      params.get('discord') ??
      params.get('discord_required') ??
      ''
    )
      .trim()
      .toLowerCase();

    let fromReferrer = false;
    if (document.referrer) {
      try {
        const refHost = new URL(document.referrer).hostname.toLowerCase();
        fromReferrer =
          refHost === 'discord.com' ||
          refHost.endsWith('.discord.com') ||
          refHost === 'discordapp.com' ||
          refHost.endsWith('.discordapp.com');
      } catch {
        fromReferrer = false;
      }
    }

    const matchedNow =
      fromParam === 'discord' ||
      discordParam === 'required' ||
      discordParam === '1' ||
      discordParam === 'true' ||
      fromReferrer;

    if (matchedNow) {
      window.sessionStorage.setItem(DISCORD_ENTRY_STORAGE_KEY, '1');
      return true;
    }

    return window.sessionStorage.getItem(DISCORD_ENTRY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function loadStoredPendingAttestations(): Record<
  string,
  ChallengeScoreAttestationPayload
> {
  if (typeof window === 'undefined') return {};
  try {
    const raw =
      window.sessionStorage.getItem(PENDING_ATTESTATIONS_STORAGE_KEY) ??
      window.localStorage.getItem(PENDING_ATTESTATIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, ChallengeScoreAttestationPayload>)
      : {};
  } catch {
    return {};
  }
}

function persistStoredPendingAttestations(
  next: Record<string, ChallengeScoreAttestationPayload>,
): void {
  if (typeof window === 'undefined') return;
  const keys = Object.keys(next);
  const serialized = keys.length > 0 ? JSON.stringify(next) : null;
  for (const store of [window.sessionStorage, window.localStorage]) {
    try {
      if (!serialized) {
        store.removeItem(PENDING_ATTESTATIONS_STORAGE_KEY);
      } else {
        store.setItem(PENDING_ATTESTATIONS_STORAGE_KEY, serialized);
      }
    } catch {
      // Ignore storage restrictions
    }
  }
}

function extractInviteCodeFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const code = params.get('invite')?.trim();
  return code && /^[a-zA-Z0-9_-]{4,32}$/.test(code) ? code : null;
}

function extractChallengeIdFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('challenge');
  if (fromQuery && fromQuery.trim().length > 0) {
    return fromQuery.trim();
  }
  const pathMatch = window.location.pathname.match(/^\/challenge\/([^/?#]+)\/?$/i);
  if (pathMatch && pathMatch[1]) {
    try {
      return decodeURIComponent(pathMatch[1]).trim();
    } catch {
      return pathMatch[1].trim();
    }
  }
  return null;
}

function syncChallengeUrl(challengeId: string | null): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (url.pathname.toLowerCase().startsWith('/challenge/')) {
    url.pathname = '/';
  }
  if (challengeId) {
    url.searchParams.set('challenge', challengeId);
  } else {
    url.searchParams.delete('challenge');
  }
  const nextRelative = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState({}, document.title, nextRelative);
}

function isAllowedPostMessageOrigin(origin: string): boolean {
  if (!origin) return false;
  if (origin === window.location.origin) return true;
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'https:' &&
        (parsed.hostname === 'suiquickfire.xyz' ||
          parsed.hostname === 'www.suiquickfire.xyz' ||
          parsed.hostname.endsWith('.run.app') ||
          parsed.hostname.endsWith('.ai.studio') ||
          parsed.hostname === 'ai.studio')) ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

export default function App() {
  const [view, setView] = useState<GameView>(() =>
    extractChallengeIdFromLocation() ? 'CHALLENGES' : 'HOME',
  );
  const [profileTab, setProfileTab] = useState<ProfileTab>('overview');
  const [profileTabNonce, setProfileTabNonce] = useState(0);
  const [roundKey, setRoundKey] = useState(0);
  const [questionBankCount, setQuestionBankCount] = useState<number>(340);

  // Active Gameplay State
  const [activeQuestions, setActiveQuestions] = useState<
    Array<VerifierRoundQuestion | PresentedQuestion>
  >([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeRoundToken, setActiveRoundToken] = useState<string | null>(null);
  const [activeRoundMode, setActiveRoundMode] =
    useState<RoundMode>('solo_practice');
  const [roundStartedAt, setRoundStartedAt] = useState<string>('');

  // Results & Provenance State
  const [latestResult, setLatestResult] = useState<RoundResult | null>(null);
  const [resultProvenance, setResultProvenance] =
    useState<ResultProvenance>('guest_verifier');
  const [saveStatus, setSaveStatus] = useState<RoundSaveStatus>('guest_local');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingAttestation, setPendingAttestation] =
    useState<AnyRoundAttestation | null>(null);
  const [onChainTxState, setOnChainTxState] = useState<OnChainTxState>({
    status: 'idle',
    digest: null,
    error: null,
  });
  const [retryingRoundId, setRetryingRoundId] = useState<string | null>(null);

  const [guestHistory, setGuestHistory] = useState<StoredGameSummary[]>(() =>
    localHistoryRepository.getHistory(),
  );
  const [isMuted, setIsMuted] = useState<boolean>(() => soundFx.isMuted());

  // Unified Player identity & backend persistence state (zkLogin and/or Discord)
  const [player, setPlayer] = useState<PlayerProfile | null>(null);
  const [persistedGames, setPersistedGames] = useState<PersistedGameSummary[]>(
    [],
  );
  const [playerInvite, setPlayerInvite] = useState<PlayerInviteSummary | null>(
    null,
  );
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(
    null,
  );
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isStartingGame, setIsStartingGame] = useState(false);
  const [isConnectingDiscord, setIsConnectingDiscord] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [discordEntryRequired] = useState<boolean>(() =>
    detectDiscordEntryFromBrowser(),
  );
  const [discordGateNotice, setDiscordGateNotice] = useState<string | null>(
    null,
  );

  // Google zkLogin & Sui Testnet State
  const [zkLogin, setZkLogin] = useState<ZkLoginSessionState>({
    authenticated: false,
    suiAddress: null,
    maxEpoch: null,
    expiresAtMs: null,
  });
  const [zkProverConfigured, setZkProverConfigured] = useState(false);
  const [gasSponsorEnabled, setGasSponsorEnabled] = useState(false);
  const [onChainProfile, setOnChainProfile] =
    useState<OnChainPlayerProfile | null>(null);
  const [isConnectingZkLogin, setIsConnectingZkLogin] = useState(false);
  const [onChainRefreshNonce, setOnChainRefreshNonce] = useState(0);
  const [pendingOnChainAttestations, setPendingOnChainAttestations] = useState<
    Record<string, ChallengeScoreAttestationPayload>
  >(() => loadStoredPendingAttestations());

  // Challenges state
  const [selectedChallengeId, setSelectedChallengeId] = useState<string | null>(
    () => extractChallengeIdFromLocation(),
  );
  const [activeChallengeId, setActiveChallengeId] = useState<string | null>(
    null,
  );
  const [isStartingChallenge, setIsStartingChallenge] = useState(false);
  const [matchReminderAlert, setMatchReminderAlert] = useState<{
    reminder: MatchReminder;
    phase: 'soon' | 'open';
    nowMs: number;
  } | null>(null);
  const [challengeActionError, setChallengeActionError] = useState<
    string | null
  >(null);

  // Network-drop retry recovery states
  const [pendingSoloRetry, setPendingSoloRetry] = useState<{
    sessionId: string;
    answers: RoundAnswerSubmission[];
  } | null>(null);
  const [pendingVerifierRetry, setPendingVerifierRetry] = useState<{
    roundToken: string;
    mode: RoundMode;
    playerAddress: string | null;
    challengeId: string | null;
    startedAt: string;
    answers: RoundAnswerSubmission[];
  } | null>(null);
  const [isRetryingSoloSave, setIsRetryingSoloSave] = useState(false);

  const [pendingChallengeRetry, setPendingChallengeRetry] = useState<{
    challengeId: string;
    sessionId: string;
    answers: RoundAnswerSubmission[];
  } | null>(null);
  const [isRetryingChallengeSave, setIsRetryingChallengeSave] = useState(false);
  const [challengeRefreshNonce, setChallengeRefreshNonce] = useState(0);

  const popupMonitorRef = useRef<number | null>(null);
  const zkPopupMonitorRef = useRef<number | null>(null);
  const pendingZkMaxEpochRef = useRef<number | undefined>(undefined);
  const pendingAutoRecordRoundIdRef = useRef<string | null>(null);
  const inFlightRecordRoundsRef = useRef<Set<string>>(new Set());
  const submitRoundOnChainRef = useRef<
    ((
      roundId: string,
      attestation?: AnyRoundAttestation | null,
      options?: {
        syncResultsBanner?: boolean;
        reauthorizeOnMissingCredentials?: boolean;
        overrideAddress?: string | null;
      },
    ) => Promise<void>) | null
  >(null);

  const guestStats = localHistoryRepository.getStats(guestHistory);

  const clearPopupMonitor = useCallback(() => {
    if (popupMonitorRef.current !== null) {
      window.clearInterval(popupMonitorRef.current);
      popupMonitorRef.current = null;
    }
  }, []);

  const clearZkPopupMonitor = useCallback(() => {
    if (zkPopupMonitorRef.current !== null) {
      window.clearInterval(zkPopupMonitorRef.current);
      zkPopupMonitorRef.current = null;
    }
  }, []);

  const refreshOnChainProfile = useCallback(
    async (overrideAddress?: string | null): Promise<OnChainPlayerProfile | null> => {
      const targetAddr = overrideAddress ?? zkLogin.suiAddress;
      if (!targetAddr) {
        setOnChainProfile(null);
        return null;
      }
      try {
        const res = await fetchOnChainProfile(targetAddr);
        setOnChainProfile(res.profile);
        if (res.profile) {
          const onChainHasCustomName =
            Boolean(res.profile.displayName?.trim()) &&
            !res.profile.displayName.trim().startsWith('Sui 0x') &&
            res.profile.displayName.trim().toLowerCase() !== 'sui player';
          const onChainHasCustomPreset =
            res.profile.avatarPreset !== 'sui_droplet';
          if (onChainHasCustomName || onChainHasCustomPreset) {
            fetchCurrentZkLoginSession()
              .then((zk) => {
                if (zk.authenticated && zk.player) {
                  const hydratedPlayer = zk.player;
                  setPlayer((prev) => {
                    if (!prev) return hydratedPlayer;
                    if (
                      prev.customDisplayName !== hydratedPlayer.customDisplayName ||
                      prev.customAvatarPreset !== hydratedPlayer.customAvatarPreset ||
                      prev.effectiveDisplayName !== hydratedPlayer.effectiveDisplayName
                    ) {
                      return hydratedPlayer;
                    }
                    return prev;
                  });
                }
              })
              .catch(() => {});
          }
        }
        return res.profile;
      } catch {
        return null;
      }
    },
    [zkLogin.suiAddress],
  );

  const restorePendingChallengeDestination = useCallback(() => {
    try {
      const pendingId =
        window.sessionStorage.getItem(PENDING_CHALLENGE_STORAGE_KEY) ??
        window.localStorage.getItem(PENDING_CHALLENGE_STORAGE_KEY);
      if (pendingId) {
        window.sessionStorage.removeItem(PENDING_CHALLENGE_STORAGE_KEY);
        window.localStorage.removeItem(PENDING_CHALLENGE_STORAGE_KEY);
        setSelectedChallengeId(pendingId);
        setView('CHALLENGES');
        syncChallengeUrl(pendingId);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const loadAuthenticatedState = useCallback(
    async (profile: PlayerProfile, _offerPrompt = false) => {
      setPlayer(profile);
      setIsLoadingHistory(true);
      try {
        try {
          const pendingInvite = window.sessionStorage.getItem(
            PENDING_INVITE_STORAGE_KEY,
          );
          if (pendingInvite) {
            window.sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
            await attributeInvite(pendingInvite).catch(() => {});
          }
        } catch {
          // Ignore storage or attribution error
        }

        const [historyRes, inviteRes] = await Promise.all([
          fetchPlayerHistory(),
          fetchMyInvite().catch(() => null),
        ]);
        setPersistedGames(historyRes.games);
        setPlayer(historyRes.player);
        if (inviteRes?.invite) {
          setPlayerInvite(inviteRes.invite);
        }
      } catch {
        // Keep current profile even if history refresh hits a transient failure
      } finally {
        setIsLoadingHistory(false);
      }
    },
    [],
  );

  const submitChallengeAttestationRef = useRef<
    ((
      challengeId: string,
      attestation: ChallengeScoreAttestationPayload,
      overrideAddress?: string | null,
    ) => Promise<string | null>) | null
  >(null);

  const finalizeZkLoginOAuth = useCallback(
    async (idToken: string, state?: string) => {
      clearZkPopupMonitor();
      setAuthError(null);
      setIsConnectingZkLogin(true);
      try {
        const session = await createZkLoginSession({
          idToken,
          state,
          maxEpoch: pendingZkMaxEpochRef.current ?? getPendingZkLoginMaxEpoch(),
        });
        attachVerifiedZkLoginCredentials({
          jwt: idToken,
          userSalt: session.userSalt,
          suiAddress: session.suiAddress,
        });
        setZkLogin({
          authenticated: true,
          suiAddress: session.suiAddress,
          maxEpoch: session.maxEpoch,
          expiresAtMs: session.expiresAtMs,
        });
        void refreshOnChainProfile(session.suiAddress);
        if (session.player) {
          await loadAuthenticatedState(session.player, true);
        }
        restorePendingChallengeDestination();

        if (pendingAutoRecordRoundIdRef.current) {
          const pendingRoundId = pendingAutoRecordRoundIdRef.current;
          pendingAutoRecordRoundIdRef.current = null;
          void submitRoundOnChainRef.current?.(pendingRoundId, undefined, {
            syncResultsBanner: true,
            overrideAddress: session.suiAddress,
          });
        }

        let pendingChallengeSubmitId: string | null = null;
        try {
          pendingChallengeSubmitId =
            window.sessionStorage.getItem(PENDING_CHALLENGE_SUBMIT_KEY) ??
            window.localStorage.getItem(PENDING_CHALLENGE_SUBMIT_KEY);
          window.sessionStorage.removeItem(PENDING_CHALLENGE_SUBMIT_KEY);
          window.localStorage.removeItem(PENDING_CHALLENGE_SUBMIT_KEY);
        } catch {
          pendingChallengeSubmitId = null;
        }
        if (pendingChallengeSubmitId) {
          const stored = loadStoredPendingAttestations();
          const attestationToSubmit = stored[pendingChallengeSubmitId];
          if (attestationToSubmit) {
            setSelectedChallengeId(pendingChallengeSubmitId);
            setView('CHALLENGES');
            syncChallengeUrl(pendingChallengeSubmitId);
            setChallengeActionError(null);
            try {
              await submitChallengeAttestationRef.current?.(
                pendingChallengeSubmitId,
                attestationToSubmit,
                session.suiAddress,
              );
            } catch (txErr) {
              setChallengeActionError(
                txErr instanceof Error
                  ? `Score verified (${Math.round(attestationToSubmit.payload.score / 10)}/100), but on-chain submission failed: ${txErr.message}`
                  : 'Score verified, but on-chain submission needs retry.',
              );
            }
          }
        }
      } catch (err) {
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Failed to finalize zkLogin session.',
        );
      } finally {
        setIsConnectingZkLogin(false);
      }
    },
    [
      clearZkPopupMonitor,
      loadAuthenticatedState,
      refreshOnChainProfile,
      restorePendingChallengeDestination,
    ],
  );

  // Initial session hydration (Discord + zkLogin + Verifier metadata)
  useEffect(() => {
    let active = true;

    const bootstrap = async () => {
      const params = new URLSearchParams(window.location.search);
      const fallbackCode = params.get('discord_code');
      const fallbackError = params.get('discord_error');

      const rawHash = window.location.hash.startsWith('#')
        ? window.location.hash.slice(1)
        : window.location.hash;
      const hashParams = new URLSearchParams(rawHash);
      const hashZkIdToken = hashParams.get('zklogin_id_token');
      const hashZkState = hashParams.get('zklogin_state') ?? undefined;
      const hashZkError = hashParams.get('zklogin_error');

      if (hashZkIdToken || hashZkError || hashZkState) {
        hashParams.delete('zklogin_id_token');
        hashParams.delete('zklogin_state');
        hashParams.delete('zklogin_error');
        const nextHash = hashParams.toString();
        const cleanHashUrl = `${window.location.pathname}${window.location.search}${nextHash ? `#${nextHash}` : ''}`;
        window.history.replaceState({}, document.title, cleanHashUrl);
      }

      const challengeFromUrl = extractChallengeIdFromLocation();
      const inviteFromUrl = extractInviteCodeFromLocation();

      if (inviteFromUrl) {
        try {
          window.sessionStorage.setItem(
            PENDING_INVITE_STORAGE_KEY,
            inviteFromUrl,
          );
        } catch {
          // Ignore storage errors
        }
        fetchInvitePreview(inviteFromUrl)
          .then((preview) => {
            if (active) setInvitePreview(preview);
          })
          .catch(() => {});
      }

      if (challengeFromUrl && active) {
        setSelectedChallengeId(challengeFromUrl);
        setView('CHALLENGES');
        if (window.location.pathname.toLowerCase().startsWith('/challenge/')) {
          syncChallengeUrl(challengeFromUrl);
        }
      }

      if (fallbackCode || fallbackError) {
        params.delete('discord_code');
        params.delete('discord_error');
        const nextSearch = params.toString();
        const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState({}, document.title, cleanUrl);
      }

      if (fallbackError && active) {
        setAuthError(fallbackError);
      }
      if (hashZkError && active) {
        setAuthError(hashZkError);
      }

      fetchVerifierHealth()
        .then((health) => {
          if (active && health.activeApprovedCount > 0) {
            setQuestionBankCount(health.activeApprovedCount);
          }
        })
        .catch(() => {});

      getZkLoginStatus()
        .then((zkStatus) => {
          if (active) {
            setZkProverConfigured(zkStatus.proverConfigured);
            setGasSponsorEnabled(Boolean(zkStatus.gasSponsorship?.enabled));
          }
        })
        .catch(() => {});

      if (hashZkIdToken && active) {
        await finalizeZkLoginOAuth(hashZkIdToken, hashZkState);
        return;
      }

      let zkHydratedPlayer: PlayerProfile | null = null;
      try {
        const zkSession = await fetchCurrentZkLoginSession();
        if (active) {
          setZkLogin(zkSession);
          if (zkSession.authenticated && zkSession.suiAddress) {
            void refreshOnChainProfile(zkSession.suiAddress);
          }
          if (zkSession.authenticated && zkSession.player) {
            zkHydratedPlayer = zkSession.player;
            await loadAuthenticatedState(zkSession.player, false);
          }
        }
      } catch {
        // Ignore zkLogin hydration error
      }

      if (fallbackCode) {
        try {
          const exchanged = await exchangeDiscordAuthCode(fallbackCode);
          if (active && exchanged.authenticated && exchanged.player) {
            await loadAuthenticatedState(exchanged.player, true);
            restorePendingChallengeDestination();
          }
          return;
        } catch (err) {
          if (active) {
            setAuthError(
              err instanceof Error
                ? err.message
                : 'Unable to complete Discord authentication.',
            );
          }
        }
      }

      if (!zkHydratedPlayer) {
        try {
          const session = await fetchCurrentSession();
          if (active && session.authenticated && session.player) {
            await loadAuthenticatedState(session.player, false);
          }
        } catch {
          // Stay gracefully in Guest Mode when unauthenticated or offline
        }
      }
    };

    void bootstrap();
    return () => {
      active = false;
      clearPopupMonitor();
      clearZkPopupMonitor();
    };
  }, [
    clearPopupMonitor,
    clearZkPopupMonitor,
    finalizeZkLoginOAuth,
    loadAuthenticatedState,
    refreshOnChainProfile,
    restorePendingChallengeDestination,
  ]);

  // Listen for OAuth completion postMessages & BroadcastChannel (Discord + Google zkLogin)
  useEffect(() => {
    const processOAuthPayload = async (
      data:
        | {
            type?: string;
            authCode?: string;
            idToken?: string;
            state?: string;
            message?: string;
          }
        | undefined,
    ) => {
      if (!data || typeof data.type !== 'string') return;

      if (data.type === 'DISCORD_OAUTH_SUCCESS' && data.authCode) {
        clearPopupMonitor();
        setAuthError(null);
        setIsConnectingDiscord(true);
        try {
          const exchanged = await exchangeDiscordAuthCode(data.authCode);
          if (exchanged.authenticated && exchanged.player) {
            await loadAuthenticatedState(exchanged.player, true);
            restorePendingChallengeDestination();
          }
        } catch (err) {
          setAuthError(
            err instanceof Error
              ? err.message
              : 'Failed to finalize Discord session.',
          );
        } finally {
          setIsConnectingDiscord(false);
        }
      } else if (data.type === 'DISCORD_OAUTH_ERROR') {
        clearPopupMonitor();
        setIsConnectingDiscord(false);
        setAuthError(
          data.message || 'Discord authentication was not completed.',
        );
      } else if (data.type === 'GOOGLE_ZKLOGIN_OAUTH_SUCCESS' && data.idToken) {
        await finalizeZkLoginOAuth(data.idToken, data.state);
      } else if (data.type === 'GOOGLE_ZKLOGIN_OAUTH_ERROR') {
        clearZkPopupMonitor();
        setIsConnectingZkLogin(false);
        setAuthError(
          data.message || 'zkLogin sign-in was not completed.',
        );
      }
    };

    const handleMessage = (event: MessageEvent) => {
      if (!isAllowedPostMessageOrigin(event.origin)) return;
      void processOAuthPayload(event.data);
    };

    window.addEventListener('message', handleMessage);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel === 'function') {
      try {
        channel = new BroadcastChannel('sui_quickfire_zklogin_oauth');
        channel.onmessage = (event) => {
          void processOAuthPayload(event.data);
        };
      } catch {
        channel = null;
      }
    }

    return () => {
      window.removeEventListener('message', handleMessage);
      channel?.close();
    };
  }, [
    clearPopupMonitor,
    clearZkPopupMonitor,
    finalizeZkLoginOAuth,
    loadAuthenticatedState,
    restorePendingChallengeDestination,
  ]);

  const hasZkLoginSession = Boolean(zkLogin.authenticated && zkLogin.suiAddress);
  const hasDiscordLinked = Boolean(player?.discordLinked && player?.discordUserId);
  const isDiscordEntryBlocked =
    discordEntryRequired && !(hasZkLoginSession && hasDiscordLinked);

  const focusDiscordEntryGate = useCallback(() => {
    setDiscordGateNotice(
      'Because you arrived from Discord, connect both your zkLogin account and your Discord account above before playing or joining challenges.',
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!isDiscordEntryBlocked) {
      setDiscordGateNotice(null);
    }
  }, [isDiscordEntryBlocked]);

  const handleConnectDiscord = useCallback(
    async (pendingChallengeId?: string) => {
      if (!zkLogin.authenticated || !zkLogin.suiAddress) {
        setAuthError('Sign in with zkLogin first before connecting Discord.');
        setDiscordGateNotice('Complete Step 1 (zkLogin) before connecting Discord.');
        return;
      }

      setAuthError(null);
      setDiscordGateNotice(null);
      setIsConnectingDiscord(true);
      clearPopupMonitor();

      const explicitChallengeId =
        typeof pendingChallengeId === 'string' &&
        pendingChallengeId.trim().length > 0
          ? pendingChallengeId.trim()
          : selectedChallengeId && view === 'CHALLENGES'
            ? selectedChallengeId
            : null;

      try {
        if (explicitChallengeId) {
          window.sessionStorage.setItem(
            PENDING_CHALLENGE_STORAGE_KEY,
            explicitChallengeId,
          );
          window.localStorage.setItem(
            PENDING_CHALLENGE_STORAGE_KEY,
            explicitChallengeId,
          );
        } else {
          window.sessionStorage.removeItem(PENDING_CHALLENGE_STORAGE_KEY);
          window.localStorage.removeItem(PENDING_CHALLENGE_STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors
      }

      try {
        const { url } = await getDiscordAuthorizeUrl(window.location.origin);
        const authWindow = window.open(
          url,
          'sui_quickfire_discord_oauth',
          'width=540,height=740,noopener=no',
        );

        if (!authWindow) {
          // Mobile browsers that block pop-ups redirect back cleanly via ?discord_code=...
          window.location.assign(url);
          return;
        }

        popupMonitorRef.current = window.setInterval(() => {
          if (authWindow.closed) {
            clearPopupMonitor();
            setIsConnectingDiscord(false);
          }
        }, 450);
      } catch (err) {
        setIsConnectingDiscord(false);
        if (err instanceof ApiError && err.code === 'DISCORD_NOT_CONFIGURED') {
          setAuthError(
            'Discord OAuth2 credentials (DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET) are not configured on this server yet. You can continue playing in Guest Mode.',
          );
        } else {
          setAuthError(
            err instanceof Error
              ? err.message
              : 'Unable to start Discord authentication.',
          );
        }
      }
    },
    [
      clearPopupMonitor,
      selectedChallengeId,
      view,
      zkLogin.authenticated,
      zkLogin.suiAddress,
    ],
  );

  const handleTriggerConnectDiscord = useCallback(() => {
    void handleConnectDiscord();
  }, [handleConnectDiscord]);

  const handleConnectZkLogin = useCallback(async () => {
    setAuthError(null);
    setIsConnectingZkLogin(true);
    clearZkPopupMonitor();

    try {
      const { nonce, maxEpoch } = await prepareEphemeralZkLoginAuth();
      pendingZkMaxEpochRef.current = maxEpoch;
      const { url } = await getZkLoginAuthorizeUrl({
        nonce,
        redirectOrigin: window.location.origin,
      });
      const authWindow = window.open(
        url,
        'sui_quickfire_zklogin_oauth',
        'width=520,height=720,noopener=no',
      );

      if (!authWindow) {
        // Mobile browsers blocking pop-ups fall back cleanly to same-tab redirect & hash callback
        window.location.assign(url);
        return;
      }

      zkPopupMonitorRef.current = window.setInterval(() => {
        if (authWindow.closed) {
          clearZkPopupMonitor();
          setIsConnectingZkLogin(false);
        }
      }, 450);
    } catch (err) {
      setIsConnectingZkLogin(false);
      if (err instanceof ApiError && err.code === 'GOOGLE_OAUTH_NOT_CONFIGURED') {
        setAuthError(
          'zkLogin is not configured on this server yet. Guest mode remains available.',
        );
      } else {
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Unable to start zkLogin sign-in.',
        );
      }
    }
  }, [clearZkPopupMonitor]);

  const handleLogoutZkLogin = useCallback(async () => {
    await logoutZkLoginSession();
    clearZkLoginClientCredentials();
    setZkLogin({
      authenticated: false,
      suiAddress: null,
      maxEpoch: null,
      expiresAtMs: null,
    });
    setOnChainProfile(null);
    setPendingAttestation(null);
    setPendingOnChainAttestations({});
    persistStoredPendingAttestations({});
    if (!player?.discordLinked) {
      await logoutSession().catch(() => {});
      setPlayer(null);
      setPersistedGames([]);
      setPlayerInvite(null);
      if (view === 'PROFILE') {
        setView('HOME');
      }
    } else if (view === 'PROFILE' && !player) {
      setView('HOME');
    }
  }, [player, view]);

  const handleLogout = useCallback(async () => {
    await logoutSession();
    setPlayer(null);
    setPersistedGames([]);
    setPlayerInvite(null);
    setActiveSessionId(null);
    setActiveChallengeId(null);
    setPendingSoloRetry(null);
    setPendingChallengeRetry(null);
    if (view === 'PROFILE' && !zkLogin.authenticated) {
      setView('HOME');
    }
  }, [view, zkLogin.authenticated]);

  const handleDisconnectDiscord = useCallback(async () => {
    if (zkLogin.authenticated && player?.zkLoginLinked) {
      const { player: updated } = await unlinkDiscordAccount();
      setPlayer(updated);
      fetchPlayerHistory()
        .then((h) => {
          setPersistedGames(h.games);
          setPlayer(h.player);
        })
        .catch(() => {});
      return;
    }
    await handleLogout();
  }, [handleLogout, player?.zkLoginLinked, zkLogin.authenticated]);

  const syncPreferencesToSuiChain = useCallback(
    async (
      targetPlayer: PlayerProfile,
      options?: { createIfMissing?: boolean },
    ): Promise<{
      status: 'synced' | 'skipped' | 'failed';
      digest?: string;
      error?: string;
    }> => {
      if (!zkLogin.authenticated || !zkLogin.suiAddress) {
        return { status: 'skipped' };
      }
      if (!zkProverConfigured) {
        return {
          status: 'skipped',
          error: 'On-chain zkLogin signing is not configured.',
        };
      }
      const targetAddress = zkLogin.suiAddress;
      const currentOnChain =
        onChainProfile?.owner.toLowerCase() === targetAddress.toLowerCase()
          ? onChainProfile
          : await refreshOnChainProfile(targetAddress);

      if (
        currentOnChain?.profileId &&
        currentOnChain.displayName === targetPlayer.effectiveDisplayName &&
        currentOnChain.avatarPreset === targetPlayer.customAvatarPreset
      ) {
        return { status: 'synced' };
      }

      const readiness = await checkEphemeralSigningReadiness(targetAddress);
      if (!readiness.ready) {
        return { status: 'skipped', error: readiness.message };
      }

      if (!gasSponsorEnabled) {
        try {
          const balance = await getTestnetSuiBalanceMist(targetAddress);
          if (balance === 0n) {
            return {
              status: 'skipped',
              error: 'Unable to sync on-chain right now.',
            };
          }
        } catch {
          // Proceed if balance pre-check RPC glitches transiently
        }
      }

      try {
        if (!currentOnChain?.profileId) {
          if (!options?.createIfMissing) {
            return { status: 'skipped' };
          }
          const createTx = buildCreateProfileTx({
            displayName: targetPlayer.effectiveDisplayName,
            avatarPreset: targetPlayer.customAvatarPreset,
          });
          const { digest } = await executeZkLoginTransaction({
            tx: createTx,
            senderAddress: targetAddress,
          });
          await refreshOnChainProfile(targetAddress);
          setOnChainRefreshNonce((prev) => prev + 1);
          return { status: 'synced', digest };
        }

        const tx = buildUpdateProfilePreferencesTx({
          profileId: currentOnChain.profileId,
          displayName: targetPlayer.effectiveDisplayName,
          avatarPreset: targetPlayer.customAvatarPreset,
        });
        const { digest } = await executeZkLoginTransaction({
          tx,
          senderAddress: targetAddress,
        });
        await refreshOnChainProfile(targetAddress);
        setOnChainRefreshNonce((prev) => prev + 1);
        return { status: 'synced', digest };
      } catch (err) {
        return {
          status: 'failed',
          error:
            err instanceof Error
              ? err.message
              : 'Unable to sync profile preferences to Sui.',
        };
      }
    },
    [
      gasSponsorEnabled,
      onChainProfile,
      refreshOnChainProfile,
      zkLogin.authenticated,
      zkLogin.suiAddress,
      zkProverConfigured,
    ],
  );

  const handleUpdateProfile = useCallback(
    async (payload: {
      customDisplayName: string | null;
      customAvatarPreset: AvatarPresetId;
    }) => {
      const { player: updated } = await updatePlayerProfile(payload);
      setPlayer(updated);
      const syncOutcome = await syncPreferencesToSuiChain(updated);
      return {
        onChainSyncStatus: syncOutcome.status,
        onChainError: syncOutcome.error,
      };
    },
    [syncPreferencesToSuiChain],
  );

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      soundFx.setMuted(next);
      return next;
    });
  }, []);

  const startNewRound = useCallback(async () => {
    if (isDiscordEntryBlocked) {
      focusDiscordEntryGate();
      return;
    }

    const seenIds = localSeenQuestionsRepository.getSeenIds();
    const startedIso = new Date().toISOString();
    setActiveChallengeId(null);
    setChallengeActionError(null);
    setPendingSoloRetry(null);
    setPendingVerifierRetry(null);
    setPendingAttestation(null);
    setOnChainTxState({ status: 'idle', digest: null, error: null });
    setAuthError(null);
    setIsStartingGame(true);

    try {
      // Ranked Sui Testnet mode when Google zkLogin is active
      if (zkLogin.authenticated && zkLogin.suiAddress) {
        const issued = await issueVerifierRound({
          mode: 'solo_ranked',
          seenIds,
          playerAddress: zkLogin.suiAddress,
        });
        localSeenQuestionsRepository.recordSeenIds(
          issued.questions.map((q) => q.id),
          questionBankCount,
        );
        setActiveSessionId(null);
        setActiveRoundToken(issued.roundToken);
        setActiveRoundMode('solo_ranked');
        setRoundStartedAt(startedIso);
        setActiveQuestions(issued.questions);
        setLatestResult(null);
        setResultProvenance('sui_ranked_verifier');
        setSaveStatus('saving');
        setSaveError(null);
        setRoundKey((prev) => prev + 1);
        setView('PLAYING');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        return;
      }

      // Discord server-verified mode when Discord-only authenticated
      if (player) {
        const started = await startAuthenticatedRound(seenIds);
        localSeenQuestionsRepository.recordSeenIds(
          started.questions.map((q) => q.id),
          questionBankCount,
        );
        setActiveRoundToken(null);
        setActiveSessionId(started.sessionId);
        setRoundStartedAt(started.startedAt);
        setActiveQuestions(started.questions);
        setLatestResult(null);
        setResultProvenance('discord_server');
        setSaveStatus('saving');
        setSaveError(null);
        setRoundKey((prev) => prev + 1);
        setView('PLAYING');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        return;
      }

      // Zero-friction Guest Practice mode via stateless Verifier (NO answer keys in browser)
      const issued = await issueVerifierRound({
        mode: 'solo_practice',
        seenIds,
      });
      localSeenQuestionsRepository.recordSeenIds(
        issued.questions.map((q) => q.id),
        questionBankCount,
      );
      setActiveSessionId(null);
      setActiveRoundToken(issued.roundToken);
      setActiveRoundMode('solo_practice');
      setRoundStartedAt(startedIso);
      setActiveQuestions(issued.questions);
      setLatestResult(null);
      setResultProvenance('guest_verifier');
      setSaveStatus('guest_local');
      setSaveError(null);
      setRoundKey((prev) => prev + 1);
      setView('PLAYING');
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? `Unable to start round: ${err.message}`
          : 'Unable to start round.',
      );
    } finally {
      setIsStartingGame(false);
    }
  }, [
    focusDiscordEntryGate,
    isDiscordEntryBlocked,
    player,
    questionBankCount,
    zkLogin.authenticated,
    zkLogin.suiAddress,
  ]);

  const handleStartChallengePlay = useCallback(
    async (challengeId: string) => {
      if (isDiscordEntryBlocked) {
        focusDiscordEntryGate();
        return;
      }
      if (!player) {
        try {
          window.sessionStorage.setItem(PENDING_CHALLENGE_STORAGE_KEY, challengeId);
          window.localStorage.setItem(PENDING_CHALLENGE_STORAGE_KEY, challengeId);
        } catch {
          // Ignore storage error
        }
        void handleConnectZkLogin();
        return;
      }

      setChallengeActionError(null);
      setPendingChallengeRetry(null);
      setIsStartingChallenge(true);
      try {
        const started = await startChallengeRound(challengeId);
        setActiveChallengeId(challengeId);
        setActiveSessionId(started.sessionId);
        setActiveRoundToken(null);
        setRoundStartedAt(started.startedAt);
        setActiveQuestions(started.questions);
        setLatestResult(null);
        setResultProvenance('discord_server');
        setSaveStatus('saving');
        setSaveError(null);
        setRoundKey((prev) => prev + 1);
        setView('PLAYING');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      } catch (err) {
        setChallengeActionError(
          err instanceof Error
            ? err.message
            : 'Unable to start challenge round.',
        );
      } finally {
        setIsStartingChallenge(false);
      }
    },
    [focusDiscordEntryGate, handleConnectZkLogin, isDiscordEntryBlocked, player],
  );

  const handleStartOnChainChallengePlay = useCallback(
    async (challengeId: string) => {
      if (isDiscordEntryBlocked) {
        focusDiscordEntryGate();
        return;
      }
      if (!zkLogin.authenticated || !zkLogin.suiAddress) {
        try {
          window.sessionStorage.setItem(PENDING_CHALLENGE_STORAGE_KEY, challengeId);
          window.localStorage.setItem(PENDING_CHALLENGE_STORAGE_KEY, challengeId);
        } catch {
          // Ignore storage error
        }
        void handleConnectZkLogin();
        return;
      }

      setChallengeActionError(null);
      setIsStartingChallenge(true);
      try {
        const readiness = await checkEphemeralSigningReadiness(zkLogin.suiAddress);
        if (!readiness.ready) {
          try {
            window.sessionStorage.setItem(PENDING_CHALLENGE_STORAGE_KEY, challengeId);
            window.localStorage.setItem(PENDING_CHALLENGE_STORAGE_KEY, challengeId);
          } catch {
            // Ignore storage error
          }
          setChallengeActionError(readiness.message);
          void handleConnectZkLogin();
          return;
        }

        const issued = await issueVerifierRound({
          mode: 'challenge',
          challengeId,
          playerAddress: zkLogin.suiAddress,
        });
        setActiveChallengeId(challengeId);
        setActiveSessionId(null);
        setActiveRoundToken(issued.roundToken);
        setActiveRoundMode('challenge');
        setRoundStartedAt(new Date().toISOString());
        setActiveQuestions(issued.questions);
        setLatestResult(null);
        setResultProvenance('sui_ranked_verifier');
        setSaveStatus('saving');
        setSaveError(null);
        setRoundKey((prev) => prev + 1);
        setView('PLAYING');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      } catch (err) {
        setChallengeActionError(
          err instanceof Error
            ? err.message
            : 'Unable to start on-chain challenge round.',
        );
      } finally {
        setIsStartingChallenge(false);
      }
    },
    [
      focusDiscordEntryGate,
      handleConnectZkLogin,
      isDiscordEntryBlocked,
      zkLogin.authenticated,
      zkLogin.suiAddress,
    ],
  );

  const ensureOnChainProfileId = useCallback(
    async (overrideAddress?: string | null): Promise<string> => {
      const targetAddress = overrideAddress ?? zkLogin.suiAddress;
      if (!targetAddress) {
        throw new Error('zkLogin sign-in is required for on-chain actions.');
      }
      if (
        onChainProfile?.profileId &&
        onChainProfile.owner.toLowerCase() === targetAddress.toLowerCase()
      ) {
        return onChainProfile.profileId;
      }
      const existing = await refreshOnChainProfile(targetAddress);
      if (existing?.profileId) {
        return existing.profileId;
      }
      const createTx = buildCreateProfileTx({
        displayName:
          player?.effectiveDisplayName ||
          `Sui ${shortenSuiAddress(targetAddress, 4, 8)}`,
        avatarPreset: player?.customAvatarPreset || 'sui_droplet',
      });
      await executeZkLoginTransaction({
        tx: createTx,
        senderAddress: targetAddress,
      });
      let created: OnChainPlayerProfile | null = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        created = await refreshOnChainProfile(targetAddress);
        if (created?.profileId) break;
        await new Promise((r) => setTimeout(r, 900));
      }
      if (!created?.profileId) {
        throw new Error(
          'On-chain account initialized, but is still syncing on Sui. Please retry.',
        );
      }
      return created.profileId;
    },
    [
      onChainProfile?.owner,
      onChainProfile?.profileId,
      player?.customAvatarPreset,
      player?.effectiveDisplayName,
      refreshOnChainProfile,
      zkLogin.suiAddress,
    ],
  );

  const submitRoundOnChainById = useCallback(
    async (
      roundId: string,
      suppliedAttestation?: AnyRoundAttestation | null,
      options?: {
        syncResultsBanner?: boolean;
        reauthorizeOnMissingCredentials?: boolean;
        overrideAddress?: string | null;
      },
    ): Promise<void> => {
      const targetAddress = options?.overrideAddress ?? zkLogin.suiAddress;
      const syncBanner = options?.syncResultsBanner ?? true;
      if (!roundId || inFlightRecordRoundsRef.current.has(roundId)) {
        return;
      }

      if (!targetAddress) {
        if (options?.reauthorizeOnMissingCredentials) {
          pendingAutoRecordRoundIdRef.current = roundId;
          void handleConnectZkLogin();
          return;
        }
        const msg =
          'Sign in with zkLogin to record this round on Sui.';
        await updateRoundOnChainStatus(roundId, 'delayed', msg).catch(() => {});
        if (syncBanner) {
          setOnChainTxState({
            status: 'delayed',
            digest: null,
            error: msg,
            delayReason: 'credentials',
          });
        }
        return;
      }

      if (!zkProverConfigured) {
        const msg =
          'Your verified score is saved, but on-chain recording is currently unavailable.';
        await updateRoundOnChainStatus(roundId, 'delayed', msg).catch(() => {});
        if (syncBanner) {
          setOnChainTxState({
            status: 'delayed',
            digest: null,
            error: msg,
            delayReason: 'prover',
          });
        }
        return;
      }

      const readiness = await checkEphemeralSigningReadiness(targetAddress);
      if (!readiness.ready) {
        if (options?.reauthorizeOnMissingCredentials) {
          pendingAutoRecordRoundIdRef.current = roundId;
          void handleConnectZkLogin();
          return;
        }
        await updateRoundOnChainStatus(
          roundId,
          'delayed',
          readiness.message,
        ).catch(() => {});
        if (syncBanner) {
          setOnChainTxState({
            status: 'delayed',
            digest: null,
            error: readiness.message,
            delayReason: 'credentials',
          });
        }
        fetchPlayerHistory()
          .then((h) => {
            setPersistedGames(h.games);
            setPlayer(h.player);
          })
          .catch(() => {});
        return;
      }

      if (!gasSponsorEnabled) {
        try {
          const balanceMist = await getTestnetSuiBalanceMist(targetAddress);
          if (balanceMist === 0n) {
            const gasMsg =
              'Unable to record on-chain right now. Retry in a moment — your verified score is already saved.';
            await updateRoundOnChainStatus(roundId, 'delayed', gasMsg).catch(
              () => {},
            );
            if (syncBanner) {
              setOnChainTxState({
                status: 'delayed',
                digest: null,
                error: gasMsg,
                delayReason: 'gas',
              });
            }
            fetchPlayerHistory()
              .then((h) => {
                setPersistedGames(h.games);
                setPlayer(h.player);
              })
              .catch(() => {});
            return;
          }
        } catch {
          // Proceed if balance pre-check RPC glitches transiently
        }
      }

      inFlightRecordRoundsRef.current.add(roundId);
      setRetryingRoundId(roundId);
      const needsProfileInit = !onChainProfile?.profileId;
      if (syncBanner) {
        setOnChainTxState({
          status: 'recording',
          digest: null,
          error: null,
          initializingProfile: needsProfileInit,
        });
      }

      try {
        await updateRoundOnChainStatus(roundId, 'recording').catch(() => {});

        let resolvedAttestation: AnyRoundAttestation | null =
          suppliedAttestation ?? null;
        if (!resolvedAttestation || resolvedAttestation.kind !== 'RoundAttestation') {
          const pendingRes = await fetchPendingRoundAttestation(roundId);
          if (pendingRes.onChainStatus === 'confirmed') {
            if (syncBanner) {
              setOnChainTxState({
                status: 'confirmed',
                digest: null,
                error: null,
              });
            }
            const refreshed = await fetchPlayerHistory().catch(() => null);
            if (refreshed) {
              setPersistedGames(refreshed.games);
              setPlayer(refreshed.player);
            }
            return;
          }
          resolvedAttestation = pendingRes.attestation;
        }

        if (
          !resolvedAttestation ||
          resolvedAttestation.kind !== 'RoundAttestation'
        ) {
          throw new Error(
            'Unable to obtain verification data for this round.',
          );
        }

        const profileId = await ensureOnChainProfileId(targetAddress);
        if (syncBanner) {
          setOnChainTxState((prev) =>
            prev.status === 'recording'
              ? { ...prev, initializingProfile: false }
              : prev,
          );
        }

        const tx = buildSubmitVerifiedRoundTx({
          profileId,
          attestation: resolvedAttestation as RoundAttestationPayload,
        });
        const { digest } = await executeZkLoginTransaction({
          tx,
          senderAddress: targetAddress,
        });

        const confirmed = await confirmRoundOnChain(roundId, digest);
        if (confirmed.player) {
          setPlayer(confirmed.player);
        }
        if (syncBanner) {
          setOnChainTxState({
            status: 'confirmed',
            digest: confirmed.txDigest,
            error: null,
          });
        }
        setOnChainRefreshNonce((prev) => prev + 1);
        await refreshOnChainProfile(targetAddress);
        fetchPlayerHistory()
          .then((h) => {
            setPersistedGames(h.games);
            setPlayer(h.player);
          })
          .catch(() => {});
      } catch (err) {
        const errorMsg =
          err instanceof Error
            ? err.message
            : 'Unable to submit this round to Sui.';
        await updateRoundOnChainStatus(roundId, 'failed', errorMsg).catch(
          () => {},
        );
        if (syncBanner) {
          setOnChainTxState({
            status: 'failed',
            digest: null,
            error: errorMsg,
          });
        }
        fetchPlayerHistory()
          .then((h) => {
            setPersistedGames(h.games);
            setPlayer(h.player);
          })
          .catch(() => {});
      } finally {
        inFlightRecordRoundsRef.current.delete(roundId);
        setRetryingRoundId((prev) => (prev === roundId ? null : prev));
      }
    },
    [
      ensureOnChainProfileId,
      gasSponsorEnabled,
      handleConnectZkLogin,
      onChainProfile?.profileId,
      refreshOnChainProfile,
      zkLogin.suiAddress,
      zkProverConfigured,
    ],
  );

  useEffect(() => {
    submitRoundOnChainRef.current = submitRoundOnChainById;
  }, [submitRoundOnChainById]);

  const handleSubmitChallengeAttestation = useCallback(
    async (
      challengeId: string,
      attestation: ChallengeScoreAttestationPayload,
      overrideAddress?: string | null,
    ): Promise<string | null> => {
      const senderAddress = overrideAddress ?? zkLogin.suiAddress;
      if (!senderAddress || (!overrideAddress && !zkLogin.authenticated)) {
        throw new Error('zkLogin sign-in required.');
      }
      const profileId = await ensureOnChainProfileId(senderAddress);
      const tx = buildSubmitChallengeScoreTx({
        challengeId,
        profileId,
        attestation,
      });
      const { digest } = await executeZkLoginTransaction({
        tx,
        senderAddress,
      });
      setPendingOnChainAttestations((prev) => {
        const next = { ...prev };
        delete next[challengeId];
        persistStoredPendingAttestations(next);
        return next;
      });
      setOnChainRefreshNonce((prev) => prev + 1);
      setChallengeRefreshNonce((prev) => prev + 1);
      await refreshOnChainProfile(senderAddress);
      return digest;
    },
    [
      ensureOnChainProfileId,
      refreshOnChainProfile,
      zkLogin.authenticated,
      zkLogin.suiAddress,
    ],
  );

  useEffect(() => {
    submitChallengeAttestationRef.current = handleSubmitChallengeAttestation;
  }, [handleSubmitChallengeAttestation]);

  const handleCompleteRound = useCallback(
    async (submissions: RoundAnswerSubmission[]) => {
      // 1. Discord off-chain 1v1 challenge
      if (player && activeSessionId && activeChallengeId) {
        const completedChallengeId = activeChallengeId;
        const completedSessionId = activeSessionId;
        setChallengeActionError(null);
        setPendingChallengeRetry({
          challengeId: completedChallengeId,
          sessionId: completedSessionId,
          answers: submissions,
        });
        setActiveChallengeId(null);
        setActiveSessionId(null);
        setSelectedChallengeId(completedChallengeId);
        syncChallengeUrl(completedChallengeId);

        try {
          const response = await completeChallengeRound(
            completedChallengeId,
            completedSessionId,
            submissions,
          );
          setPendingChallengeRetry(null);
          setLatestResult(response.result);
          setPlayer(response.player);
          setSaveStatus('saved_verified');
          setChallengeRefreshNonce((prev) => prev + 1);
          setView('CHALLENGES');
          window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });

          const { games } = await fetchPlayerHistory();
          setPersistedGames(games);
        } catch (err) {
          setChallengeActionError(
            err instanceof Error
              ? err.message
              : 'Failed to submit challenge attempt on server.',
          );
          setView('CHALLENGES');
          window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        }
        return;
      }

      // 2. Discord off-chain Solo (NO browser score fallback)
      if (player && activeSessionId && !activeRoundToken) {
        const completedSessionId = activeSessionId;
        setPendingSoloRetry({
          sessionId: completedSessionId,
          answers: submissions,
        });
        setLatestResult(null);
        setResultProvenance('discord_server');
        setSaveStatus('saving');
        setSaveError(null);
        setView('RESULTS');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });

        try {
          const response = await completeAuthenticatedRound(
            completedSessionId,
            submissions,
          );
          setPendingSoloRetry(null);
          setLatestResult(response.result);
          setPlayer(response.player);
          setSaveStatus('saved_verified');
          setActiveSessionId(null);

          const { games } = await fetchPlayerHistory();
          setPersistedGames(games);
        } catch (err) {
          setSaveStatus('save_error');
          setSaveError(
            err instanceof Error
              ? err.message
              : 'Failed to verify and save round on server.',
          );
        }
        return;
      }

      // 3. Verifier On-Chain 1v1 Challenge
      if (activeRoundToken && activeRoundMode === 'challenge' && activeChallengeId) {
        const completedChallengeId = activeChallengeId;
        const completedToken = activeRoundToken;
        setActiveChallengeId(null);
        setActiveRoundToken(null);
        setSelectedChallengeId(completedChallengeId);
        syncChallengeUrl(completedChallengeId);
        setChallengeActionError(null);

        try {
          const verified = await verifyVerifierRound({
            roundToken: completedToken,
            playerAddress: zkLogin.suiAddress,
            challengeId: completedChallengeId,
            answers: submissions,
          });
          setLatestResult(verified.result);
          if (verified.attestation?.kind === 'ChallengeScoreAttestation') {
            const challengeAttest = verified.attestation;
            setPendingOnChainAttestations((prev) => {
              const next = {
                ...prev,
                [completedChallengeId]: challengeAttest,
              };
              persistStoredPendingAttestations(next);
              return next;
            });

            if (zkProverConfigured) {
              try {
                await handleSubmitChallengeAttestation(
                  completedChallengeId,
                  challengeAttest,
                );
              } catch (txErr) {
                setChallengeActionError(
                  txErr instanceof Error
                    ? `Score verified (${verified.result.score}/100), but on-chain submission failed: ${txErr.message}`
                    : 'Score verified, but on-chain submission needs retry.',
                );
              }
            }
          }
          setChallengeRefreshNonce((prev) => prev + 1);
          setView('CHALLENGES');
          window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        } catch (err) {
          setChallengeActionError(
            err instanceof Error
              ? err.message
              : 'Unable to verify your challenge attempt.',
          );
          setView('CHALLENGES');
          window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        }
        return;
      }

      // 4. Verifier Solo (solo_ranked for Google zkLogin, solo_practice for Guest)
      if (activeRoundToken) {
        const tokenToVerify = activeRoundToken;
        const modeToVerify = activeRoundMode;
        const addressToVerify =
          modeToVerify === 'solo_ranked' ? zkLogin.suiAddress : null;
        const startedIso = roundStartedAt || new Date().toISOString();

        setPendingVerifierRetry({
          roundToken: tokenToVerify,
          mode: modeToVerify,
          playerAddress: addressToVerify,
          challengeId: null,
          startedAt: startedIso,
          answers: submissions,
        });
        setLatestResult(null);
        setPendingAttestation(null);
        setOnChainTxState({ status: 'idle', digest: null, error: null });
        setResultProvenance(
          modeToVerify === 'solo_ranked'
            ? 'sui_ranked_verifier'
            : 'guest_verifier',
        );
        setSaveStatus('saving');
        setSaveError(null);
        setView('RESULTS');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });

        try {
          const verified = await verifyVerifierRound({
            roundToken: tokenToVerify,
            playerAddress: addressToVerify,
            answers: submissions,
          });
          setPendingVerifierRetry(null);
          setActiveRoundToken(null);
          setLatestResult(verified.result);
          setPendingAttestation(verified.attestation);
          if (verified.player) {
            setPlayer(verified.player);
          }

          if (modeToVerify === 'solo_practice') {
            const updatedHistory = localHistoryRepository.saveRound(
              verified.result,
              startedIso,
            );
            setGuestHistory(updatedHistory);
            setSaveStatus('guest_local');
          } else {
            setSaveStatus('saved_verified');
            fetchPlayerHistory()
              .then((h) => {
                setPersistedGames(h.games);
                setPlayer(h.player);
              })
              .catch(() => {});
            void submitRoundOnChainById(
              verified.roundId,
              verified.attestation,
              { syncResultsBanner: true },
            );
          }
        } catch (err) {
          setSaveStatus('save_error');
          setSaveError(
            err instanceof Error
              ? err.message
              : 'Failed to verify round on the server.',
          );
        }
      }
    },
    [
      activeChallengeId,
      activeRoundMode,
      activeRoundToken,
      activeSessionId,
      handleSubmitChallengeAttestation,
      player,
      roundStartedAt,
      submitRoundOnChainById,
      zkLogin.suiAddress,
      zkProverConfigured,
    ],
  );

  const handleRetrySoloOrVerifierSave = useCallback(async () => {
    if (isRetryingSoloSave) return;

    if (pendingVerifierRetry) {
      setIsRetryingSoloSave(true);
      setSaveStatus('saving');
      setSaveError(null);
      try {
        const verified = await verifyVerifierRound({
          roundToken: pendingVerifierRetry.roundToken,
          playerAddress: pendingVerifierRetry.playerAddress,
          challengeId: pendingVerifierRetry.challengeId,
          answers: pendingVerifierRetry.answers,
        });
        const retryMode = pendingVerifierRetry.mode;
        const retryStartedAt = pendingVerifierRetry.startedAt;
        setPendingVerifierRetry(null);
        setActiveRoundToken(null);
        setLatestResult(verified.result);
        setPendingAttestation(verified.attestation);
        if (verified.player) {
          setPlayer(verified.player);
        }
        if (retryMode === 'solo_practice') {
          const updatedHistory = localHistoryRepository.saveRound(
            verified.result,
            retryStartedAt,
          );
          setGuestHistory(updatedHistory);
          setSaveStatus('guest_local');
        } else {
          setSaveStatus('saved_verified');
          fetchPlayerHistory()
            .then((h) => {
              setPersistedGames(h.games);
              setPlayer(h.player);
            })
            .catch(() => {});
          void submitRoundOnChainById(
            verified.roundId,
            verified.attestation,
            { syncResultsBanner: true },
          );
        }
      } catch (err) {
        setSaveStatus('save_error');
        setSaveError(
          err instanceof Error
            ? err.message
            : 'Failed to verify round on the server.',
        );
      } finally {
        setIsRetryingSoloSave(false);
      }
      return;
    }

    if (!player || !pendingSoloRetry) return;
    setIsRetryingSoloSave(true);
    setSaveStatus('saving');
    setSaveError(null);

    try {
      const response = await completeAuthenticatedRound(
        pendingSoloRetry.sessionId,
        pendingSoloRetry.answers,
      );
      setPendingSoloRetry(null);
      setLatestResult(response.result);
      setPlayer(response.player);
      setSaveStatus('saved_verified');
      setActiveSessionId(null);

      const { games } = await fetchPlayerHistory();
      setPersistedGames(games);
    } catch (err) {
      setSaveStatus('save_error');
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Failed to verify and save round on server.',
      );
    } finally {
      setIsRetryingSoloSave(false);
    }
  }, [
    isRetryingSoloSave,
    pendingSoloRetry,
    pendingVerifierRetry,
    player,
    submitRoundOnChainById,
  ]);

  const handleRetryChallengeSave = useCallback(async () => {
    if (!player || !pendingChallengeRetry || isRetryingChallengeSave) return;
    setIsRetryingChallengeSave(true);
    setChallengeActionError(null);

    try {
      const response = await completeChallengeRound(
        pendingChallengeRetry.challengeId,
        pendingChallengeRetry.sessionId,
        pendingChallengeRetry.answers,
      );
      setPendingChallengeRetry(null);
      setLatestResult(response.result);
      setPlayer(response.player);
      setSaveStatus('saved_verified');
      setChallengeRefreshNonce((prev) => prev + 1);

      const { games } = await fetchPlayerHistory();
      setPersistedGames(games);
    } catch (err) {
      setChallengeActionError(
        err instanceof Error
          ? err.message
          : 'Failed to submit challenge attempt on server.',
      );
    } finally {
      setIsRetryingChallengeSave(false);
    }
  }, [isRetryingChallengeSave, pendingChallengeRetry, player]);

  const handleSelectChallenge = useCallback((challengeId: string | null) => {
    setChallengeActionError(null);
    setSelectedChallengeId(challengeId);
    syncChallengeUrl(challengeId);
  }, []);

  const handleNavigate = useCallback(
    (nextView: GameView) => {
      setChallengeActionError(null);
      if (nextView === 'HISTORY' && player) {
        syncChallengeUrl(null);
        setProfileTab('history');
        setProfileTabNonce((n) => n + 1);
        setView('PROFILE');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        return;
      }
      if (nextView === 'PROFILE') {
        syncChallengeUrl(null);
        setProfileTab('overview');
        setProfileTabNonce((n) => n + 1);
        setView('PROFILE');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        return;
      }
      if (nextView === 'ABOUT') {
        syncChallengeUrl(null);
        setView('HOW_TO_PLAY');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        return;
      }
      if (nextView !== 'CHALLENGES') {
        syncChallengeUrl(null);
      } else {
        syncChallengeUrl(selectedChallengeId);
      }
      setView(nextView);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [player, selectedChallengeId],
  );

  const handleOpenChallengesHub = useCallback(() => {
    setChallengeActionError(null);
    setSelectedChallengeId(null);
    syncChallengeUrl(null);
    setView('CHALLENGES');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const handleExitActiveRound = useCallback(() => {
    const returnChallengeId = activeChallengeId;
    setActiveQuestions([]);
    setActiveSessionId(null);
    setActiveRoundToken(null);
    setActiveChallengeId(null);
    if (returnChallengeId) {
      setSelectedChallengeId(returnChallengeId);
      syncChallengeUrl(returnChallengeId);
      setView('CHALLENGES');
    } else {
      setView('HOME');
    }
  }, [activeChallengeId]);

  const handleClearGuestHistory = useCallback(() => {
    localHistoryRepository.clearHistory();
    setGuestHistory([]);
  }, []);

  useEffect(() => {
    const evaluateReminders = () => {
      const now = Date.now();
      const reminders = getMatchReminders();
      let candidate: {
        reminder: MatchReminder;
        phase: 'soon' | 'open';
        nowMs: number;
      } | null = null;

      for (const item of reminders) {
        if (item.dismissed) continue;

        if (now >= item.startMs && now < item.endMs) {
          if (!item.notifiedOpen) {
            updateMatchReminder(item.challengeId, {
              notifiedOpen: true,
              notifiedSoon: true,
            });
            if (view !== 'PLAYING') {
              soundFx.playRoundStart();
            }
            if (
              typeof window !== 'undefined' &&
              'Notification' in window &&
              window.Notification.permission === 'granted'
            ) {
              try {
                new window.Notification('1v1 Match Window Open!', {
                  body: `${item.title} is live now (1-hour play window).`,
                  tag: `sq-open-${item.challengeId}`,
                });
              } catch {
                // Ignore Notification errors inside restricted frames
              }
            }
          }
          candidate = { reminder: item, phase: 'open', nowMs: now };
          break;
        }

        if (now >= item.startMs - REMINDER_LEAD_MS && now < item.startMs) {
          if (!item.notifiedSoon) {
            updateMatchReminder(item.challengeId, { notifiedSoon: true });
            if (view !== 'PLAYING') {
              soundFx.playTick();
            }
            if (
              typeof window !== 'undefined' &&
              'Notification' in window &&
              window.Notification.permission === 'granted'
            ) {
              try {
                new window.Notification('1v1 Match Starting Soon', {
                  body: `${item.title} starts in ${formatCountdownDuration(item.startMs - now)}.`,
                  tag: `sq-soon-${item.challengeId}`,
                });
              } catch {
                // Ignore Notification errors inside restricted frames
              }
            }
          }
          if (!candidate) {
            candidate = { reminder: item, phase: 'soon', nowMs: now };
          }
        }
      }

      setMatchReminderAlert(candidate);
    };

    evaluateReminders();
    const intervalId = window.setInterval(evaluateReminders, 2000);
    window.addEventListener(REMINDERS_CHANGED_EVENT, evaluateReminders);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener(REMINDERS_CHANGED_EVENT, evaluateReminders);
    };
  }, [view]);

  if (view === 'PLAYING' && activeQuestions.length > 0) {
    return (
      <GameplayArena
        key={roundKey}
        roundKey={roundKey}
        questions={activeQuestions}
        isChallengeMatch={Boolean(activeChallengeId)}
        isRankedMatch={Boolean(activeRoundToken && activeRoundMode === 'solo_ranked')}
        isMuted={isMuted}
        onToggleMute={handleToggleMute}
        onCompleteRound={(submissions) => void handleCompleteRound(submissions)}
        onExit={handleExitActiveRound}
      />
    );
  }

  const hasAnyRetryPending = Boolean(pendingVerifierRetry || pendingSoloRetry);

  return (
    <div className="qf-arena-backdrop min-h-[100dvh] flex flex-col bg-[#030712] text-slate-50 pb-16 md:pb-0">
      <TopBar
        currentView={view}
        activeProfileTab={profileTab}
        player={player}
        zkLogin={zkLogin}
        onChainProfile={onChainProfile}
        isConnectingDiscord={isConnectingDiscord}
        isConnectingZkLogin={isConnectingZkLogin}
        onNavigate={handleNavigate}
        onStartGame={() => void startNewRound()}
        onConnectDiscord={handleTriggerConnectDiscord}
        onConnectZkLogin={() => void handleConnectZkLogin()}
        onLogout={() => void handleDisconnectDiscord()}
        onLogoutZkLogin={() => void handleLogoutZkLogin()}
        isMuted={isMuted}
        onToggleMute={handleToggleMute}
      />

      {matchReminderAlert &&
        !(
          view === 'CHALLENGES' &&
          selectedChallengeId === matchReminderAlert.reminder.challengeId
        ) && (
          <div className="mx-auto w-full max-w-6xl px-4 pt-3 sm:px-6">
            <div
              role="status"
              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs sm:text-sm ${
                matchReminderAlert.phase === 'open'
                  ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-100'
                  : 'border-amber-400/45 bg-amber-500/15 text-amber-100'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <BellRing className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <strong className="font-bold">
                    {matchReminderAlert.phase === 'open'
                      ? 'Scheduled Match Open Now!'
                      : `Match Starts in ${formatCountdownDuration(matchReminderAlert.reminder.startMs - matchReminderAlert.nowMs)}`}
                  </strong>{' '}
                  <span className="opacity-90 truncate">
                    {matchReminderAlert.reminder.title}
                    {matchReminderAlert.phase === 'open'
                      ? ` · ${formatCountdownDuration(matchReminderAlert.reminder.endMs - matchReminderAlert.nowMs)} left`
                      : ''}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    handleSelectChallenge(
                      matchReminderAlert.reminder.challengeId,
                    );
                    setView('CHALLENGES');
                  }}
                  className="inline-flex min-h-[36px] cursor-pointer items-center justify-center rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-3.5 text-xs font-extrabold text-[#030712] hover:brightness-110 whitespace-nowrap"
                >
                  {matchReminderAlert.phase === 'open'
                    ? 'Open & Play'
                    : 'View Match'}
                </button>
                <button
                  type="button"
                  aria-label="Dismiss match reminder"
                  onClick={() => {
                    updateMatchReminder(
                      matchReminderAlert.reminder.challengeId,
                      { dismissed: true },
                    );
                    setMatchReminderAlert(null);
                  }}
                  className="inline-flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-[#040915]/70 text-slate-300 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

      {isDiscordEntryBlocked && (
        <DiscordEntryGate
          zkLogin={zkLogin}
          player={player}
          isConnectingZkLogin={isConnectingZkLogin}
          isConnectingDiscord={isConnectingDiscord}
          notice={discordGateNotice ?? authError}
          onConnectZkLogin={() => void handleConnectZkLogin()}
          onConnectDiscord={handleTriggerConnectDiscord}
        />
      )}

      {view === 'HOME' && (
        <HomeScreen
          stats={guestStats}
          player={player}
          zkLogin={zkLogin}
          onChainProfile={onChainProfile}
          questionBankCount={questionBankCount}
          isStartingGame={isStartingGame}
          isConnectingDiscord={isConnectingDiscord}
          isConnectingZkLogin={isConnectingZkLogin}
          authError={authError}
          invitePreview={invitePreview}
          onDismissInvite={() => setInvitePreview(null)}
          onDismissAuthError={() => setAuthError(null)}
          onConnectDiscord={handleTriggerConnectDiscord}
          onConnectZkLogin={() => void handleConnectZkLogin()}
          onOpenProfile={() => handleNavigate('PROFILE')}
          onStartGame={() => void startNewRound()}
          onNavigate={handleNavigate}
        />
      )}

      {view === 'RESULTS' &&
        (latestResult || saveStatus === 'saving' || saveStatus === 'save_error') && (
          <ResultsScreen
            result={latestResult}
            resultProvenance={resultProvenance}
            player={player}
            zkLogin={zkLogin}
            onChainProfile={onChainProfile}
            proverConfigured={zkProverConfigured}
            gasSponsorshipEnabled={gasSponsorEnabled}
            pendingAttestation={pendingAttestation}
            onChainTxState={onChainTxState}
            inviteUrl={
              playerInvite ? buildInviteUrl(playerInvite.inviteCode) : null
            }
            saveStatus={saveStatus}
            saveError={saveError}
            isRetryingSave={isRetryingSoloSave}
            isConnectingDiscord={isConnectingDiscord}
            isConnectingZkLogin={isConnectingZkLogin}
            onRetrySave={
              hasAnyRetryPending
                ? () => void handleRetrySoloOrVerifierSave()
                : undefined
            }
            onRetryRecord={
              latestResult
                ? () =>
                    void submitRoundOnChainById(
                      latestResult.id,
                      pendingAttestation,
                      { syncResultsBanner: true },
                    )
                : undefined
            }
            onReauthorizeAndRecord={
              latestResult
                ? () =>
                    void submitRoundOnChainById(
                      latestResult.id,
                      pendingAttestation,
                      {
                        syncResultsBanner: true,
                        reauthorizeOnMissingCredentials: true,
                      },
                    )
                : undefined
            }
            onConnectDiscord={handleTriggerConnectDiscord}
            onConnectZkLogin={() => void handleConnectZkLogin()}
            onOpenProfile={() => handleNavigate('PROFILE')}
            onOpenLeaderboard={() => handleNavigate('LEADERBOARD')}
            onOpenChallenges={handleOpenChallengesHub}
            onPlayAgain={() => void startNewRound()}
            onGoHome={() => handleNavigate('HOME')}
          />
        )}

      {view === 'RESULTS' &&
        !latestResult &&
        saveStatus !== 'saving' &&
        saveStatus !== 'save_error' && (
          <HomeScreen
            stats={guestStats}
            player={player}
            zkLogin={zkLogin}
            onChainProfile={onChainProfile}
            questionBankCount={questionBankCount}
            isStartingGame={isStartingGame}
            isConnectingDiscord={isConnectingDiscord}
            isConnectingZkLogin={isConnectingZkLogin}
            authError={authError}
            invitePreview={invitePreview}
            onDismissInvite={() => setInvitePreview(null)}
            onDismissAuthError={() => setAuthError(null)}
            onConnectDiscord={handleTriggerConnectDiscord}
            onConnectZkLogin={() => void handleConnectZkLogin()}
            onOpenProfile={() => handleNavigate('PROFILE')}
            onStartGame={() => void startNewRound()}
            onNavigate={handleNavigate}
          />
        )}

      {(view === 'HOW_TO_PLAY' || view === 'ABOUT') && (
        <HowToPlayScreen
          questionBankCount={questionBankCount}
          onStartGame={() => void startNewRound()}
          onGoHome={() => handleNavigate('HOME')}
        />
      )}

      {view === 'HISTORY' && !player && (
        <HistoryScreen
          player={player}
          zkLogin={zkLogin}
          persistedGames={persistedGames}
          isLoadingPersisted={isLoadingHistory}
          guestHistory={guestHistory}
          guestStats={guestStats}
          isConnectingDiscord={isConnectingDiscord}
          isConnectingZkLogin={isConnectingZkLogin}
          retryingRoundId={retryingRoundId}
          onRetryRecordRound={(roundId) =>
            void submitRoundOnChainById(roundId, null, {
              syncResultsBanner: false,
              reauthorizeOnMissingCredentials: true,
            })
          }
          onConnectDiscord={handleTriggerConnectDiscord}
          onConnectZkLogin={() => void handleConnectZkLogin()}
          onOpenProfile={() => handleNavigate('PROFILE')}
          onClearGuestHistory={handleClearGuestHistory}
          onStartGame={() => void startNewRound()}
        />
      )}

      {((view === 'PROFILE' && (player || zkLogin.authenticated)) ||
        (view === 'HISTORY' && Boolean(player))) && (
        <ProfileScreen
          player={player}
          zkLogin={zkLogin}
          onChainProfile={onChainProfile}
          proverConfigured={zkProverConfigured}
          gasSponsorshipEnabled={gasSponsorEnabled}
          initialTab={view === 'HISTORY' ? 'history' : profileTab}
          tabRequestNonce={profileTabNonce}
          onTabChange={setProfileTab}
          games={persistedGames}
          playerInvite={playerInvite}
          isLoadingHistory={isLoadingHistory}
          isConnectingDiscord={isConnectingDiscord}
          isConnectingZkLogin={isConnectingZkLogin}
          retryingRoundId={retryingRoundId}
          onRetryRecordRound={(roundId) =>
            void submitRoundOnChainById(roundId, null, {
              syncResultsBanner: false,
              reauthorizeOnMissingCredentials: true,
            })
          }
          onConnectDiscord={handleTriggerConnectDiscord}
          onConnectZkLogin={() => void handleConnectZkLogin()}
          onLogoutZkLogin={() => void handleLogoutZkLogin()}
          onRefreshOnChainProfile={() => refreshOnChainProfile()}
          onUpdateProfile={handleUpdateProfile}
          onSyncProfileToSui={
            player
              ? () => syncPreferencesToSuiChain(player, { createIfMissing: true })
              : undefined
          }
          onPlayerProfileUpdated={(next) => {
            setPlayer(next);
            void syncPreferencesToSuiChain(next);
          }}
          onLogout={handleDisconnectDiscord}
          onStartGame={() => void startNewRound()}
          onOpenLeaderboard={() => handleNavigate('LEADERBOARD')}
          onOpenChallenges={handleOpenChallengesHub}
        />
      )}

      {view === 'PROFILE' && !player && !zkLogin.authenticated && (
        <HomeScreen
          stats={guestStats}
          player={null}
          zkLogin={zkLogin}
          onChainProfile={null}
          questionBankCount={questionBankCount}
          isStartingGame={isStartingGame}
          isConnectingDiscord={isConnectingDiscord}
          isConnectingZkLogin={isConnectingZkLogin}
          authError={authError}
          invitePreview={invitePreview}
          onDismissInvite={() => setInvitePreview(null)}
          onDismissAuthError={() => setAuthError(null)}
          onConnectDiscord={handleTriggerConnectDiscord}
          onConnectZkLogin={() => void handleConnectZkLogin()}
          onOpenProfile={() => handleNavigate('PROFILE')}
          onStartGame={() => void startNewRound()}
          onNavigate={handleNavigate}
        />
      )}

      {view === 'LEADERBOARD' && (
        <LeaderboardScreen
          player={player}
          zkLogin={zkLogin}
          onChainProfile={onChainProfile}
          guestStats={guestStats}
          onChainRefreshNonce={onChainRefreshNonce}
          isConnectingDiscord={isConnectingDiscord}
          isConnectingZkLogin={isConnectingZkLogin}
          onConnectDiscord={handleTriggerConnectDiscord}
          onConnectZkLogin={() => void handleConnectZkLogin()}
          onStartGame={() => void startNewRound()}
          onOpenChallenges={handleOpenChallengesHub}
          onOpenProfile={() => handleNavigate('PROFILE')}
        />
      )}

      {view === 'CHALLENGES' && (
        <>
          {challengeActionError && (
            <div className="mx-auto w-full max-w-4xl px-4 pt-6 sm:px-6">
              <div
                role="alert"
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
              >
                <span>{challengeActionError}</span>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  {selectedChallengeId &&
                    pendingOnChainAttestations[selectedChallengeId] && (
                      <button
                        type="button"
                        disabled={isConnectingZkLogin}
                        onClick={() => {
                          const pendingAttest =
                            pendingOnChainAttestations[selectedChallengeId];
                          if (!pendingAttest) return;
                          if (
                            zkLogin.suiAddress &&
                            hasActiveEphemeralSigningSession(zkLogin.suiAddress)
                          ) {
                            setChallengeActionError(null);
                            void handleSubmitChallengeAttestation(
                              selectedChallengeId,
                              pendingAttest,
                            ).catch((txErr) => {
                              setChallengeActionError(
                                txErr instanceof Error
                                  ? `Score verified (${Math.round(pendingAttest.payload.score / 10)}/100), but on-chain submission failed: ${txErr.message}`
                                  : 'Score verified, but on-chain submission needs retry.',
                              );
                            });
                          } else {
                            try {
                              window.sessionStorage.setItem(
                                PENDING_CHALLENGE_SUBMIT_KEY,
                                selectedChallengeId,
                              );
                              window.localStorage.setItem(
                                PENDING_CHALLENGE_SUBMIT_KEY,
                                selectedChallengeId,
                              );
                              window.sessionStorage.setItem(
                                PENDING_CHALLENGE_STORAGE_KEY,
                                selectedChallengeId,
                              );
                              window.localStorage.setItem(
                                PENDING_CHALLENGE_STORAGE_KEY,
                                selectedChallengeId,
                              );
                            } catch {
                              // Ignore storage error
                            }
                            void handleConnectZkLogin();
                          }
                        }}
                        className="cursor-pointer rounded-lg bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-3 py-1.5 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60"
                      >
                        {zkLogin.suiAddress &&
                        hasActiveEphemeralSigningSession(zkLogin.suiAddress)
                          ? 'Retry On-Chain Submit'
                          : isConnectingZkLogin
                            ? 'Signing in...'
                            : 'Sign in with zkLogin & Submit'}
                      </button>
                    )}
                  {pendingChallengeRetry && (
                    <button
                      type="button"
                      disabled={isRetryingChallengeSave}
                      onClick={() => void handleRetryChallengeSave()}
                      className="cursor-pointer rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-bold text-rose-100 hover:bg-rose-500/30 disabled:opacity-60"
                    >
                      {isRetryingChallengeSave
                        ? 'Retrying...'
                        : 'Retry Submission'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setChallengeActionError(null);
                      setPendingChallengeRetry(null);
                    }}
                    className="cursor-pointer text-xs font-semibold text-rose-300 hover:text-rose-100"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          )}
          <ChallengesScreen
            player={player}
            zkLogin={zkLogin}
            onChainProfile={onChainProfile}
            proverConfigured={zkProverConfigured}
            selectedChallengeId={selectedChallengeId}
            refreshTrigger={challengeRefreshNonce}
            pendingOnChainAttestations={pendingOnChainAttestations}
            isConnectingDiscord={isConnectingDiscord}
            isConnectingZkLogin={isConnectingZkLogin}
            isStartingChallenge={isStartingChallenge}
            discordEntryBlocked={isDiscordEntryBlocked}
            onRequireDiscordSetup={focusDiscordEntryGate}
            onConnectDiscord={(pendingId) =>
              void handleConnectDiscord(pendingId)
            }
            onConnectZkLogin={() => void handleConnectZkLogin()}
            onRefreshOnChainProfile={() => refreshOnChainProfile()}
            onSubmitChallengeAttestation={handleSubmitChallengeAttestation}
            onSelectChallenge={handleSelectChallenge}
            onStartChallengePlay={(id) => void handleStartChallengePlay(id)}
            onStartOnChainChallengePlay={(id) =>
              void handleStartOnChainChallengePlay(id)
            }
            onPlaySolo={() => void startNewRound()}
          />
        </>
      )}

    </div>
  );
}
