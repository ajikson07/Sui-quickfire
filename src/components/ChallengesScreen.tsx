import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Bell,
  BellRing,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Share2,
  ShieldCheck,
  Swords,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  acceptFriendChallenge,
  createFriendChallenge,
  declineFriendChallenge,
  fetchChallengeDetail,
  fetchOnChainChallengeDetail,
  fetchOnChainChallenges,
  fetchPlayerChallenges,
  prepareOnChainChallenge,
  scheduleOnChainChallenge,
  updateChallengeSchedule,
} from '../api/client';
import {
  getSuiTestnetTxUrl,
  shortenSuiAddress,
} from '../sui/constants';
import {
  buildGoogleCalendarUrl,
  CHALLENGE_GRACE_WINDOW_MS,
  formatCountdownDuration,
  formatWindowRange,
  getMatchReminders,
  REMINDERS_CHANGED_EVENT,
  removeMatchReminder,
  saveMatchReminder,
} from '../utils/challengeSchedule';
import { CreateChallengeModal } from './CreateChallengeModal';
import {
  buildAcceptChallengeTx,
  buildClaimChallengeWinBadgeTx,
  buildCreateChallengeTx,
  buildCreateProfileTx,
  buildDeclineChallengeTx,
} from '../sui/transactions';
import { executeZkLoginTransaction } from '../sui/zkloginClient';
import type {
  ChallengeDetail,
  ChallengeScoreAttestationPayload,
  ChallengeSummary,
  OnChainChallengeDetail,
  OnChainPlayerProfile,
  PlayerProfile,
  ZkLoginSessionState,
} from '../types/game';
import {
  formatScheduledDateTime,
  type RenderChallengePosterParams,
} from '../utils/challengeGraphics';
import {
  buildChallengeInviteMessage,
  buildChallengeUrl,
  buildDiscordCommunityShareMessage,
  canNativeShareUrl,
  shareLinkNatively,
} from '../utils/share';
import { DiscordMark } from './DiscordMark';
import { PlayerAvatar } from './PlayerAvatar';
import { ShareChallengeModal } from './ShareChallengeModal';
import { SuiLogo } from './SuiLogo';
import {
  AlertBanner,
  EmptyState,
  PageHeader,
  SegmentedTabs,
  SurfacePanel,
} from './ui/QuickfireUI';

type ChallengeArenaMode = 'sui_testnet' | 'discord_offchain';

interface ChallengesScreenProps {
  player: PlayerProfile | null;
  zkLogin: ZkLoginSessionState;
  onChainProfile: OnChainPlayerProfile | null;
  proverConfigured: boolean;
  selectedChallengeId: string | null;
  refreshTrigger?: number;
  pendingOnChainAttestations: Record<string, ChallengeScoreAttestationPayload>;
  isConnectingDiscord: boolean;
  isConnectingZkLogin: boolean;
  isStartingChallenge: boolean;
  discordEntryBlocked?: boolean;
  onRequireDiscordSetup?: () => void;
  onConnectDiscord: (pendingChallengeId?: string) => void;
  onConnectZkLogin: () => void;
  onRefreshOnChainProfile: () => Promise<OnChainPlayerProfile | null>;
  onSubmitChallengeAttestation: (
    challengeId: string,
    attestation: ChallengeScoreAttestationPayload,
  ) => Promise<string | null>;
  onSelectChallenge: (challengeId: string | null) => void;
  onStartChallengePlay: (challengeId: string) => void;
  onStartOnChainChallengePlay: (challengeId: string) => void;
  onPlaySolo: () => void;
}

function formatDateTime(isoOrMs: string | number): string {
  try {
    return new Date(isoOrMs).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return String(isoOrMs);
  }
}

function buildShareUrl(challengeId: string): string {
  return buildChallengeUrl(challengeId);
}

function formatStatusLabel(status: ChallengeSummary['status']): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'pending':
      return { label: 'Waiting for opponent', className: 'text-amber-300' };
    case 'accepted':
      return { label: 'Match in progress', className: 'text-[#4DA2FF]' };
    case 'completed':
      return { label: 'Completed', className: 'text-emerald-400' };
    case 'declined':
      return { label: 'Declined', className: 'text-rose-400' };
    case 'expired':
      return { label: 'Expired', className: 'text-slate-500' };
  }
}

function canViewerShareChallengeGraphic(
  status: ChallengeSummary['status'],
  viewerRole:
    | ChallengeSummary['viewerRole']
    | OnChainChallengeDetail['viewerRole'],
): boolean {
  if (status === 'pending') {
    return viewerRole === 'creator';
  }
  if (status === 'accepted' || status === 'completed') {
    return viewerRole === 'creator' || viewerRole === 'opponent';
  }
  return false;
}

interface ScheduledMatchWindowCardProps {
  challengeId: string;
  title: string;
  shareUrl: string;
  startMs: number;
  endMs: number;
  nowMs: number;
  status: ChallengeSummary['status'];
  viewerHasPlayed?: boolean;
  forfeitWinner?: 'creator' | 'opponent' | null;
  winnerName?: string | null;
}

