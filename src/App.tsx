import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  attributeInvite,
  completeAuthenticatedRound,
  completeChallengeRound,
  exchangeDiscordAuthCode,
  fetchCurrentSession,
  fetchInvitePreview,
  fetchMyInvite,
  fetchPlayerHistory,
  getDiscordAuthorizeUrl,
  logoutSession,
  migrateGuestGames,
  startAuthenticatedRound,
  startChallengeRound,
  updatePlayerProfile,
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
  ResultsScreen,
  type RoundSaveStatus,
} from './components/ResultsScreen';
import { TopBar } from './components/TopBar';
import { SUI_QUESTION_BANK, getActiveQuestionPool } from './data/suiQuestions';
import { selectRoundQuestions } from './engine/questionSelector';
import { QUESTIONS_PER_ROUND, calculateRoundResult } from './engine/scoring';
import { localHistoryRepository } from './storage/historyStorage';
import { localSeenQuestionsRepository } from './storage/seenQuestionsStorage';
import type {
  AnswerRecord,
  AvatarPresetId,
  GameView,
  InvitePreview,
  OptionLabel,
  PersistedGameSummary,
  PlayerInviteSummary,
  PlayerProfile,
  PresentedQuestion,
  RoundResult,
  StoredGameSummary,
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
  const [activeQuestions, setActiveQuestions] = useState<PresentedQuestion[]>(
    [],
  );
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [roundStartedAt, setRoundStartedAt] = useState<string>('');
  const [latestResult, setLatestResult] = useState<RoundResult | null>(null);
  const [saveStatus, setSaveStatus] = useState<RoundSaveStatus>('guest_local');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [guestHistory, setGuestHistory] = useState<StoredGameSummary[]>(() =>
    localHistoryRepository.getHistory(),
  );
  const [isMuted, setIsMuted] = useState<boolean>(() => soundFx.isMuted());

  // Discord identity & backend persistence state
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

  // Network-drop retry recovery state for completed rounds
  const [pendingSoloRetry, setPendingSoloRetry] = useState<{
    sessionId: string;
    answers: Array<{
      questionId: string;
      selectedLabel: OptionLabel | null;
      elapsedMs: number;
    }>;
  } | null>(null);
  const [isRetryingSoloSave, setIsRetryingSoloSave] = useState(false);

  const [pendingChallengeRetry, setPendingChallengeRetry] = useState<{
    challengeId: string;
    sessionId: string;
    answers: Array<{
      questionId: string;
      selectedLabel: OptionLabel | null;
      elapsedMs: number;
    }>;
  } | null>(null);
  const [isRetryingChallengeSave, setIsRetryingChallengeSave] = useState(false);
  const [challengeRefreshNonce, setChallengeRefreshNonce] = useState(0);

  // Guest-to-Discord migration modal state
  const [pendingMigrationRounds, setPendingMigrationRounds] = useState<
    StoredGameSummary[]
  >([]);
  const [showMigrationModal, setShowMigrationModal] = useState(false);
  const [isMigrating, setIsMigrating] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);

  const popupMonitorRef = useRef<number | null>(null);

  const activePool = getActiveQuestionPool(SUI_QUESTION_BANK);
  const guestStats = localHistoryRepository.getStats(guestHistory);

  const clearPopupMonitor = useCallback(() => {
    if (popupMonitorRef.current !== null) {
      window.clearInterval(popupMonitorRef.current);
      popupMonitorRef.current = null;
    }
  }, []);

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
          const pending = localHistoryRepository.getPendingMigrationRounds(
            historyRes.player.discordUserId,
          );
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

  // Initial session hydration + URL fallback + challenge & invite deep-link handling
  useEffect(() => {
    let active = true;

    const bootstrapAuth = async () => {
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

      try {
        const session = await fetchCurrentSession();
        if (active && session.authenticated && session.player) {
          await loadAuthenticatedState(session.player, false);
        }
      } catch {
        // Stay gracefully in Guest Mode when unauthenticated or offline
      }
    };

    void bootstrapAuth();
    return () => {
      active = false;
      clearPopupMonitor();
    };
  }, [
    clearPopupMonitor,
    loadAuthenticatedState,
    restorePendingChallengeDestination,
  ]);

  // Listen for OAuth completion postMessage from Discord popup
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (!isAllowedPostMessageOrigin(event.origin)) return;
      const data = event.data as
        | { type?: string; authCode?: string; message?: string }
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
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    clearPopupMonitor,
    loadAuthenticatedState,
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

        // Reset spinner cleanly if the user closes the popup without completing sign-in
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
    if (view === 'PROFILE') {
      setView('HOME');
    }
  }, [view]);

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
        player.discordUserId,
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
        player.discordUserId,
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
    const pool = getActiveQuestionPool(SUI_QUESTION_BANK);
    const seenIds = localSeenQuestionsRepository.getSeenIds();
    const startedIso = new Date().toISOString();
    setActiveChallengeId(null);
    setChallengeActionError(null);
    setPendingSoloRetry(null);

    if (player) {
      setIsStartingGame(true);
      setAuthError(null);
      try {
        const started = await startAuthenticatedRound(seenIds);
        localSeenQuestionsRepository.recordSeenIds(
          started.questions.map((q) => q.id),
          pool.length,
        );
        setActiveSessionId(started.sessionId);
        setRoundStartedAt(started.startedAt);
        setActiveQuestions(started.questions);
        setLatestResult(null);
        setSaveStatus('saving');
        setSaveError(null);
        setRoundKey((prev) => prev + 1);
        setView('PLAYING');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        return;
      } catch (err) {
        setAuthError(
          err instanceof Error
            ? `Unable to start verified round: ${err.message}`
            : 'Unable to start verified server round.',
        );
        return;
      } finally {
        setIsStartingGame(false);
      }
    }

    // Immediate zero-friction guest round
    const selected = selectRoundQuestions(pool, QUESTIONS_PER_ROUND, {
      seenIds,
    });
    localSeenQuestionsRepository.recordSeenIds(
      selected.map((q) => q.id),
      pool.length,
    );
    setActiveSessionId(null);
    setRoundStartedAt(startedIso);
    setActiveQuestions(selected);
    setLatestResult(null);
    setSaveStatus('guest_local');
    setSaveError(null);
    setRoundKey((prev) => prev + 1);
    setView('PLAYING');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [player]);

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
        setRoundStartedAt(started.startedAt);
        setActiveQuestions(started.questions);
        setLatestResult(null);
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

  const handleCompleteRound = useCallback(
    async (records: AnswerRecord[]) => {
      const answersPayload = records.map((rec) => ({
        questionId: rec.questionId,
        selectedLabel: rec.selectedLabel,
        elapsedMs: rec.responseTimeMs,
      }));

      if (player && activeSessionId && activeChallengeId) {
        const completedChallengeId = activeChallengeId;
        const completedSessionId = activeSessionId;
        setChallengeActionError(null);
        setPendingChallengeRetry({
          challengeId: completedChallengeId,
          sessionId: completedSessionId,
          answers: answersPayload,
        });
        setActiveChallengeId(null);
        setActiveSessionId(null);
        setSelectedChallengeId(completedChallengeId);
        syncChallengeUrl(completedChallengeId);

        try {
          const response = await completeChallengeRound(
            completedChallengeId,
            completedSessionId,
            answersPayload,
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

      if (player && activeSessionId) {
        const completedSessionId = activeSessionId;
        const optimisticResult = calculateRoundResult(
          records,
          new Date().toISOString(),
          completedSessionId,
        );
        setPendingSoloRetry({
          sessionId: completedSessionId,
          answers: answersPayload,
        });
        setLatestResult(optimisticResult);
        setSaveStatus('saving');
        setSaveError(null);
        setView('RESULTS');
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });

        try {
          const response = await completeAuthenticatedRound(
            completedSessionId,
            answersPayload,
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

      // Guest round saved locally on device
      const result = calculateRoundResult(records);
      const updatedHistory = localHistoryRepository.saveRound(
        result,
        roundStartedAt,
      );
      setGuestHistory(updatedHistory);
      setLatestResult(result);
      setSaveStatus('guest_local');
      setSaveError(null);
      setView('RESULTS');
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [activeChallengeId, activeSessionId, player, roundStartedAt],
  );

  const handleRetrySoloSave = useCallback(async () => {
    if (!player || !pendingSoloRetry || isRetryingSoloSave) return;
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
  }, [isRetryingSoloSave, pendingSoloRetry, player]);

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

  const handleNavigate = useCallback((nextView: GameView) => {
    setChallengeActionError(null);
    if (nextView !== 'CHALLENGES') {
      syncChallengeUrl(null);
    } else {
      syncChallengeUrl(selectedChallengeId);
    }
    setView(nextView);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [selectedChallengeId]);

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
        isMuted={isMuted}
        onToggleMute={handleToggleMute}
        onCompleteRound={handleCompleteRound}
        onExit={handleExitActiveRound}
      />
    );
  }

  const unmigratedForCurrentPlayer = player
    ? localHistoryRepository.getPendingMigrationRounds(player.discordUserId)
    : [];

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#040812] text-slate-50">
      <TopBar
        currentView={view}
        player={player}
        isConnectingDiscord={isConnectingDiscord}
        onNavigate={handleNavigate}
        onStartGame={startNewRound}
        onConnectDiscord={handleTriggerConnectDiscord}
        onLogout={handleLogout}
        isMuted={isMuted}
        onToggleMute={handleToggleMute}
      />

      {view === 'HOME' && (
        <HomeScreen
          stats={guestStats}
          player={player}
          questionBankCount={activePool.length}
          isStartingGame={isStartingGame}
          isConnectingDiscord={isConnectingDiscord}
          authError={authError}
          invitePreview={invitePreview}
          onDismissInvite={() => setInvitePreview(null)}
          onDismissAuthError={() => setAuthError(null)}
          onConnectDiscord={handleTriggerConnectDiscord}
          onOpenProfile={() => handleNavigate('PROFILE')}
          onStartGame={startNewRound}
          onNavigate={handleNavigate}
        />
      )}

      {view === 'RESULTS' && latestResult && (
        <ResultsScreen
          result={latestResult}
          player={player}
          inviteUrl={playerInvite ? buildInviteUrl(playerInvite.inviteCode) : null}
          saveStatus={saveStatus}
          saveError={saveError}
          isRetryingSave={isRetryingSoloSave}
          isConnectingDiscord={isConnectingDiscord}
          onRetrySave={pendingSoloRetry ? () => void handleRetrySoloSave() : undefined}
          onConnectDiscord={handleTriggerConnectDiscord}
          onOpenProfile={() => handleNavigate('PROFILE')}
          onOpenLeaderboard={() => handleNavigate('LEADERBOARD')}
          onOpenChallenges={handleOpenChallengesHub}
          onPlayAgain={startNewRound}
          onGoHome={() => handleNavigate('HOME')}
        />
      )}

      {view === 'RESULTS' && !latestResult && (
        <HomeScreen
          stats={guestStats}
          player={player}
          questionBankCount={activePool.length}
          isStartingGame={isStartingGame}
          isConnectingDiscord={isConnectingDiscord}
          authError={authError}
          invitePreview={invitePreview}
          onDismissInvite={() => setInvitePreview(null)}
          onDismissAuthError={() => setAuthError(null)}
          onConnectDiscord={handleTriggerConnectDiscord}
          onOpenProfile={() => handleNavigate('PROFILE')}
          onStartGame={startNewRound}
          onNavigate={handleNavigate}
        />
      )}

      {view === 'HOW_TO_PLAY' && (
        <HowToPlayScreen
          onStartGame={startNewRound}
          onGoHome={() => handleNavigate('HOME')}
        />
      )}

      {view === 'HISTORY' && (
        <HistoryScreen
          player={player}
          persistedGames={persistedGames}
          isLoadingPersisted={isLoadingHistory}
          guestHistory={guestHistory}
          guestStats={guestStats}
          isConnectingDiscord={isConnectingDiscord}
          onConnectDiscord={handleTriggerConnectDiscord}
          onOpenProfile={() => handleNavigate('PROFILE')}
          onClearGuestHistory={handleClearGuestHistory}
          onStartGame={startNewRound}
        />
      )}

      {view === 'PROFILE' && player && (
        <ProfileScreen
          player={player}
          games={persistedGames}
          playerInvite={playerInvite}
          isLoadingHistory={isLoadingHistory}
          pendingGuestCount={unmigratedForCurrentPlayer.length}
          onUpdateProfile={handleUpdateProfile}
          onOpenMigration={() => {
            setPendingMigrationRounds(unmigratedForCurrentPlayer);
            setMigrationError(null);
            setShowMigrationModal(true);
          }}
          onLogout={handleLogout}
          onStartGame={startNewRound}
          onOpenLeaderboard={() => handleNavigate('LEADERBOARD')}
          onOpenChallenges={handleOpenChallengesHub}
        />
      )}

      {view === 'PROFILE' && !player && (
        <HomeScreen
          stats={guestStats}
          player={null}
          questionBankCount={activePool.length}
          isStartingGame={isStartingGame}
          isConnectingDiscord={isConnectingDiscord}
          authError={authError}
          invitePreview={invitePreview}
          onDismissInvite={() => setInvitePreview(null)}
          onDismissAuthError={() => setAuthError(null)}
          onConnectDiscord={handleTriggerConnectDiscord}
          onOpenProfile={() => handleNavigate('PROFILE')}
          onStartGame={startNewRound}
          onNavigate={handleNavigate}
        />
      )}

      {view === 'LEADERBOARD' && (
        <LeaderboardScreen
          player={player}
          guestStats={guestStats}
          isConnectingDiscord={isConnectingDiscord}
          onConnectDiscord={handleTriggerConnectDiscord}
          onStartGame={startNewRound}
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
            selectedChallengeId={selectedChallengeId}
            refreshTrigger={challengeRefreshNonce}
            isConnectingDiscord={isConnectingDiscord}
            isStartingChallenge={isStartingChallenge}
            onConnectDiscord={(pendingId) =>
              void handleConnectDiscord(pendingId)
            }
            onSelectChallenge={handleSelectChallenge}
            onStartChallengePlay={(id) => void handleStartChallengePlay(id)}
            onPlaySolo={startNewRound}
          />
        </>
      )}

      {view === 'ABOUT' && (
        <AboutScreen
          questionBankCount={activePool.length}
          onStartGame={startNewRound}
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
