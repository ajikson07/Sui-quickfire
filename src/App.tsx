import { useCallback, useEffect, useRef, useState } from 'react';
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
  migrateGuestGames,
  startAuthenticatedRound,
  startChallengeRound,
  updatePlayerProfile,
  updateRoundOnChainStatus,
  verifyVerifierRound,
} from './api/client';
import { AboutScreen } from './components/AboutScreen';
import { ChallengesScreen } from './components/ChallengesScreen';
import { GameplayArena } from './components/GameplayArena';
import { GuestMigrationModal } from './components/GuestMigrationModal';
import { HistoryScreen } from './components/HistoryScreen';
import { HomeScreen } from './components/HomeScreen';
import { HowToPlayScreen } from './components/HowToPlayScreen';
import { LeaderboardScreen } from './components/LeaderboardScreen';
import { ProfileScreen } from './components/ProfileScreen';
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
} from './sui/transactions';
import {
  attachVerifiedZkLoginCredentials,
  checkEphemeralSigningReadiness,
  clearZkLoginClientCredentials,
  executeZkLoginTransaction,
  getTestnetSuiBalanceMist,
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
import { buildInviteUrl } from './utils/share';

const PENDING_CHALLENGE_STORAGE_KEY = 'sq_pending_challenge_id';
const PENDING_INVITE_STORAGE_KEY = 'sq_pending_invite_code';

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
      (parsed.protocol === 'https:' && parsed.hostname.endsWith('.run.app')) ||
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

  // Google zkLogin & Sui Testnet State
  const [zkLogin, setZkLogin] = useState<ZkLoginSessionState>({
    authenticated: false,
    suiAddress: null,
    maxEpoch: null,
    expiresAtMs: null,
  });
  const [zkProverConfigured, setZkProverConfigured] = useState(false);
  const [onChainProfile, setOnChainProfile] =
    useState<OnChainPlayerProfile | null>(null);
  const [isConnectingZkLogin, setIsConnectingZkLogin] = useState(false);
  const [onChainRefreshNonce, setOnChainRefreshNonce] = useState(0);
  const [pendingOnChainAttestations, setPendingOnChainAttestations] = useState<
    Record<string, ChallengeScoreAttestationPayload>
  >({});

  // Challenges state
  const [selectedChallengeId, setSelectedChallengeId] = useState<string | null>(
    () => extractChallengeIdFromLocation(),
  );
  const [activeChallengeId, setActiveChallengeId] = useState<string | null>(
    null,
  );
  const [isStartingChallenge, setIsStartingChallenge] = useState(false);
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

  // Guest-to-account migration modal state
  const [pendingMigrationRounds, setPendingMigrationRounds] = useState<
    StoredGameSummary[]
  >([]);
  const [showMigrationModal, setShowMigrationModal] = useState(false);
  const [isMigrating, setIsMigrating] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);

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
        return res.profile;
      } catch {
        return null;
      }
    },
    [zkLogin.suiAddress],
  );

  const restorePendingChallengeDestination = useCallback(() => {
    try {
      const pendingId = window.sessionStorage.getItem(
        PENDING_CHALLENGE_STORAGE_KEY,
      );
      if (pendingId) {
        window.sessionStorage.removeItem(PENDING_CHALLENGE_STORAGE_KEY);
        setSelectedChallengeId(pendingId);
        setView('CHALLENGES');
        syncChallengeUrl(pendingId);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const loadAuthenticatedState = useCallback(
    async (profile: PlayerProfile, offerMigrationPrompt: boolean) => {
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

        if (offerMigrationPrompt) {
          const migrationKey =
            historyRes.player.discordUserId ?? historyRes.player.id;
          const pending =
            localHistoryRepository.getPendingMigrationRounds(migrationKey);
          if (pending.length > 0) {
            setPendingMigrationRounds(pending);
            setMigrationError(null);
            setShowMigrationModal(true);
          }
        }
      } catch {
        // Keep current profile even if history refresh hits a transient failure
      } finally {
        setIsLoadingHistory(false);
      }
    },
    [],
  );

  // Initial session hydration (Discord + zkLogin + Verifier metadata)
  useEffect(() => {
    let active = true;

    const bootstrap = async () => {
      const params = new URLSearchParams(window.location.search);
      const fallbackCode = params.get('discord_code');
      const fallbackError = params.get('discord_error');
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
          }
        })
        .catch(() => {});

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
    loadAuthenticatedState,
    refreshOnChainProfile,
    restorePendingChallengeDestination,
  ]);

  // Listen for OAuth completion postMessages (Discord + Google zkLogin)
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (!isAllowedPostMessageOrigin(event.origin)) return;
      const data = event.data as
        | {
            type?: string;
            authCode?: string;
            idToken?: string;
            state?: string;
            message?: string;
          }
        | undefined;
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
        clearZkPopupMonitor();
        setAuthError(null);
        setIsConnectingZkLogin(true);
        try {
          const session = await createZkLoginSession({
            idToken: data.idToken,
            state: data.state,
            maxEpoch: pendingZkMaxEpochRef.current,
          });
          attachVerifiedZkLoginCredentials({
            jwt: data.idToken,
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
          if (pendingAutoRecordRoundIdRef.current) {
            const pendingRoundId = pendingAutoRecordRoundIdRef.current;
            pendingAutoRecordRoundIdRef.current = null;
            void submitRoundOnChainRef.current?.(pendingRoundId, undefined, {
              syncResultsBanner: true,
              overrideAddress: session.suiAddress,
            });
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
      } else if (data.type === 'GOOGLE_ZKLOGIN_OAUTH_ERROR') {
        clearZkPopupMonitor();
        setIsConnectingZkLogin(false);
        setAuthError(
          data.message || 'zkLogin sign-in was not completed.',
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    clearPopupMonitor,
    clearZkPopupMonitor,
    loadAuthenticatedState,
    refreshOnChainProfile,
    restorePendingChallengeDestination,
  ]);

  const handleConnectDiscord = useCallback(
    async (pendingChallengeId?: string) => {
      setAuthError(null);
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
        } else {
          window.sessionStorage.removeItem(PENDING_CHALLENGE_STORAGE_KEY);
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
          setIsConnectingDiscord(false);
          setAuthError(
            'Pop-up window was blocked by your browser. Allow pop-ups for this site to connect Discord.',
          );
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
    [clearPopupMonitor, selectedChallengeId, view],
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
        setIsConnectingZkLogin(false);
        setAuthError(
          'Pop-up window was blocked by your browser. Allow pop-ups to sign in with zkLogin.',
        );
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
    if (!player?.discordLinked) {
      await logoutSession().catch(() => {});
      setPlayer(null);
      setPersistedGames([]);
      setPlayerInvite(null);
      setPendingMigrationRounds([]);
      setShowMigrationModal(false);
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
    setPendingMigrationRounds([]);
    setShowMigrationModal(false);
    setActiveSessionId(null);
    setActiveChallengeId(null);
    setPendingSoloRetry(null);
    setPendingChallengeRetry(null);
    if (view === 'PROFILE' && !zkLogin.authenticated) {
      setView('HOME');
    }
  }, [view, zkLogin.authenticated]);

  const handleUpdateProfile = useCallback(
    async (payload: {
      customDisplayName: string | null;
      customAvatarPreset: AvatarPresetId;
    }) => {
      const { player: updated } = await updatePlayerProfile(payload);
      setPlayer(updated);
    },
    [],
  );

  const handleMigrateGuestHistory = useCallback(async () => {
    if (!player || pendingMigrationRounds.length === 0) return;
    setIsMigrating(true);
    setMigrationError(null);

    try {
      const response = await migrateGuestGames(pendingMigrationRounds);
      localHistoryRepository.markIdsHandledForDiscordUser(
        player.discordUserId ?? player.id,
        pendingMigrationRounds.map((item) => item.id),
      );
      setPlayer(response.player);
      setPersistedGames(response.games);
      setPendingMigrationRounds([]);
      setShowMigrationModal(false);
    } catch (err) {
      setMigrationError(
        err instanceof Error
          ? err.message
          : 'Failed to migrate local rounds. Your local history has not been modified.',
      );
    } finally {
      setIsMigrating(false);
    }
  }, [pendingMigrationRounds, player]);

  const handleSkipMigration = useCallback(() => {
    if (player && pendingMigrationRounds.length > 0) {
      localHistoryRepository.markIdsHandledForDiscordUser(
        player.discordUserId ?? player.id,
        pendingMigrationRounds.map((item) => item.id),
      );
      setPendingMigrationRounds([]);
    }
    setShowMigrationModal(false);
  }, [pendingMigrationRounds, player]);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      soundFx.setMuted(next);
      return next;
    });
  }, []);

  const startNewRound = useCallback(async () => {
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
  }, [player, questionBankCount, zkLogin.authenticated, zkLogin.suiAddress]);

  const handleStartChallengePlay = useCallback(
    async (challengeId: string) => {
      if (!player) {
        void handleConnectDiscord(challengeId);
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
    [handleConnectDiscord, player],
  );

  const handleStartOnChainChallengePlay = useCallback(
    async (challengeId: string) => {
      if (!zkLogin.authenticated || !zkLogin.suiAddress) {
        void handleConnectZkLogin();
        return;
      }

      setChallengeActionError(null);
      setIsStartingChallenge(true);
      try {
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
    [handleConnectZkLogin, zkLogin.authenticated, zkLogin.suiAddress],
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

      try {
        const balanceMist = await getTestnetSuiBalanceMist(targetAddress);
        if (balanceMist === 0n) {
          const gasMsg = `Your Sui address (${targetAddress.slice(0, 10)}...) currently holds 0 SUI for gas. Request gas and retry — your verified score is already saved.`;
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
    ): Promise<string | null> => {
      if (!zkLogin.authenticated || !zkLogin.suiAddress) {
        throw new Error('zkLogin sign-in required.');
      }
      const profileId = await ensureOnChainProfileId();
      const tx = buildSubmitChallengeScoreTx({
        challengeId,
        profileId,
        attestation,
      });
      const { digest } = await executeZkLoginTransaction({
        tx,
        senderAddress: zkLogin.suiAddress,
      });
      setPendingOnChainAttestations((prev) => {
        const next = { ...prev };
        delete next[challengeId];
        return next;
      });
      setOnChainRefreshNonce((prev) => prev + 1);
      setChallengeRefreshNonce((prev) => prev + 1);
      await refreshOnChainProfile(zkLogin.suiAddress);
      return digest;
    },
    [
      ensureOnChainProfileId,
      refreshOnChainProfile,
      zkLogin.authenticated,
      zkLogin.suiAddress,
    ],
  );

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
            setPendingOnChainAttestations((prev) => ({
              ...prev,
              [completedChallengeId]: challengeAttest,
            }));

            if (zkProverConfigured) {
              try {
                await handleSubmitChallengeAttestation(
                  completedChallengeId,
                  challengeAttest,
                );
              } catch (txErr) {
                setChallengeActionError(
                  txErr instanceof Error
                    ? `Score verified (${verified.result.score}/1,000), but on-chain submission failed: ${txErr.message}`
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
      if (nextView !== 'CHALLENGES') {
        syncChallengeUrl(null);
      } else {
        syncChallengeUrl(selectedChallengeId);
      }
      setView(nextView);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [selectedChallengeId],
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

  const unmigratedForCurrentPlayer = player
    ? localHistoryRepository.getPendingMigrationRounds(
        player.discordUserId ?? player.id,
      )
    : [];
  const hasAnyRetryPending = Boolean(pendingVerifierRetry || pendingSoloRetry);

  return (
    <div className="qf-arena-backdrop min-h-[100dvh] flex flex-col bg-[#030712] text-slate-50 pb-16 md:pb-0">
      <TopBar
        currentView={view}
        player={player}
        zkLogin={zkLogin}
        isConnectingDiscord={isConnectingDiscord}
        isConnectingZkLogin={isConnectingZkLogin}
        onNavigate={handleNavigate}
        onStartGame={() => void startNewRound()}
        onConnectDiscord={handleTriggerConnectDiscord}
        onConnectZkLogin={() => void handleConnectZkLogin()}
        onLogout={() => void handleLogout()}
        onLogoutZkLogin={() => void handleLogoutZkLogin()}
        isMuted={isMuted}
        onToggleMute={handleToggleMute}
      />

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
            proverConfigured={zkProverConfigured}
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

      {view === 'HOW_TO_PLAY' && (
        <HowToPlayScreen
          onStartGame={() => void startNewRound()}
          onGoHome={() => handleNavigate('HOME')}
        />
      )}

      {view === 'HISTORY' && (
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

      {view === 'PROFILE' && (player || zkLogin.authenticated) && (
        <ProfileScreen
          player={player}
          zkLogin={zkLogin}
          onChainProfile={onChainProfile}
          proverConfigured={zkProverConfigured}
          games={persistedGames}
          playerInvite={playerInvite}
          isLoadingHistory={isLoadingHistory}
          isConnectingDiscord={isConnectingDiscord}
          isConnectingZkLogin={isConnectingZkLogin}
          retryingRoundId={retryingRoundId}
          pendingGuestCount={unmigratedForCurrentPlayer.length}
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
          onPlayerProfileUpdated={(next) => setPlayer(next)}
          onOpenMigration={() => {
            setPendingMigrationRounds(unmigratedForCurrentPlayer);
            setMigrationError(null);
            setShowMigrationModal(true);
          }}
          onLogout={handleLogout}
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
                <div className="flex items-center gap-3 shrink-0">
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

      {view === 'ABOUT' && (
        <AboutScreen
          questionBankCount={questionBankCount}
          onStartGame={() => void startNewRound()}
          onGoHowToPlay={() => handleNavigate('HOW_TO_PLAY')}
        />
      )}

      {showMigrationModal && player && pendingMigrationRounds.length > 0 && (
        <GuestMigrationModal
          pendingRounds={pendingMigrationRounds}
          discordDisplayName={player.effectiveDisplayName}
          isMigrating={isMigrating}
          errorMessage={migrationError}
          onMigrate={handleMigrateGuestHistory}
          onSkip={handleSkipMigration}
        />
      )}
    </div>
  );
}