function ScheduledMatchWindowCard({
  challengeId,
  title,
  shareUrl,
  startMs,
  endMs,
  nowMs,
  status,
  viewerHasPlayed = false,
  forfeitWinner,
  winnerName,
}: ScheduledMatchWindowCardProps) {
  const windowLabel = formatWindowRange(startMs, endMs);
  const isBeforeStart = nowMs < startMs;
  const isWindowOpen = nowMs >= startMs && nowMs < endMs;
  const isActive = status === 'pending' || status === 'accepted';
  const [isReminderSet, setIsReminderSet] = useState<boolean>(() =>
    getMatchReminders().some((r) => r.challengeId === challengeId),
  );
  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported',
  );

  useEffect(() => {
    const sync = () => {
      setIsReminderSet(
        getMatchReminders().some((r) => r.challengeId === challengeId),
      );
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setNotifPermission(window.Notification.permission);
      }
    };
    sync();
    window.addEventListener(REMINDERS_CHANGED_EVENT, sync);
    return () => window.removeEventListener(REMINDERS_CHANGED_EVENT, sync);
  }, [challengeId]);

  useEffect(() => {
    if ((!isActive || viewerHasPlayed) && isReminderSet) {
      removeMatchReminder(challengeId);
    }
  }, [challengeId, isActive, isReminderSet, viewerHasPlayed]);

  const googleCalendarUrl = buildGoogleCalendarUrl({
    title,
    description: `1v1 Sui Quickfire Match (1-hour play window: ${windowLabel})`,
    url: shareUrl,
    startMs,
    endMs,
  });

  const handleToggleReminder = async () => {
    if (isReminderSet) {
      removeMatchReminder(challengeId);
      setIsReminderSet(false);
      return;
    }

    saveMatchReminder({
      challengeId,
      title,
      url: shareUrl,
      startMs,
      endMs,
    });
    setIsReminderSet(true);

    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'default'
    ) {
      try {
        const result = await window.Notification.requestPermission();
        setNotifPermission(result);
      } catch {
        // Ignore restricted iframe permission errors; in-app reminder still works
      }
    }
  };

  if (status === 'completed' && forfeitWinner) {
    return (
      <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/[0.08] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <Trophy className="h-3.5 w-3.5" />
            <span>Forfeit Win · 1-Hour Window Expired</span>
          </div>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
            <strong className="text-white">{winnerName || 'Winner'}</strong>{' '}
            completed the match within the scheduled window while the opponent
            did not show up.
          </p>
          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
            Window: {windowLabel}
          </div>
        </div>
      </div>
    );
  }

  if (!isActive) {
    return (
      <div className="rounded-2xl border border-white/[0.1] bg-[#040915]/85 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs text-slate-300">
          <Calendar className="h-4 w-4 text-[#4DA2FF] shrink-0" />
          <div>
            <span className="font-semibold text-slate-100">
              Scheduled 1-Hour Window:
            </span>{' '}
            <span className="font-mono tabular-nums">{windowLabel}</span>
          </div>
        </div>
      </div>
    );
  }

  if (isBeforeStart) {
    return (
      <div className="rounded-2xl border border-amber-400/35 bg-amber-500/[0.08] p-4 sm:p-5 space-y-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>
              Play Locked · Starts in{' '}
              <span className="font-mono tabular-nums">
                {formatCountdownDuration(startMs - nowMs)}
              </span>
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
            Scheduled window:{' '}
            <strong className="font-mono text-white tabular-nums">
              {windowLabel}
            </strong>
            . Both players get a 1-hour grace window once the match opens.
          </p>
          {isReminderSet && (
            <p className="text-[11px] text-emerald-300">
              {notifPermission === 'granted'
                ? 'Browser notification + in-app alert armed for 10m before start and match open.'
                : 'In-app sound & alert armed for 10m before start and match open.'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleReminder()}
            className={`inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3.5 text-xs font-bold whitespace-nowrap transition-colors ${
              isReminderSet
                ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                : 'border-amber-300/45 bg-amber-400/15 text-amber-100 hover:bg-amber-400/25'
            }`}
          >
            {isReminderSet ? (
              <BellRing className="h-3.5 w-3.5" />
            ) : (
              <Bell className="h-3.5 w-3.5" />
            )}
            <span>{isReminderSet ? 'Reminder Set' : 'Remind Me'}</span>
          </button>

          <a
            href={googleCalendarUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#081020] px-3.5 text-xs font-bold text-[#7CC0FF] hover:border-[#4DA2FF] hover:text-white whitespace-nowrap"
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>Add to Google Calendar</span>
            <ExternalLink className="h-3 w-3 opacity-80" />
          </a>
        </div>
      </div>
    );
  }

  if (isWindowOpen) {
    return (
      <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/[0.08] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>
              Match Window Open ·{' '}
              <span className="font-mono tabular-nums">
                {formatCountdownDuration(endMs - nowMs)} left
              </span>
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
            {viewerHasPlayed
              ? `You completed your round. Waiting for opponent before the 1-hour window closes (${windowLabel}).`
              : `1-hour play window (${windowLabel}). Complete your round before the deadline to avoid forfeiting.`}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-rose-500/35 bg-rose-500/[0.08] p-4 sm:p-5 space-y-1">
      <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-rose-300">
        <Clock className="h-3.5 w-3.5" />
        <span>1-Hour Window Closed</span>
      </div>
      <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
        The scheduled window ({windowLabel}) has ended.
      </p>
    </div>
  );
}

export function ChallengesScreen({
  player,
  zkLogin,
  onChainProfile,
  proverConfigured,
  selectedChallengeId,
  refreshTrigger = 0,
  pendingOnChainAttestations,
  isConnectingDiscord: _isConnectingDiscord,
  isConnectingZkLogin,
  isStartingChallenge,
  discordEntryBlocked = false,
  onRequireDiscordSetup,
  onConnectDiscord: _onConnectDiscord,
  onConnectZkLogin,
  onRefreshOnChainProfile,
  onSubmitChallengeAttestation,
  onSelectChallenge,
  onStartChallengePlay,
  onStartOnChainChallengePlay,
  onPlaySolo,
}: ChallengesScreenProps) {
  const isOnChainSelectedId = Boolean(
    selectedChallengeId && selectedChallengeId.startsWith('0x'),
  );
  const [arenaMode, setArenaMode] = useState<ChallengeArenaMode>(() =>
    selectedChallengeId && !selectedChallengeId.startsWith('0x')
      ? 'discord_offchain'
      : 'sui_testnet',
  );

  // Sync tab when navigating directly to a challenge URL
  useEffect(() => {
    if (selectedChallengeId) {
      setArenaMode(
        selectedChallengeId.startsWith('0x')
          ? 'sui_testnet'
          : 'discord_offchain',
      );
    }
  }, [selectedChallengeId]);

  // -------------------------------------------------------------------------
  // Discord Off-Chain Challenge State
  // -------------------------------------------------------------------------
  const [challenges, setChallenges] = useState<ChallengeSummary[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  const [detail, setDetail] = useState<ChallengeDetail | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isAccepting, setIsAccepting] = useState(false);
  const [isDeclining, setIsDeclining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [shareModalTarget, setShareModalTarget] = useState<{
    posterParams: Omit<RenderChallengePosterParams, 'format'>;
    canEditSchedule: boolean;
    friendChallengeId: string | null;
  } | null>(null);

  // -------------------------------------------------------------------------
  // On-Chain 1v1 Challenge State
  // -------------------------------------------------------------------------
  const [onChainChallenges, setOnChainChallenges] = useState<
    OnChainChallengeDetail[]
  >([]);
  const [isLoadingOnChainList, setIsLoadingOnChainList] = useState(false);
  const [onChainDetail, setOnChainDetail] =
    useState<OnChainChallengeDetail | null>(null);
  const [isLoadingOnChainDetail, setIsLoadingOnChainDetail] = useState(false);
  const [onChainBusyAction, setOnChainBusyAction] = useState<string | null>(
    null,
  );
  const [onChainError, setOnChainError] = useState<string | null>(null);
  const [onChainSuccessDigest, setOnChainSuccessDigest] = useState<
    string | null
  >(null);
  const [createModalMode, setCreateModalMode] = useState<
    'onchain' | 'friend' | null
  >(null);
  const [createModalError, setCreateModalError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const loadList = useCallback(async () => {
    if (!player) {
      setChallenges([]);
      return;
    }
    setIsLoadingList(true);
    try {
      const res = await fetchPlayerChallenges();
      setChallenges(res.challenges);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load your challenges.',
      );
    } finally {
      setIsLoadingList(false);
    }
  }, [player]);

  const loadDetail = useCallback(async (challengeId: string) => {
    setIsLoadingDetail(true);
    setError(null);
    setShareNote(null);
    try {
      const res = await fetchChallengeDetail(challengeId);
      setDetail(res.challenge);
    } catch (err) {
      setDetail(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load challenge details.',
      );
    } finally {
      setIsLoadingDetail(false);
    }
  }, []);

  const loadOnChainList = useCallback(async () => {
    setIsLoadingOnChainList(true);
    setOnChainError(null);
    try {
      const res = await fetchOnChainChallenges(zkLogin.suiAddress);
      setOnChainChallenges(res.challenges);
    } catch (err) {
      setOnChainError(
        err instanceof Error
          ? err.message
          : 'Unable to fetch on-chain challenges.',
      );
    } finally {
      setIsLoadingOnChainList(false);
    }
  }, [zkLogin.suiAddress]);

  const loadOnChainDetail = useCallback(async (challengeId: string) => {
    setIsLoadingOnChainDetail(true);
    setOnChainError(null);
    try {
      const res = await fetchOnChainChallengeDetail(challengeId);
      setOnChainDetail(res.challenge);
    } catch (err) {
      setOnChainDetail(null);
      setOnChainError(
        err instanceof Error
          ? err.message
          : 'Unable to load on-chain challenge.',
      );
    } finally {
      setIsLoadingOnChainDetail(false);
    }
  }, []);

  useEffect(() => {
    if (selectedChallengeId) {
      if (isOnChainSelectedId) {
        void loadOnChainDetail(selectedChallengeId);
      } else {
        void loadDetail(selectedChallengeId);
      }
    } else {
      setDetail(null);
      setOnChainDetail(null);
      if (arenaMode === 'sui_testnet') {
        void loadOnChainList();
      } else {
        void loadList();
      }
    }
  }, [
    arenaMode,
    isOnChainSelectedId,
    loadDetail,
    loadList,
    loadOnChainDetail,
    loadOnChainList,
    player?.id,
    zkLogin.suiAddress,
    refreshTrigger,
    selectedChallengeId,
  ]);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2200);
  };

  const handleCopyLink = async (challengeId: string) => {
    const shareUrl = buildShareUrl(challengeId);
    setShareNote(null);
    try {
      await navigator.clipboard.writeText(shareUrl);
      markCopied(`link:${challengeId}`);
    } catch {
      setError(`Copy this challenge link manually: ${shareUrl}`);
    }
  };

  const handleCopyDiscordInvite = async (
    challengeId: string,
    creatorName: string,
  ) => {
    const shareUrl = buildShareUrl(challengeId);
    const discordPost = buildDiscordCommunityShareMessage({
      gameUrl: shareUrl,
      challengeUrl: shareUrl,
      challengeCreatorName: creatorName,
    });
    setShareNote(null);
    try {
      await navigator.clipboard.writeText(discordPost);
      markCopied(`discord:${challengeId}`);
    } catch {
      setError(`Copy this Discord invite manually:\n${discordPost}`);
    }
  };

  const handleNativeShare = async (
    challengeId: string,
    creatorName: string,
  ) => {
    const shareUrl = buildShareUrl(challengeId);
    const inviteText = buildChallengeInviteMessage({
      creatorName,
      shareUrl,
      challengeId,
    });
    setShareNote(null);

    if (canNativeShareUrl()) {
      const outcome = await shareLinkNatively({
        title: `${creatorName}'s SUI QUICKFIRE Challenge`,
        text: inviteText,
        url: shareUrl,
      });
      if (outcome === 'shared') {
        setShareNote('Challenge invitation shared.');
        return;
      }
      if (outcome === 'cancelled') {
        return;
      }
    }

    try {
      await navigator.clipboard.writeText(inviteText);
      markCopied(`invite:${challengeId}`);
      setShareNote(
        'Native share sheet is unavailable here. Challenge invitation copied to clipboard.',
      );
    } catch {
      setError(`Copy this challenge invite manually: ${shareUrl}`);
    }
  };

  const openOnChainShareModal = (item: OnChainChallengeDetail) => {
    const posterState =
      item.status === 'completed'
        ? 'completed'
        : item.status === 'accepted' || Boolean(item.opponent)
          ? 'accepted'
          : 'open';

    setShareModalTarget({
      canEditSchedule: false,
      friendChallengeId: null,
      posterParams: {
        challengeId: item.challengeId,
        state: posterState,
        kindLabel: 'On-Chain 1v1 Duel',
        challenger: {
          displayName:
            item.creatorDisplayName ||
            `Sui ${shortenSuiAddress(item.creator, 4, 8)}`,
          avatarUrl: item.creatorAvatarUrl,
          discordAvatarUrl: item.creatorDiscordAvatarUrl,
          customAvatarPreset: item.creatorAvatarPreset,
          suiAddress: item.creator,
          score: item.creatorResult?.score ?? null,
        },
        opponent: item.opponent
          ? {
              displayName:
                item.opponentDisplayName ||
                `Sui ${shortenSuiAddress(item.opponent, 4, 8)}`,
              avatarUrl: item.opponentAvatarUrl,
              discordAvatarUrl: item.opponentDiscordAvatarUrl,
              customAvatarPreset: item.opponentAvatarPreset,
              suiAddress: item.opponent,
              score: item.opponentResult?.score ?? null,
            }
          : item.targetOpponent
            ? {
                displayName: `Invited ${shortenSuiAddress(item.targetOpponent, 4, 8)}`,
                suiAddress: item.targetOpponent,
              }
            : null,
        winner: item.winner,
        scheduledAt: item.scheduledAtMs
          ? new Date(item.scheduledAtMs).toISOString()
          : null,
        shareUrl: buildShareUrl(item.challengeId),
        questionCount: item.questionIds.length || 10,
        secondsPerQuestion: 5,
      },
    });
  };

  const openFriendShareModal = (item: ChallengeSummary | ChallengeDetail) => {
    const posterState =
      item.status === 'completed'
        ? 'completed'
        : item.status === 'accepted' || Boolean(item.opponent)
          ? 'accepted'
          : 'open';

    setShareModalTarget({
      canEditSchedule:
        item.viewerRole === 'creator' &&
        (item.status === 'pending' || item.status === 'accepted'),
      friendChallengeId: item.id,
      posterParams: {
        challengeId: item.id,
        state: posterState,
        kindLabel: '1v1 Friend Challenge',
        challenger: {
          displayName: item.creator.effectiveDisplayName,
          avatarUrl: item.creator.avatarUrl,
          discordAvatarUrl: item.creator.discordAvatarUrl,
          customAvatarPreset: item.creator.customAvatarPreset,
          suiAddress: item.creator.suiAddress,
          discordUsername: item.creator.discordUsername,
          score: item.creatorSummary?.finalScore ?? null,
        },
        opponent: item.opponent
          ? {
              displayName: item.opponent.effectiveDisplayName,
              avatarUrl: item.opponent.avatarUrl,
              discordAvatarUrl: item.opponent.discordAvatarUrl,
              customAvatarPreset: item.opponent.customAvatarPreset,
              suiAddress: item.opponent.suiAddress,
              discordUsername: item.opponent.discordUsername,
              score: item.opponentSummary?.finalScore ?? null,
            }
          : null,
        winner: item.winner,
        scheduledAt: item.scheduledAt ?? null,
        shareUrl: buildShareUrl(item.id),
        questionCount: item.questionCount || 10,
        secondsPerQuestion:
          'secondsPerQuestion' in item &&
          typeof item.secondsPerQuestion === 'number'
            ? item.secondsPerQuestion
            : 5,
      },
    });
  };

  const handleSaveFriendSchedule = async (scheduledAtIso: string | null) => {
    if (!shareModalTarget?.friendChallengeId) return;
    const challengeId = shareModalTarget.friendChallengeId;
    const { challenge } = await updateChallengeSchedule(
      challengeId,
      scheduledAtIso,
    );
    setDetail((prev) => (prev && prev.id === challenge.id ? challenge : prev));
    setChallenges((prev) =>
      prev.map((row) =>
        row.id === challenge.id
          ? {
              ...row,
              scheduledAt: challenge.scheduledAt,
              scheduledWindowEndsAt: challenge.scheduledWindowEndsAt,
              expiresAt: challenge.expiresAt,
            }
          : row,
      ),
    );
    setShareModalTarget((prev) =>
      prev && prev.friendChallengeId === challenge.id
        ? {
            ...prev,
            posterParams: {
              ...prev.posterParams,
              scheduledAt: challenge.scheduledAt ?? null,
            },
          }
        : prev,
    );
  };

  // Friend Off-Chain Handlers
  const handleCreateChallenge = async (scheduledAtIso: string | null) => {
    if (discordEntryBlocked) {
      onRequireDiscordSetup?.();
      return;
    }
    setError(null);
    setCreateModalError(null);
    setIsCreating(true);
    try {
      const { challenge } = await createFriendChallenge({
        scheduledAt: scheduledAtIso,
      });
      if (challenge.scheduledAt) {
        const startMs = Date.parse(challenge.scheduledAt);
        if (Number.isFinite(startMs) && startMs > Date.now()) {
          const endMs = challenge.scheduledWindowEndsAt
            ? Date.parse(challenge.scheduledWindowEndsAt)
            : startMs + CHALLENGE_GRACE_WINDOW_MS;
          saveMatchReminder({
            challengeId: challenge.id,
            title: `SUI QUICKFIRE Match: ${challenge.creator.effectiveDisplayName}`,
            url: buildShareUrl(challenge.id),
            startMs,
            endMs: Number.isFinite(endMs)
              ? endMs
              : startMs + CHALLENGE_GRACE_WINDOW_MS,
          });
        }
      }
      setDetail(challenge);
      setCreateModalMode(null);
      onSelectChallenge(challenge.id);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to create challenge.';
      setError(msg);
      setCreateModalError(msg);
    } finally {
      setIsCreating(false);
    }
  };

  const handleAccept = async (challengeId: string) => {
    if (discordEntryBlocked) {
      onRequireDiscordSetup?.();
      return;
    }
    setError(null);
    setIsAccepting(true);
    try {
      const { challenge } = await acceptFriendChallenge(challengeId);
      if (challenge.scheduledAt) {
        const startMs = Date.parse(challenge.scheduledAt);
        if (Number.isFinite(startMs) && startMs > Date.now()) {
          const endMs = challenge.scheduledWindowEndsAt
            ? Date.parse(challenge.scheduledWindowEndsAt)
            : startMs + CHALLENGE_GRACE_WINDOW_MS;
          saveMatchReminder({
            challengeId: challenge.id,
            title: `SUI QUICKFIRE Match: ${challenge.creator.effectiveDisplayName}${challenge.opponent ? ` vs ${challenge.opponent.effectiveDisplayName}` : ''}`,
            url: buildShareUrl(challenge.id),
            startMs,
            endMs: Number.isFinite(endMs)
              ? endMs
              : startMs + CHALLENGE_GRACE_WINDOW_MS,
          });
        }
      }
      setDetail(challenge);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to accept challenge.',
      );
    } finally {
      setIsAccepting(false);
    }
  };

  const handleDecline = async (challengeId: string) => {
    setError(null);
    setIsDeclining(true);
    try {
      const { challenge } = await declineFriendChallenge(challengeId);
      setDetail(challenge);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to decline challenge.',
      );
    } finally {
      setIsDeclining(false);
    }
  };

  // On-Chain Testnet Helpers
  const ensureOnChainProfileId = useCallback(async (): Promise<string> => {
    if (!zkLogin.authenticated || !zkLogin.suiAddress) {
      throw new Error(
        'Sign in with zkLogin to play ranked on-chain 1v1 challenges.',
      );
    }
    if (onChainProfile?.profileId) {
      return onChainProfile.profileId;
    }
    const fresh = await onRefreshOnChainProfile();
    if (fresh?.profileId) {
      return fresh.profileId;
    }

    const createProfileTx = buildCreateProfileTx({
      displayName:
        player?.effectiveDisplayName ||
        `Sui ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`,
      avatarPreset: player?.customAvatarPreset || 'sui_droplet',
    });
    await executeZkLoginTransaction({
      tx: createProfileTx,
      senderAddress: zkLogin.suiAddress,
    });
    let created: OnChainPlayerProfile | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      created = await onRefreshOnChainProfile();
      if (created?.profileId) break;
      await new Promise((r) => setTimeout(r, 900));
    }
    if (!created?.profileId) {
      throw new Error(
        'Created on-chain profile transaction, but could not load the profile yet. Please retry.',
      );
    }
    return created.profileId;
  }, [
    onChainProfile?.profileId,
    onRefreshOnChainProfile,
    player?.customAvatarPreset,
    player?.effectiveDisplayName,
    zkLogin.authenticated,
    zkLogin.suiAddress,
  ]);

  const handleCreateOnChainChallenge = async (
    scheduledAtIso: string | null,
  ) => {
    if (discordEntryBlocked) {
      onRequireDiscordSetup?.();
      return;
    }
    if (!zkLogin.authenticated || !zkLogin.suiAddress) {
      onConnectZkLogin();
      return;
    }

    setOnChainError(null);
    setCreateModalError(null);
    setOnChainSuccessDigest(null);
    setOnChainBusyAction('create');
    try {
      const previousIds = new Set(onChainChallenges.map((c) => c.challengeId));
      const profileId = await ensureOnChainProfileId();
      const prepared = await prepareOnChainChallenge();
      const tx = buildCreateChallengeTx({
        creatorProfileId: profileId,
        questionIds: prepared.questionIds,
        bankVersion: prepared.bankVersion,
        targetOpponent: null,
      });
      const { digest } = await executeZkLoginTransaction({
        tx,
        senderAddress: zkLogin.suiAddress,
      });
      setOnChainSuccessDigest(digest);

      let latestChallenges: OnChainChallengeDetail[] = [];
      let newest: OnChainChallengeDetail | undefined;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, 700));
        }
        const listRes = await fetchOnChainChallenges(zkLogin.suiAddress);
        latestChallenges = listRes.challenges;
        newest =
          latestChallenges.find(
            (c) =>
              c.creator.toLowerCase() === zkLogin.suiAddress?.toLowerCase() &&
              !previousIds.has(c.challengeId),
          ) ??
          latestChallenges.find(
            (c) =>
              c.creator.toLowerCase() === zkLogin.suiAddress?.toLowerCase(),
          );
        if (newest && !previousIds.has(newest.challengeId)) break;
      }

      if (newest && scheduledAtIso) {
        try {
          const scheduledRes = await scheduleOnChainChallenge(
            newest.challengeId,
            scheduledAtIso,
          );
          newest = scheduledRes.challenge;
          latestChallenges = latestChallenges.map((c) =>
            c.challengeId === newest!.challengeId ? newest! : c,
          );
          if (newest.scheduledAtMs && newest.scheduledAtMs > Date.now()) {
            saveMatchReminder({
              challengeId: newest.challengeId,
              title: `SUI QUICKFIRE Duel: ${
                newest.creatorDisplayName ||
                shortenSuiAddress(newest.creator, 4, 8)
              }`,
              url: buildShareUrl(newest.challengeId),
              startMs: newest.scheduledAtMs,
              endMs:
                newest.windowEndsAtMs ??
                newest.scheduledAtMs + CHALLENGE_GRACE_WINDOW_MS,
            });
          }
        } catch (schedErr) {
          setOnChainError(
            schedErr instanceof Error
              ? `Duel created, but schedule was not saved: ${schedErr.message}`
              : 'Duel created, but schedule could not be saved.',
          );
        }
      }

      setOnChainChallenges(latestChallenges);
      setCreateModalMode(null);
      if (newest) {
        setOnChainDetail(newest);
        onSelectChallenge(newest.challengeId);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to create on-chain challenge.';
      setOnChainError(msg);
      setCreateModalError(msg);
    } finally {
      setOnChainBusyAction(null);
    }
  };

  const handleAcceptOnChain = async (challengeId: string) => {
    if (discordEntryBlocked) {
      onRequireDiscordSetup?.();
      return;
    }
    if (!zkLogin.authenticated || !zkLogin.suiAddress) {
      onConnectZkLogin();
      return;
    }
    setOnChainError(null);
    setOnChainSuccessDigest(null);
    setOnChainBusyAction('accept');
    try {
      const profileId = await ensureOnChainProfileId();
      const tx = buildAcceptChallengeTx({
        challengeId,
        opponentProfileId: profileId,
      });
      const { digest } = await executeZkLoginTransaction({
        tx,
        senderAddress: zkLogin.suiAddress,
      });
      setOnChainSuccessDigest(digest);
      if (
        onChainDetail?.challengeId === challengeId &&
        onChainDetail.scheduledAtMs &&
        onChainDetail.scheduledAtMs > Date.now()
      ) {
        saveMatchReminder({
          challengeId,
          title: `SUI QUICKFIRE Duel: ${
            onChainDetail.creatorDisplayName ||
            shortenSuiAddress(onChainDetail.creator, 4, 8)
          }`,
          url: buildShareUrl(challengeId),
          startMs: onChainDetail.scheduledAtMs,
          endMs:
            onChainDetail.windowEndsAtMs ??
            onChainDetail.scheduledAtMs + CHALLENGE_GRACE_WINDOW_MS,
        });
      }
      await loadOnChainDetail(challengeId);
    } catch (err) {
      setOnChainError(
        err instanceof Error
          ? err.message
          : 'Unable to accept on-chain challenge.',
      );
    } finally {
      setOnChainBusyAction(null);
    }
  };

  const handleDeclineOnChain = async (challengeId: string) => {
    if (!zkLogin.authenticated || !zkLogin.suiAddress) {
      onConnectZkLogin();
      return;
    }
    setOnChainError(null);
    setOnChainSuccessDigest(null);
    setOnChainBusyAction('decline');
    try {
      const tx = buildDeclineChallengeTx({ challengeId });
      const { digest } = await executeZkLoginTransaction({
        tx,
        senderAddress: zkLogin.suiAddress,
      });
      setOnChainSuccessDigest(digest);
      await loadOnChainDetail(challengeId);
    } catch (err) {
      setOnChainError(
        err instanceof Error
          ? err.message
          : 'Unable to decline on-chain challenge.',
      );
    } finally {
      setOnChainBusyAction(null);
    }
  };

  const handleSubmitPendingOnChainScore = async (
    challengeId: string,
    attestation: ChallengeScoreAttestationPayload,
  ) => {
    setOnChainError(null);
    setOnChainSuccessDigest(null);
    setOnChainBusyAction('submit_score');
    try {
      const digest = await onSubmitChallengeAttestation(challengeId, attestation);
      if (digest) {
        setOnChainSuccessDigest(digest);
      }
      await loadOnChainDetail(challengeId);
    } catch (err) {
      setOnChainError(
        err instanceof Error
          ? err.message
          : 'Failed to submit challenge score on Sui.',
      );
    } finally {
      setOnChainBusyAction(null);
    }
  };

  const handleClaimWinBadge = async (challengeId: string) => {
    if (!zkLogin.authenticated || !zkLogin.suiAddress) {
      onConnectZkLogin();
      return;
    }
    setOnChainError(null);
    setOnChainSuccessDigest(null);
    setOnChainBusyAction('claim_badge');
    try {
      const profileId = await ensureOnChainProfileId();
      const tx = buildClaimChallengeWinBadgeTx({ challengeId, profileId });
      const { digest } = await executeZkLoginTransaction({
        tx,
        senderAddress: zkLogin.suiAddress,
      });
      setOnChainSuccessDigest(digest);
      await onRefreshOnChainProfile();
      await loadOnChainDetail(challengeId);
    } catch (err) {
      setOnChainError(
        err instanceof Error ? err.message : 'Unable to claim win badge.',
      );
    } finally {
      setOnChainBusyAction(null);
    }
  };

  // -------------------------------------------------------------------------
  // On-Chain Sui Testnet Challenge Detail View (0x...)
  // -------------------------------------------------------------------------
  if (selectedChallengeId && isOnChainSelectedId) {
    const pendingAttestation =
      pendingOnChainAttestations[selectedChallengeId] ?? null;
    const shareUrl = buildShareUrl(selectedChallengeId);
    const statusInfo = onChainDetail
      ? formatStatusLabel(onChainDetail.status)
      : null;

    return (
      <main className="qf-animate-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setOnChainError(null);
              setOnChainSuccessDigest(null);
              onSelectChallenge(null);
            }}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#060E20] px-3.5 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All Challenges</span>
          </button>

          <button
            type="button"
            onClick={() => void loadOnChainDetail(selectedChallengeId)}
            disabled={isLoadingOnChainDetail}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#060E20] px-3.5 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingOnChainDetail ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        {onChainError && <AlertBanner tone="error">{onChainError}</AlertBanner>}

        {onChainSuccessDigest && (
          <AlertBanner
            tone="success"
            action={
              <a
                href={getSuiTestnetTxUrl(onChainSuccessDigest)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 font-mono text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 whitespace-nowrap shrink-0"
              >
                <span>View TX</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            }
          >
            Confirmed on Sui!
          </AlertBanner>
        )}

        {isLoadingOnChainDetail ? (
          <SurfacePanel className="py-12 flex items-center justify-center gap-2.5 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
            <span>Loading on-chain challenge...</span>
          </SurfacePanel>
        ) : !onChainDetail ? (
          <SurfacePanel>
            <EmptyState
              icon={<Swords className="h-6 w-6" />}
              title="On-Chain Challenge Not Found"
              description="This challenge could not be found on Sui."
            />
          </SurfacePanel>
        ) : (
          <SurfacePanel accent className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <SuiLogo size={13} color="#4DA2FF" />
                  <span className="text-[#60B4FF]">
                    RANKED ON-CHAIN 1V1
                  </span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className={statusInfo?.className}>{statusInfo?.label}</span>
                </div>
                <h1 className="mt-2 font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-50 break-words text-balance">
                  {onChainDetail.creatorDisplayName ||
                    `Sui ${shortenSuiAddress(onChainDetail.creator, 4, 8)}`}
                  {onChainDetail.opponent
                    ? ` vs ${onChainDetail.opponentDisplayName || `Sui ${shortenSuiAddress(onChainDetail.opponent, 4, 8)}`}`
                    : ' issued an On-Chain 1v1 Challenge'}
                </h1>
                <p className="mt-1.5 text-xs text-slate-400 font-mono">
                  {onChainDetail.questionIds.length} questions · Expires{' '}
                  {formatDateTime(onChainDetail.expiresAtMs)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {(onChainDetail.status === 'pending' ||
                  onChainDetail.status === 'accepted' ||
                  onChainDetail.status === 'completed') && (
                  <button
                    type="button"
                    onClick={() => openOnChainShareModal(onChainDetail)}
                    className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-3.5 text-xs font-extrabold text-[#030712] hover:brightness-110 transition-all whitespace-nowrap"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Create Share Image</span>
                  </button>
                )}
              </div>
            </div>

            {!zkLogin.authenticated && (
              <div className="rounded-2xl border border-[#4DA2FF]/35 bg-[#4DA2FF]/10 p-5 space-y-3">
                <div className="text-sm font-bold text-slate-100">
                  zkLogin Required for On-Chain 1v1
                </div>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  Solo guest play is always open, while on-chain 1v1 duels require signing in with zkLogin.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={isConnectingZkLogin}
                    onClick={onConnectZkLogin}
                    className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                  >
                    {isConnectingZkLogin ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <SuiLogo size={14} color="#030712" />
                    )}
                    <span>Sign in with zkLogin</span>
                  </button>
                  <button
                    type="button"
                    onClick={onPlaySolo}
                    className="inline-flex min-h-[44px] cursor-pointer items-center rounded-xl border border-white/[0.12] bg-[#040915] px-4 text-xs font-semibold text-slate-200 hover:border-white/25 whitespace-nowrap"
                  >
                    Play Solo as Guest Instead
                  </button>
                </div>
              </div>
            )}

            {/* 1v1 Duel Face-Off */}
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-stretch gap-3 sm:gap-4">
              <div
                className={`rounded-2xl border p-5 bg-[#040915]/90 transition-colors ${
                  onChainDetail.winner === 'creator'
                    ? 'border-amber-400/50 shadow-[0_0_28px_rgba(251,191,36,0.12)]'
                    : 'border-white/[0.08]'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <PlayerAvatar
                      displayName={
                        onChainDetail.creatorDisplayName ||
                        `Sui ${shortenSuiAddress(onChainDetail.creator, 4, 8)}`
                      }
                      avatarUrl={onChainDetail.creatorAvatarUrl}
                      discordAvatarUrl={onChainDetail.creatorDiscordAvatarUrl ?? null}
                      preset={onChainDetail.creatorAvatarPreset ?? 'sui_droplet'}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#60B4FF]">
                        Challenger
                        {onChainDetail.winner === 'creator' ? ' · Winner' : ''}
                      </div>
                      <div className="font-semibold text-slate-100 truncate">
                        {onChainDetail.creatorDisplayName ||
                          `Sui ${shortenSuiAddress(onChainDetail.creator, 4, 8)}`}
                      </div>
                      <div className="font-mono text-xs text-slate-400 truncate">
                        {shortenSuiAddress(onChainDetail.creator, 4, 8)}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {onChainDetail.creatorResult ? (
                      <div className="font-mono text-2xl sm:text-3xl font-extrabold text-[#4DA2FF] tabular-nums">
                        {onChainDetail.creatorResult.score}
                        <span className="block text-[11px] font-normal text-slate-500">
                          / 100 pts
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">
                        Not submitted
                      </span>
                    )}
                  </div>
                </div>
                {onChainDetail.creatorResult && (
                  <div className="mt-4 pt-3 border-t border-white/[0.07] flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
                    <span className="text-emerald-400">
                      {onChainDetail.creatorResult.correctCount}/10 correct
                    </span>
                    <span className="text-slate-400">
                      {onChainDetail.creatorResult.accuracyPct}% acc
                    </span>
                    <span className="text-slate-400">
                      {(onChainDetail.creatorResult.totalTimeMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                )}
              </div>

              {/* Center VS Medallion */}
              <div className="flex items-center justify-center py-1 md:py-0">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#4DA2FF]/35 bg-[#08132A] font-display text-xs font-extrabold tracking-widest text-[#60B4FF] shadow-[0_4px_16px_rgba(77,162,255,0.18)]">
                  VS
                </div>
              </div>

              <div
                className={`rounded-2xl border p-5 bg-[#040915]/90 transition-colors ${
                  onChainDetail.winner === 'opponent'
                    ? 'border-amber-400/50 shadow-[0_0_28px_rgba(251,191,36,0.12)]'
                    : 'border-white/[0.08]'
                }`}
              >
                {onChainDetail.opponent ? (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <PlayerAvatar
                          displayName={
                            onChainDetail.opponentDisplayName ||
                            `Sui ${shortenSuiAddress(onChainDetail.opponent, 4, 8)}`
                          }
                          avatarUrl={onChainDetail.opponentAvatarUrl}
                          discordAvatarUrl={
                            onChainDetail.opponentDiscordAvatarUrl ?? null
                          }
                          preset={
                            onChainDetail.opponentAvatarPreset ?? 'sui_droplet'
                          }
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                            Opponent
                            {onChainDetail.winner === 'opponent' ? ' · Winner' : ''}
                          </div>
                          <div className="font-semibold text-slate-100 truncate">
                            {onChainDetail.opponentDisplayName ||
                              `Sui ${shortenSuiAddress(onChainDetail.opponent, 4, 8)}`}
                          </div>
                          <div className="font-mono text-xs text-slate-400 truncate">
                            {shortenSuiAddress(onChainDetail.opponent, 4, 8)}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        {onChainDetail.opponentResult ? (
                          <div className="font-mono text-2xl sm:text-3xl font-extrabold text-[#4DA2FF] tabular-nums">
                            {onChainDetail.opponentResult.score}
                            <span className="block text-[11px] font-normal text-slate-500">
                              / 100 pts
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            Not submitted
                          </span>
                        )}
                      </div>
                    </div>
                    {onChainDetail.opponentResult && (
                      <div className="mt-4 pt-3 border-t border-white/[0.07] flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
                        <span className="text-emerald-400">
                          {onChainDetail.opponentResult.correctCount}/10 correct
                        </span>
                        <span className="text-slate-400">
                          {onChainDetail.opponentResult.accuracyPct}% acc
                        </span>
                        <span className="text-slate-400">
                          {(onChainDetail.opponentResult.totalTimeMs / 1000).toFixed(1)}s
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="h-full flex flex-col justify-center">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Opponent Slot
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-200">
                      {onChainDetail.targetOpponent
                        ? `Reserved for ${shortenSuiAddress(onChainDetail.targetOpponent, 4, 8)}`
                        : 'Open to any signed-in player'}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Settled Winner Banner (displayed strictly after Move settlement) */}
            {onChainDetail.status === 'completed' && onChainDetail.winner && (
              <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Trophy className="h-6 w-6 text-amber-300 shrink-0" />
                  <div>
                    <div className="font-display text-lg font-extrabold text-slate-50">
                      {onChainDetail.winner === 'tie'
                        ? "Settled On-Chain: It's a Tie!"
                        : onChainDetail.winner === 'creator'
                          ? `Settled On-Chain: ${onChainDetail.creatorDisplayName || `Sui ${shortenSuiAddress(onChainDetail.creator, 4, 8)}`} Wins!`
                          : `Settled On-Chain: ${onChainDetail.opponentDisplayName || (onChainDetail.opponent ? `Sui ${shortenSuiAddress(onChainDetail.opponent, 4, 8)}` : 'Opponent')} Wins!`}
                    </div>
                    <div className="text-xs text-slate-300">
                      Both scores verified and settled on Sui.
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {canViewerShareChallengeGraphic(
                    onChainDetail.status,
                    onChainDetail.viewerRole,
                  ) && (
                    <button
                      type="button"
                      onClick={() => openOnChainShareModal(onChainDetail)}
                      className="inline-flex min-h-[42px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-amber-300/45 bg-amber-400/15 px-4 text-xs font-extrabold text-amber-200 hover:bg-amber-400/25 whitespace-nowrap"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>Share Winner Graphic</span>
                    </button>
                  )}
                  {onChainDetail.canClaimWinBadge && (
                    <button
                      type="button"
                      disabled={onChainBusyAction !== null}
                      onClick={() => void handleClaimWinBadge(onChainDetail.challengeId)}
                      className="inline-flex min-h-[42px] shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-amber-400 px-4 text-xs font-extrabold text-slate-950 hover:bg-amber-300 disabled:opacity-60 whitespace-nowrap"
                    >
                      {onChainBusyAction === 'claim_badge' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Award className="h-3.5 w-3.5" />
                      )}
                      <span>Claim Win Badge On-Chain</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Pending Challenge Attestation Retry Box */}
            {pendingAttestation && (
              <AlertBanner
                tone="warning"
                title={`Verified Score Ready (${Math.round(pendingAttestation.payload.score / 10)} / 100)`}
                action={
                  <button
                    type="button"
                    disabled={onChainBusyAction !== null}
                    onClick={() =>
                      void handleSubmitPendingOnChainScore(
                        onChainDetail.challengeId,
                        pendingAttestation,
                      )
                    }
                    className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#030712] disabled:opacity-60 whitespace-nowrap"
                  >
                    {onChainBusyAction === 'submit_score' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <SuiLogo size={14} color="#030712" />
                    )}
                    <span>Submit Score On-Chain</span>
                  </button>
                }
              >
                {proverConfigured
                  ? 'Submit your verified score to record it on Sui.'
                  : 'On-chain signing is currently unavailable to submit this score.'}
              </AlertBanner>
            )}

            {/* Share Challenge URL & Graphic */}
            {canViewerShareChallengeGraphic(
              onChainDetail.status,
              onChainDetail.viewerRole,
            ) && (
              <div className="rounded-2xl border border-[#4DA2FF]/30 bg-[#040915]/90 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#60B4FF]">
                    {onChainDetail.status === 'pending'
                      ? 'Share Open Challenge'
                      : onChainDetail.status === 'accepted'
                        ? 'Promote Accepted 1v1 Match'
                        : 'Share Match Result'}
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    aria-label="Shareable on-chain challenge URL"
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-[#081020] px-3.5 py-2.5 font-mono text-xs text-slate-200 focus:border-[#4DA2FF] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyLink(onChainDetail.challengeId)}
                    className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 whitespace-nowrap shrink-0"
                  >
                    {copiedKey === `link:${onChainDetail.challengeId}` ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Copied Link</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => openOnChainShareModal(onChainDetail)}
                    className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 whitespace-nowrap shrink-0"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>
                      {onChainDetail.status === 'completed'
                        ? 'Share Winner Graphic'
                        : 'Share Graphic'}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {onChainDetail.scheduledAtMs && (
              <ScheduledMatchWindowCard
                challengeId={onChainDetail.challengeId}
                title={`SUI QUICKFIRE Duel: ${
                  onChainDetail.creatorDisplayName ||
                  shortenSuiAddress(onChainDetail.creator, 4, 8)
                }${
                  onChainDetail.opponent
                    ? ` vs ${
                        onChainDetail.opponentDisplayName ||
                        shortenSuiAddress(onChainDetail.opponent, 4, 8)
                      }`
                    : ''
                }`}
                shareUrl={shareUrl}
                startMs={onChainDetail.scheduledAtMs}
                endMs={
                  onChainDetail.windowEndsAtMs ??
                  onChainDetail.scheduledAtMs + CHALLENGE_GRACE_WINDOW_MS
                }
                nowMs={nowMs}
                status={onChainDetail.status}
                viewerHasPlayed={
                  (onChainDetail.viewerRole === 'creator' &&
                    Boolean(onChainDetail.creatorResult)) ||
                  (onChainDetail.viewerRole === 'opponent' &&
                    Boolean(onChainDetail.opponentResult))
                }
                forfeitWinner={onChainDetail.scheduledForfeitWinner}
                winnerName={
                  onChainDetail.scheduledForfeitWinner === 'creator'
                    ? onChainDetail.creatorDisplayName ||
                      shortenSuiAddress(onChainDetail.creator, 4, 8)
                    : onChainDetail.scheduledForfeitWinner === 'opponent'
                      ? onChainDetail.opponentDisplayName ||
                        (onChainDetail.opponent
                          ? shortenSuiAddress(onChainDetail.opponent, 4, 8)
                          : 'Opponent')
                      : null
                }
              />
            )}

            {/* On-Chain Actions: Accept / Decline / Play */}
            {zkLogin.authenticated &&
              onChainDetail.canAccept &&
              !(onChainDetail.windowEndsAtMs && nowMs >= onChainDetail.windowEndsAtMs) && (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={onChainBusyAction !== null}
                  onClick={() => void handleAcceptOnChain(onChainDetail.challengeId)}
                  className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                >
                  {onChainBusyAction === 'accept' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Swords className="h-4 w-4" />
                  )}
                  <span>ACCEPT ON-CHAIN</span>
                </button>
                {onChainDetail.canDecline && (
                  <button
                    type="button"
                    disabled={onChainBusyAction !== null}
                    onClick={() => void handleDeclineOnChain(onChainDetail.challengeId)}
                    className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-5 text-sm font-bold text-rose-200 hover:bg-rose-500/20 disabled:opacity-60 whitespace-nowrap"
                  >
                    {onChainBusyAction === 'decline' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <XCircle className="h-4 w-4" />
                    )}
                    <span>DECLINE</span>
                  </button>
                )}
              </div>
            )}

            {zkLogin.authenticated &&
              (onChainDetail.status === 'pending' ||
                onChainDetail.status === 'accepted') &&
              ((onChainDetail.viewerRole === 'creator' &&
                !onChainDetail.creatorResult) ||
                (onChainDetail.viewerRole === 'opponent' &&
                  !onChainDetail.opponentResult)) &&
              !(onChainDetail.scheduledAtMs && nowMs < onChainDetail.scheduledAtMs) &&
              !(onChainDetail.windowEndsAtMs && nowMs >= onChainDetail.windowEndsAtMs) &&
              !pendingAttestation && (
                <div className="rounded-2xl border border-[#4DA2FF]/35 bg-[#4DA2FF]/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                    <strong className="text-slate-50 block">
                      Play Your On-Chain Match
                    </strong>
                  </div>
                  <button
                    type="button"
                    disabled={isStartingChallenge}
                    onClick={() =>
                      onStartOnChainChallengePlay(onChainDetail.challengeId)
                    }
                    className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                  >
                    {isStartingChallenge ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRight className="h-4 w-4" />
                    )}
                    <span>START CHALLENGE ROUND</span>
                  </button>
                </div>
              )}
          </SurfacePanel>
        )}

        {shareModalTarget && (
          <ShareChallengeModal
            posterParams={shareModalTarget.posterParams}
            canEditSchedule={shareModalTarget.canEditSchedule}
            onSaveSchedule={handleSaveFriendSchedule}
            onClose={() => setShareModalTarget(null)}
          />
        )}
      </main>
    );
  }

  // -------------------------------------------------------------------------
  // Discord Off-Chain Challenge Detail / Comparison View (chl_...)
  // -------------------------------------------------------------------------
  if (selectedChallengeId && !isOnChainSelectedId) {
    const statusInfo = detail ? formatStatusLabel(detail.status) : null;
    const shareUrl = buildShareUrl(selectedChallengeId);

    return (
      <main className="qf-animate-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setError(null);
              onSelectChallenge(null);
            }}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#060E20] px-3.5 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All Challenges</span>
          </button>

          <button
            type="button"
            onClick={() => void loadDetail(selectedChallengeId)}
            disabled={isLoadingDetail}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#060E20] px-3.5 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingDetail ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        {isLoadingDetail ? (
          <SurfacePanel className="py-12 flex items-center justify-center gap-2.5 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
            <span>Loading challenge details...</span>
          </SurfacePanel>
        ) : !detail ? (
          <SurfacePanel>
            <EmptyState
              icon={<Swords className="h-6 w-6" />}
              title="Challenge unavailable"
              description="This challenge link may be invalid, expired, or already filled by two other players."
              action={
                <button
                  type="button"
                  onClick={onPlaySolo}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-xs font-extrabold text-[#030712] whitespace-nowrap"
                >
                  <span>PLAY SOLO ROUND</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              }
            />
          </SurfacePanel>
        ) : (
          <SurfacePanel accent className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <Swords className="h-3.5 w-3.5 text-[#60B4FF]" />
                  <span className="text-[#60B4FF]">1V1 FRIEND CHALLENGE</span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className={statusInfo?.className}>{statusInfo?.label}</span>
                  {detail.scheduledAt && (
                    <>
                      <span className="text-slate-600" aria-hidden="true">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1 text-sky-300">
                        <Calendar className="h-3.5 w-3.5" />
                        <span>
                          {formatScheduledDateTime(detail.scheduledAt)}
                        </span>
                      </span>
                    </>
                  )}
                </div>
                <h1 className="mt-2 font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-50 break-words text-balance">
                  {detail.creator.effectiveDisplayName}
                  {detail.opponent
                    ? ` vs ${detail.opponent.effectiveDisplayName}`
                    : ' issued a SUI QUICKFIRE Challenge'}
                </h1>
                <p className="mt-1.5 text-xs text-slate-400 font-mono">
                  {detail.questionCount} questions · 5s per question · Expires {formatDateTime(detail.expiresAt)}
                </p>
              </div>
              {(detail.status === 'pending' ||
                detail.status === 'accepted' ||
                detail.status === 'completed') &&
                !detail.requiresAuth && (
                  <button
                    type="button"
                    onClick={() => openFriendShareModal(detail)}
                    className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 transition-all whitespace-nowrap"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Create Share Image</span>
                  </button>
                )}
            </div>

            {detail.requiresAuth && (
              <div className="rounded-2xl border border-[#4DA2FF]/35 bg-[#4DA2FF]/10 p-5 sm:p-6 space-y-4">
                <div className="flex items-center gap-3">
                  <PlayerAvatar
                    displayName={detail.creator.effectiveDisplayName}
                    avatarUrl={detail.creator.avatarUrl}
                    discordAvatarUrl={detail.creator.discordAvatarUrl}
                    preset={detail.creator.customAvatarPreset}
                    size="md"
                  />
                  <div>
                    <div className="text-sm font-bold text-slate-100">
                      {detail.creator.effectiveDisplayName} challenged you
                    </div>
                    <div className="text-xs text-slate-300">
                      Sign in with zkLogin to accept this challenge and play the exact same 10 questions.
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={isConnectingZkLogin}
                    onClick={onConnectZkLogin}
                    className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                  >
                    {isConnectingZkLogin ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <SuiLogo size={14} color="#030712" />
                    )}
                    <span>Continue with zkLogin</span>
                  </button>
                  <button
                    type="button"
                    onClick={onPlaySolo}
                    className="inline-flex min-h-[44px] cursor-pointer items-center rounded-xl border border-white/[0.12] bg-[#040915] px-4 text-xs font-semibold text-slate-200 hover:border-white/25 whitespace-nowrap"
                  >
                    Play Solo as Guest Instead
                  </button>
                </div>
              </div>
            )}

            {!detail.requiresAuth && (
              <>
                {/* 1v1 Duel Face-Off */}
                <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-stretch gap-3 sm:gap-4">
                  <div
                    className={`rounded-2xl border p-5 bg-[#040915]/90 transition-colors ${
                      detail.winner === 'creator'
                        ? 'border-amber-400/50 shadow-[0_0_28px_rgba(251,191,36,0.12)]'
                        : 'border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <PlayerAvatar
                          displayName={detail.creator.effectiveDisplayName}
                          avatarUrl={detail.creator.avatarUrl}
                          discordAvatarUrl={detail.creator.discordAvatarUrl}
                          preset={detail.creator.customAvatarPreset}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#60B4FF]">
                            Challenger
                            {detail.winner === 'creator' ? ' · Winner' : ''}
                          </div>
                          <div className="font-semibold text-slate-100 truncate">
                            {detail.creator.effectiveDisplayName}
                          </div>
                          {detail.creator.discordUsername ? (
                            <div className="text-xs text-slate-400 truncate">
                              @{detail.creator.discordUsername}
                            </div>
                          ) : detail.creator.suiAddress ? (
                            <div className="font-mono text-xs text-slate-400 truncate">
                              {shortenSuiAddress(detail.creator.suiAddress, 4, 8)}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        {detail.creatorSummary ? (
                          <div className="font-mono text-2xl sm:text-3xl font-extrabold text-[#4DA2FF] tabular-nums">
                            {detail.creatorSummary.finalScore}
                            <span className="block text-[11px] font-normal text-slate-500">
                              / 100 pts
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs font-medium text-slate-400">
                            {detail.creatorCompleted
                              ? 'Attempt locked'
                              : 'Not played yet'}
                          </span>
                        )}
                      </div>
                    </div>

                    {detail.creatorSummary && (
                      <div className="mt-4 pt-3 border-t border-white/[0.07] flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
                        <span className="text-emerald-400">
                          {detail.creatorSummary.correctAnswers} correct
                        </span>
                        <span className="text-rose-400">
                          {detail.creatorSummary.incorrectAnswers} wrong
                        </span>
                        <span className="text-amber-400">
                          {detail.creatorSummary.unansweredQuestions} timeout
                        </span>
                        <span className="text-slate-400">
                          {(detail.creatorSummary.totalTimeMs / 1000).toFixed(1)}s
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Center VS Medallion */}
                  <div className="flex items-center justify-center py-1 md:py-0">
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#4DA2FF]/35 bg-[#08132A] font-display text-xs font-extrabold tracking-widest text-[#60B4FF] shadow-[0_4px_16px_rgba(77,162,255,0.18)]">
                      VS
                    </div>
                  </div>

                  <div
                    className={`rounded-2xl border p-5 bg-[#040915]/90 transition-colors ${
                      detail.winner === 'opponent'
                        ? 'border-amber-400/50 shadow-[0_0_28px_rgba(251,191,36,0.12)]'
                        : 'border-white/[0.08]'
                    }`}
                  >
                    {detail.opponent ? (
                      <>
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <PlayerAvatar
                              displayName={detail.opponent.effectiveDisplayName}
                              avatarUrl={detail.opponent.avatarUrl}
                              discordAvatarUrl={detail.opponent.discordAvatarUrl}
                              preset={detail.opponent.customAvatarPreset}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                                Opponent
                                {detail.winner === 'opponent' ? ' · Winner' : ''}
                              </div>
                              <div className="font-semibold text-slate-100 truncate">
                                {detail.opponent.effectiveDisplayName}
                              </div>
                              {detail.opponent.discordUsername ? (
                                <div className="text-xs text-slate-400 truncate">
                                  @{detail.opponent.discordUsername}
                                </div>
                              ) : detail.opponent.suiAddress ? (
                                <div className="font-mono text-xs text-slate-400 truncate">
                                  {shortenSuiAddress(detail.opponent.suiAddress, 4, 8)}
                                </div>
                              ) : null}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            {detail.opponentSummary ? (
                              <div className="font-mono text-2xl sm:text-3xl font-extrabold text-[#4DA2FF] tabular-nums">
                                {detail.opponentSummary.finalScore}
                                <span className="block text-[11px] font-normal text-slate-500">
                                  / 100 pts
                                </span>
                              </div>
                            ) : (
                              <span className="text-xs font-medium text-slate-400">
                                {detail.opponentCompleted
                                  ? 'Attempt locked'
                                  : 'Not played yet'}
                              </span>
                            )}
                          </div>
                        </div>

                        {detail.opponentSummary && (
                          <div className="mt-4 pt-3 border-t border-white/[0.07] flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
                            <span className="text-emerald-400">
                              {detail.opponentSummary.correctAnswers} correct
                            </span>
                            <span className="text-rose-400">
                              {detail.opponentSummary.incorrectAnswers} wrong
                            </span>
                            <span className="text-amber-400">
                              {detail.opponentSummary.unansweredQuestions} timeout
                            </span>
                            <span className="text-slate-400">
                              {(detail.opponentSummary.totalTimeMs / 1000).toFixed(1)}s
                            </span>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="h-full flex flex-col justify-center">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Opponent Slot
                        </div>
                        <div className="mt-1 text-sm font-semibold text-slate-200">
                          Waiting for a friend to accept
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {detail.status === 'completed' && detail.winner && (
                  <div className="rounded-2xl border border-amber-400/35 bg-gradient-to-r from-amber-500/12 via-emerald-500/10 to-[#4DA2FF]/10 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Trophy className="h-6 w-6 text-amber-300 shrink-0" />
                      <div>
                        <div className="font-display text-lg font-extrabold text-slate-50">
                          {detail.winner === 'tie'
                            ? "It's a Tie!"
                            : detail.winner === 'creator'
                              ? `${detail.creator.effectiveDisplayName} Wins${detail.forfeitWinner ? ' by Forfeit!' : '!'}`
                              : `${detail.opponent?.effectiveDisplayName ?? 'Opponent'} Wins${detail.forfeitWinner ? ' by Forfeit!' : '!'}`}
                        </div>
                        {detail.forfeitWinner && (
                          <p className="text-xs text-slate-300">
                            Opponent did not finish within the match window.
                          </p>
                        )}
                      </div>
                    </div>
                    {canViewerShareChallengeGraphic(
                      detail.status,
                      detail.viewerRole,
                    ) && (
                      <button
                        type="button"
                        onClick={() => openFriendShareModal(detail)}
                        className="inline-flex min-h-[42px] shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-[#4DA2FF] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 whitespace-nowrap"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        <span>Share Winner Graphic</span>
                      </button>
                    )}
                  </div>
                )}

                {detail.scheduledAt && (() => {
                  const startMs = Date.parse(detail.scheduledAt);
                  if (!Number.isFinite(startMs)) return null;
                  const endMs = detail.scheduledWindowEndsAt
                    ? Date.parse(detail.scheduledWindowEndsAt)
                    : startMs + CHALLENGE_GRACE_WINDOW_MS;
                  return (
                    <ScheduledMatchWindowCard
                      challengeId={detail.id}
                      title={`SUI QUICKFIRE Match: ${detail.creator.effectiveDisplayName}${detail.opponent ? ` vs ${detail.opponent.effectiveDisplayName}` : ''}`}
                      shareUrl={shareUrl}
                      startMs={startMs}
                      endMs={Number.isFinite(endMs) ? endMs : startMs + CHALLENGE_GRACE_WINDOW_MS}
                      nowMs={nowMs}
                      status={detail.status}
                      viewerHasPlayed={detail.viewerCompleted}
                      forfeitWinner={detail.forfeitWinner}
                      winnerName={
                        detail.forfeitWinner === 'creator'
                          ? detail.creator.effectiveDisplayName
                          : detail.forfeitWinner === 'opponent'
                            ? detail.opponent?.effectiveDisplayName ?? 'Opponent'
                            : null
                      }
                    />
                  );
                })()}

                {detail.status === 'pending' && detail.viewerRole === 'creator' && (
                  <div className="rounded-2xl border border-[#4DA2FF]/30 bg-[#040915]/90 p-4 sm:p-5 space-y-3">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-[#60B4FF]">
                        Invite a Friend or Share Graphic
                      </div>
                      <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                        Issued by{' '}
                        <strong className="text-slate-100">
                          {detail.creator.effectiveDisplayName}
                        </strong>
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2 flex-wrap">
                      <input
                        type="text"
                        readOnly
                        value={shareUrl}
                        aria-label="Shareable challenge URL"
                        onFocus={(e) => e.currentTarget.select()}
                        className="min-w-[200px] flex-1 rounded-xl border border-white/[0.1] bg-[#081020] px-3.5 py-2.5 font-mono text-xs text-slate-200 focus:border-[#4DA2FF] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => openFriendShareModal(detail)}
                        className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 whitespace-nowrap shrink-0"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        <span>Share Graphic</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyLink(detail.id)}
                        className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 whitespace-nowrap shrink-0"
                      >
                        {copiedKey === `link:${detail.id}` ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                            <span>Copied Link</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy Link</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleNativeShare(
                            detail.id,
                            detail.creator.effectiveDisplayName,
                          )
                        }
                        className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#0B152A] px-4 text-xs font-bold text-slate-200 hover:border-[#4DA2FF]/45 whitespace-nowrap shrink-0"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>
                          {copiedKey === `invite:${detail.id}`
                            ? 'Copied Invite'
                            : canNativeShareUrl()
                              ? 'Share Challenge'
                              : 'Copy Invite'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyDiscordInvite(
                            detail.id,
                            detail.creator.effectiveDisplayName,
                          )
                        }
                        className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/15 px-4 text-xs font-bold text-[#C7D2FE] hover:bg-[#5865F2]/25 whitespace-nowrap shrink-0"
                      >
                        {copiedKey === `discord:${detail.id}` ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                            <span>Copied Discord Post</span>
                          </>
                        ) : (
                          <>
                            <DiscordMark size={14} />
                            <span>Copy for Discord</span>
                          </>
                        )}
                      </button>
                    </div>
                    {shareNote && (
                      <p className="text-xs text-[#60B4FF]">{shareNote}</p>
                    )}
                  </div>
                )}

                {detail.status === 'accepted' &&
                  canViewerShareChallengeGraphic(
                    detail.status,
                    detail.viewerRole,
                  ) && (
                  <div className="rounded-2xl border border-[#4DA2FF]/25 bg-[#040915]/85 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs text-slate-300 leading-relaxed">
                      <strong className="text-slate-100 block">
                        Match Accepted — Promote Your 1v1
                      </strong>
                      Generate an Accepted Match graphic featuring both players
                      {detail.scheduledAt
                        ? ` · Scheduled ${formatScheduledDateTime(detail.scheduledAt)}`
                        : detail.viewerRole === 'creator'
                          ? ' (add an optional schedule inside the graphic studio).'
                          : '.'}
                    </div>
                    <button
                      type="button"
                      onClick={() => openFriendShareModal(detail)}
                      className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25 whitespace-nowrap"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>Promote Accepted Match</span>
                    </button>
                  </div>
                )}

                {detail.status === 'expired' ? (
                  <AlertBanner tone="warning">
                    This challenge expired before both players completed their attempts.
                  </AlertBanner>
                ) : detail.status === 'declined' ? (
                  <AlertBanner tone="error">
                    This challenge invitation was declined and can no longer be played.
                  </AlertBanner>
                ) : detail.canAccept ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={isAccepting || isDeclining}
                      onClick={() => void handleAccept(detail.id)}
                      className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                    >
                      {isAccepting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Swords className="h-4 w-4" />
                      )}
                      <span>ACCEPT CHALLENGE</span>
                    </button>
                    <button
                      type="button"
                      disabled={isAccepting || isDeclining}
                      onClick={() => void handleDecline(detail.id)}
                      className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-5 text-sm font-bold text-rose-200 hover:bg-rose-500/20 disabled:opacity-60 whitespace-nowrap"
                    >
                      {isDeclining ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <XCircle className="h-4 w-4" />
                      )}
                      <span>DECLINE CHALLENGE</span>
                    </button>
                  </div>
                ) : (() => {
                  const friendStartMs = detail.scheduledAt
                    ? Date.parse(detail.scheduledAt)
                    : NaN;
                  const friendEndMs = detail.scheduledWindowEndsAt
                    ? Date.parse(detail.scheduledWindowEndsAt)
                    : Number.isFinite(friendStartMs)
                      ? friendStartMs + CHALLENGE_GRACE_WINDOW_MS
                      : NaN;
                  const canPlayLive =
                    (detail.status === 'pending' ||
                      detail.status === 'accepted') &&
                    (detail.viewerRole === 'creator' ||
                      detail.viewerRole === 'opponent') &&
                    !detail.viewerStarted &&
                    !(Number.isFinite(friendStartMs) && nowMs < friendStartMs) &&
                    !(Number.isFinite(friendEndMs) && nowMs >= friendEndMs);
                  const isWaitingSchedule =
                    (detail.status === 'pending' ||
                      detail.status === 'accepted') &&
                    (detail.viewerRole === 'creator' ||
                      detail.viewerRole === 'opponent') &&
                    !detail.viewerStarted &&
                    Number.isFinite(friendStartMs) &&
                    nowMs < friendStartMs;

                  if (canPlayLive) {
                    return (
                      <div className="rounded-2xl border border-[#4DA2FF]/35 bg-[#4DA2FF]/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                          <strong className="text-slate-50 block">
                            Ready for your challenge attempt?
                          </strong>
                          One attempt only.
                        </div>
                        <button
                          type="button"
                          disabled={isStartingChallenge}
                          onClick={() => onStartChallengePlay(detail.id)}
                          className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                        >
                          {isStartingChallenge ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <ArrowRight className="h-4 w-4" />
                          )}
                          <span>START CHALLENGE ROUND</span>
                        </button>
                      </div>
                    );
                  }
                  if (isWaitingSchedule) {
                    return null;
                  }
                  if (detail.status !== 'completed') {
                    return (
                      <AlertBanner tone="info">
                        <span className="inline-flex items-center gap-1.5">
                          <ShieldCheck className="h-4 w-4 shrink-0 text-[#4DA2FF] inline" />
                          <span>
                            {detail.viewerCompleted
                              ? 'Your attempt is locked in. Full side-by-side comparison unlocks as soon as your opponent finishes.'
                              : 'Your attempt has already been started for this challenge.'}
                          </span>
                        </span>
                      </AlertBanner>
                    );
                  }
                  return null;
                })()}

                {detail.status === 'completed' && detail.questionComparison && (
                  <div className="pt-2 space-y-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <h2 className="font-display text-xl font-bold text-slate-50">
                        Question-by-Question Comparison
                      </h2>
                      <span className="text-xs text-slate-400">
                        Identical order &amp; options
                      </span>
                    </div>

                    <div className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-[#040915]/85">
                      {detail.questionComparison.map((row) => (
                        <article
                          key={`${detail.id}-${row.questionId}-${row.index}`}
                          className="p-4 sm:p-5 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                            <span className="font-mono">
                              Q{row.index + 1} · {row.category} · {row.difficulty}
                            </span>
                            <span className="text-emerald-300 font-medium">
                              Correct: {row.correctLabel}. {row.correctText}
                            </span>
                          </div>

                          <h3 className="text-sm sm:text-base font-semibold text-slate-100 leading-snug">
                            {row.questionText}
                          </h3>

                          <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07] rounded-xl border border-white/[0.07] bg-[#060E20] text-xs">
                            {[
                              {
                                name: detail.creator.effectiveDisplayName,
                                ans: row.creatorAnswer,
                              },
                              {
                                name:
                                  detail.opponent?.effectiveDisplayName ??
                                  'Opponent',
                                ans: row.opponentAnswer,
                              },
                            ].map((side, idx) => (
                              <div
                                key={`${row.questionId}-side-${idx}`}
                                className="p-3 sm:p-3.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-200 truncate">
                                    {side.name}
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1 font-mono font-bold tabular-nums shrink-0 ${
                                      side.ans.outcome === 'correct'
                                        ? 'text-emerald-400'
                                        : side.ans.outcome === 'incorrect'
                                          ? 'text-rose-400'
                                          : 'text-amber-400'
                                    }`}
                                  >
                                    {side.ans.outcome === 'correct' && (
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                    )}
                                    {side.ans.outcome === 'incorrect' && (
                                      <XCircle className="h-3.5 w-3.5" />
                                    )}
                                    {side.ans.outcome === 'timeout' && (
                                      <Clock className="h-3.5 w-3.5" />
                                    )}
                                    {side.ans.outcome === 'correct'
                                      ? '+10'
                                      : side.ans.outcome === 'incorrect'
                                        ? 'Wrong'
                                        : 'Timeout'}{' '}
                                    · {(side.ans.responseTimeMs / 1000).toFixed(2)}s
                                  </span>
                                </div>
                                <div className="mt-1.5 text-slate-300">
                                  {side.ans.selectedLabel
                                    ? `${side.ans.selectedLabel}. ${side.ans.selectedText ?? ''}`
                                    : 'No answer within 5.0s'}
                                </div>
                              </div>
                            ))}
                          </div>

                          <p className="text-xs text-slate-400 leading-relaxed">
                            {row.explanation}
                          </p>
                          <a
                            href={row.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#60B4FF] hover:underline"
                          >
                            <span>Source reference</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </article>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </SurfacePanel>
        )}

        {shareModalTarget && (
          <ShareChallengeModal
            posterParams={shareModalTarget.posterParams}
            canEditSchedule={shareModalTarget.canEditSchedule}
            onSaveSchedule={handleSaveFriendSchedule}
            onClose={() => setShareModalTarget(null)}
          />
        )}
      </main>
    );
  }

  // -------------------------------------------------------------------------
  // Challenge Hub View (Sui Testnet On-Chain 1v1 + Discord Friend Match)
  // -------------------------------------------------------------------------
  return (
    <main className="qf-animate-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10">
      <SurfacePanel accent className="space-y-6">
        <PageHeader
          kickerIcon={<Swords className="h-3.5 w-3.5 shrink-0" />}
          kickerText="HEAD-TO-HEAD · IDENTICAL 10-QUESTION MATCHUPS"
          title="1v1 Challenges"
          description={
            arenaMode === 'sui_testnet'
              ? 'Verifiable 1v1 duels settled on Sui via zkLogin.'
              : 'Shareable 1v1 invite links and match posters—no on-chain transaction needed.'
          }
          actions={
            arenaMode === 'sui_testnet' ? (
              zkLogin.authenticated ? (
                <button
                  type="button"
                  disabled={onChainBusyAction !== null}
                  onClick={() => {
                    setCreateModalError(null);
                    setCreateModalMode('onchain');
                  }}
                  className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                >
                  {onChainBusyAction === 'create' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <SuiLogo size={15} color="#030712" />
                  )}
                  <span>CREATE ON-CHAIN DUEL</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isConnectingZkLogin}
                  onClick={onConnectZkLogin}
                  className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-sm font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                >
                  {isConnectingZkLogin ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <SuiLogo size={15} color="#030712" />
                  )}
                  <span>Sign in with zkLogin</span>
                </button>
              )
            ) : player ? (
              <button
                type="button"
                disabled={isCreating}
                onClick={() => {
                  setCreateModalError(null);
                  setCreateModalMode('friend');
                }}
                className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
              >
                {isCreating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Swords className="h-4 w-4" />
                )}
                <span>CREATE FRIEND CHALLENGE</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isConnectingZkLogin}
                onClick={onConnectZkLogin}
                className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-sm font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
              >
                {isConnectingZkLogin ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <SuiLogo size={15} color="#030712" />
                )}
                <span>Sign in with zkLogin</span>
              </button>
            )
          }
        />

        {/* Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs<ChallengeArenaMode>
            ariaLabel="Challenge mode"
            value={arenaMode}
            onChange={setArenaMode}
            options={[
              {
                id: 'sui_testnet',
                label: 'On-Chain Duel',
                icon: <SuiLogo size={12} color="#4DA2FF" />,
                tone: 'sui',
              },
              {
                id: 'discord_offchain',
                label: 'Friend Match',
                icon: <Swords className="h-3.5 w-3.5 text-[#4DA2FF]" />,
                tone: 'discord',
              },
            ]}
          />

          {arenaMode === 'sui_testnet' && (
            <button
              type="button"
              onClick={() => void loadOnChainList()}
              disabled={isLoadingOnChainList}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#040915] px-3.5 text-xs font-medium text-slate-300 hover:border-[#4DA2FF]/45 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingOnChainList ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          )}
        </div>

        {/* SUI ON-CHAIN 1V1 HUB */}
        {arenaMode === 'sui_testnet' && (
          <div className="space-y-5">
            {onChainError && (
              <AlertBanner tone="error">{onChainError}</AlertBanner>
            )}

            {zkLogin.authenticated && !proverConfigured && (
              <AlertBanner tone="warning">
                On-chain signing is currently unavailable. You can still browse active challenges.
              </AlertBanner>
            )}

            {!zkLogin.authenticated && (
              <AlertBanner
                tone="info"
                title="Sign in with zkLogin to create or join on-chain duels"
                action={
                  <button
                    type="button"
                    onClick={onPlaySolo}
                    className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#060E20] px-3.5 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 whitespace-nowrap"
                  >
                    <span>Play Solo Guest Round</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                }
              >
                Solo guest play remains available anytime without sign-in.
              </AlertBanner>
            )}

            {isLoadingOnChainList ? (
              <div className="py-12 flex items-center justify-center gap-2.5 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
                <span>Loading on-chain challenges...</span>
              </div>
            ) : onChainChallenges.length === 0 ? (
              <EmptyState
                icon={<Swords className="h-6 w-6" />}
                title="No active on-chain challenges"
                description="Sign in with zkLogin to start a new on-chain 1v1 duel."
              />
            ) : (
              <div className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-[#040915]/85 overflow-hidden">
                {onChainChallenges.map((item) => {
                  const statusInfo = formatStatusLabel(item.status);
                  const creatorName =
                    item.creatorDisplayName ||
                    shortenSuiAddress(item.creator, 4, 8);
                  const opponentName = item.opponent
                    ? item.opponentDisplayName ||
                      shortenSuiAddress(item.opponent, 4, 8)
                    : item.targetOpponent
                      ? `Reserved ${shortenSuiAddress(item.targetOpponent, 4, 8)}`
                      : 'Open Challenge';
                  const canShareGraphic = canViewerShareChallengeGraphic(
                    item.status,
                    item.viewerRole,
                  );

                  return (
                    <div
                      key={item.challengeId}
                      className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-white/[0.025] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex items-center -space-x-2 shrink-0">
                          <PlayerAvatar
                            displayName={creatorName}
                            avatarUrl={item.creatorAvatarUrl}
                            discordAvatarUrl={item.creatorDiscordAvatarUrl ?? null}
                            preset={item.creatorAvatarPreset ?? 'sui_droplet'}
                            size="sm"
                          />
                          {item.opponent && (
                            <PlayerAvatar
                              displayName={opponentName}
                              avatarUrl={item.opponentAvatarUrl}
                              discordAvatarUrl={
                                item.opponentDiscordAvatarUrl ?? null
                              }
                              preset={item.opponentAvatarPreset ?? 'sui_droplet'}
                              size="sm"
                              className="ring-2 ring-[#040915]"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100">
                            <span className="truncate">{creatorName}</span>
                            <span className="text-slate-500">vs</span>
                            <span className="truncate">{opponentName}</span>
                            <span className="text-slate-600" aria-hidden="true">
                              ·
                            </span>
                            <span className={`text-xs ${statusInfo.className}`}>
                              {statusInfo.label}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-400 font-mono tabular-nums">
                            {formatDateTime(item.createdAtMs)}
                            {item.scheduledAtMs
                              ? nowMs < item.scheduledAtMs
                                ? ` · Starts in ${formatCountdownDuration(item.scheduledAtMs - nowMs)}`
                                : item.windowEndsAtMs && nowMs < item.windowEndsAtMs
                                  ? ` · Open (${formatCountdownDuration(item.windowEndsAtMs - nowMs)} left)`
                                  : item.scheduledForfeitWinner
                                    ? ' · Window closed (Forfeit)'
                                    : ' · Window closed'
                              : ''}
                            {item.creatorResult && item.opponentResult
                              ? ` · Score ${item.creatorResult.score} vs ${item.opponentResult.score}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canShareGraphic && (
                          <button
                            type="button"
                            onClick={() => openOnChainShareModal(item)}
                            className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#081020] px-3 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 whitespace-nowrap"
                          >
                            <ImageIcon className="h-3.5 w-3.5 text-[#4DA2FF]" />
                            <span>Share Graphic</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectChallenge(item.challengeId)}
                          className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3.5 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 whitespace-nowrap"
                        >
                          <span>
                            {item.canAccept
                              ? 'Inspect & Accept'
                              : item.canPlay
                                ? 'Open & Play'
                                : 'Inspect'}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* FRIEND OFF-CHAIN CHALLENGES HUB */}
        {arenaMode === 'discord_offchain' && (
          <>
            {error && <AlertBanner tone="error">{error}</AlertBanner>}

            {!player ? (
              <EmptyState
                icon={<Swords className="h-6 w-6" />}
                title="Sign in to create or accept 1v1 Friend Challenges"
                description="Sign in with zkLogin to generate challenge links, accept friend invites, create shareable posters, and compare verified answers."
                action={
                  <button
                    type="button"
                    onClick={onPlaySolo}
                    className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-white/[0.1] bg-[#081020] px-4 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 whitespace-nowrap"
                  >
                    <span>Play Solo Guest Round</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                }
              />
            ) : isLoadingList ? (
              <div className="py-12 flex items-center justify-center gap-2.5 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
                <span>Loading your challenges...</span>
              </div>
            ) : challenges.length === 0 ? (
              <EmptyState
                icon={<Swords className="h-6 w-6" />}
                title="No friend challenges created or accepted yet"
                description="Click Create Friend Challenge above to generate a unique shareable link and poster for your 1v1 duel."
              />
            ) : (
              <div className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-[#040915]/85 overflow-hidden">
                {challenges.map((item) => {
                  const statusInfo = formatStatusLabel(item.status);
                  const rival =
                    item.viewerRole === 'creator'
                      ? item.opponent
                      : item.creator;
                  const canShareGraphic = canViewerShareChallengeGraphic(
                    item.status,
                    item.viewerRole,
                  );

                  return (
                    <div
                      key={item.id}
                      className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-white/[0.025] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex items-center -space-x-2 shrink-0">
                          <PlayerAvatar
                            displayName={item.creator.effectiveDisplayName}
                            avatarUrl={item.creator.avatarUrl}
                            discordAvatarUrl={item.creator.discordAvatarUrl}
                            preset={item.creator.customAvatarPreset}
                            size="sm"
                          />
                          {item.opponent && (
                            <PlayerAvatar
                              displayName={item.opponent.effectiveDisplayName}
                              avatarUrl={item.opponent.avatarUrl}
                              discordAvatarUrl={item.opponent.discordAvatarUrl}
                              preset={item.opponent.customAvatarPreset}
                              size="sm"
                              className="ring-2 ring-[#040915]"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100">
                            <span className="truncate">
                              {rival
                                ? `${item.creator.effectiveDisplayName} vs ${item.opponent?.effectiveDisplayName ?? rival.effectiveDisplayName}`
                                : `${item.creator.effectiveDisplayName} · Open Challenge`}
                            </span>
                            <span className="text-slate-600" aria-hidden="true">
                              ·
                            </span>
                            <span className={`text-xs ${statusInfo.className}`}>
                              {statusInfo.label}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-400 font-mono break-words tabular-nums">
                            Created {formatDateTime(item.createdAt)}
                            {item.scheduledAt && (() => {
                              const startMs = Date.parse(item.scheduledAt);
                              if (!Number.isFinite(startMs)) return '';
                              const endMs = item.scheduledWindowEndsAt
                                ? Date.parse(item.scheduledWindowEndsAt)
                                : startMs + CHALLENGE_GRACE_WINDOW_MS;
                              if (nowMs < startMs) {
                                return ` · Starts in ${formatCountdownDuration(startMs - nowMs)}`;
                              }
                              if (nowMs < endMs) {
                                return ` · Open (${formatCountdownDuration(endMs - nowMs)} left)`;
                              }
                              return item.forfeitWinner
                                ? ' · Window closed (Forfeit)'
                                : ' · Window closed';
                            })()}
                            {item.status === 'completed' &&
                            item.creatorSummary &&
                            item.opponentSummary
                              ? ` · Score ${item.creatorSummary.finalScore} vs ${item.opponentSummary.finalScore}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canShareGraphic && (
                          <button
                            type="button"
                            onClick={() => openFriendShareModal(item)}
                            className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#081020] px-3 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 whitespace-nowrap shrink-0"
                          >
                            <ImageIcon className="h-3.5 w-3.5 text-[#4DA2FF]" />
                            <span>Share Graphic</span>
                          </button>
                        )}
                        {item.status === 'pending' &&
                          item.viewerRole === 'creator' && (
                            <button
                              type="button"
                              onClick={() => void handleCopyLink(item.id)}
                              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#081020] px-3 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 whitespace-nowrap shrink-0"
                            >
                              {copiedKey === `link:${item.id}` ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span>Copy Link</span>
                                </>
                              )}
                            </button>
                          )}

                        <button
                          type="button"
                          onClick={() => onSelectChallenge(item.id)}
                          className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3.5 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 whitespace-nowrap shrink-0"
                        >
                          <span>
                            {item.status === 'completed'
                              ? 'View Comparison'
                              : !item.viewerStarted &&
                                  item.status !== 'expired' &&
                                  item.status !== 'declined'
                                ? 'Open & Play'
                                : 'Open'}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </SurfacePanel>

      {createModalMode && (
        <CreateChallengeModal
          mode={createModalMode}
          isSubmitting={
            createModalMode === 'onchain'
              ? onChainBusyAction === 'create'
              : isCreating
          }
          errorMessage={createModalError}
          onConfirm={(scheduledAtIso) =>
            createModalMode === 'onchain'
              ? handleCreateOnChainChallenge(scheduledAtIso)
              : handleCreateChallenge(scheduledAtIso)
          }
          onClose={() => {
            setCreateModalError(null);
            setCreateModalMode(null);
          }}
        />
      )}

      {shareModalTarget && (
        <ShareChallengeModal
          posterParams={shareModalTarget.posterParams}
          canEditSchedule={shareModalTarget.canEditSchedule}
          onSaveSchedule={handleSaveFriendSchedule}
          onClose={() => setShareModalTarget(null)}
        />
      )}
    </main>
  );
}
