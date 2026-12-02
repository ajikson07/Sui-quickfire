import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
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
  fetchPlayerChallenges,
} from '../api/client';
import type {
  ChallengeDetail,
  ChallengeSummary,
  PlayerProfile,
} from '../types/game';
import {
  buildChallengeInviteMessage,
  buildChallengeUrl,
  buildDiscordCommunityShareMessage,
  canNativeShareUrl,
  shareLinkNatively,
} from '../utils/share';
import { DiscordMark } from './DiscordMark';
import { PlayerAvatar } from './PlayerAvatar';

interface ChallengesScreenProps {
  player: PlayerProfile | null;
  selectedChallengeId: string | null;
  refreshTrigger?: number;
  isConnectingDiscord: boolean;
  isStartingChallenge: boolean;
  onConnectDiscord: (pendingChallengeId?: string) => void;
  onSelectChallenge: (challengeId: string | null) => void;
  onStartChallengePlay: (challengeId: string) => void;
  onPlaySolo: () => void;
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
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

export function ChallengesScreen({
  player,
  selectedChallengeId,
  refreshTrigger = 0,
  isConnectingDiscord,
  isStartingChallenge,
  onConnectDiscord,
  onSelectChallenge,
  onStartChallengePlay,
  onPlaySolo,
}: ChallengesScreenProps) {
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

  useEffect(() => {
    if (selectedChallengeId) {
      void loadDetail(selectedChallengeId);
    } else {
      setDetail(null);
      void loadList();
    }
  }, [loadDetail, loadList, player?.id, refreshTrigger, selectedChallengeId]);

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

  const handleCreateChallenge = async () => {
    setError(null);
    setIsCreating(true);
    try {
      const { challenge } = await createFriendChallenge();
      setDetail(challenge);
      onSelectChallenge(challenge.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to create challenge.',
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleAccept = async (challengeId: string) => {
    setError(null);
    setIsAccepting(true);
    try {
      const { challenge } = await acceptFriendChallenge(challengeId);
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

  // -------------------------------------------------------------------------
  // Challenge Detail / Matchup / Comparison View
  // -------------------------------------------------------------------------
  if (selectedChallengeId) {
    const statusInfo = detail ? formatStatusLabel(detail.status) : null;
    const shareUrl = buildShareUrl(selectedChallengeId);

    return (
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 sm:py-12 space-y-6">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setError(null);
              onSelectChallenge(null);
            }}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.09] bg-[#081020] px-3 text-xs font-semibold text-slate-300 hover:border-[#4DA2FF]/45 hover:text-slate-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All Challenges</span>
          </button>

          <button
            type="button"
            onClick={() => void loadDetail(selectedChallengeId)}
            disabled={isLoadingDetail}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.09] bg-[#081020] px-3 text-xs font-semibold text-slate-300 hover:border-[#4DA2FF]/45 hover:text-slate-100 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingDetail ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
            <div className="flex-1">
              <p>{error}</p>
            </div>
          </div>
        )}

        {isLoadingDetail ? (
          <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-8 flex items-center justify-center gap-2.5 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
            <span>Loading challenge details...</span>
          </section>
        ) : !detail ? (
          <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-8 text-center space-y-4">
            <h1 className="font-display text-2xl font-bold text-slate-100">
              Challenge unavailable
            </h1>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              This challenge link may be invalid, expired, or already filled by two other players.
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={onPlaySolo}
                className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-xs font-extrabold text-[#040812]"
              >
                <span>PLAY SOLO ROUND</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </section>
        ) : (
          <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 shadow-[0_20px_56px_rgba(0,0,0,0.45)] space-y-6">
            {/* Challenge Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <Swords className="h-3.5 w-3.5 text-[#4DA2FF]" />
                  <span className="text-[#4DA2FF]">HEAD-TO-HEAD CHALLENGE</span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className={statusInfo?.className}>{statusInfo?.label}</span>
                </div>
                <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-extrabold text-slate-50 break-words">
                  {detail.creator.effectiveDisplayName}
                  {detail.opponent
                    ? ` vs ${detail.opponent.effectiveDisplayName}`
                    : ' issued a SUI QUICKFIRE Challenge'}
                </h1>
                <p className="mt-1 text-xs text-slate-400 font-mono break-words">
                  ID {detail.id} · {detail.questionCount} locked questions · 5s per question · Expires {formatDateTime(detail.expiresAt)}
                </p>
              </div>
            </div>

            {/* Guest prompt when opening a share link */}
            {detail.requiresAuth && (
              <div className="rounded-2xl border border-[#5865F2]/40 bg-[#5865F2]/10 p-5 sm:p-6 space-y-4">
                <div className="flex items-center gap-3">
                  <PlayerAvatar
                    displayName={detail.creator.effectiveDisplayName}
                    discordAvatarUrl={detail.creator.discordAvatarUrl}
                    preset={detail.creator.customAvatarPreset}
                    size="md"
                  />
                  <div>
                    <div className="text-sm font-bold text-slate-100">
                      {detail.creator.effectiveDisplayName} challenged you
                    </div>
                    <div className="text-xs text-slate-300">
                      Connect your Discord account to accept this challenge and play the exact same 10 questions.
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={isConnectingDiscord}
                    onClick={() => onConnectDiscord(detail.id)}
                    className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-[#5865F2] px-5 text-xs font-bold text-white hover:brightness-110 disabled:opacity-60"
                  >
                    {isConnectingDiscord ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <DiscordMark size={16} />
                    )}
                    <span>Connect Discord to Accept</span>
                  </button>
                  <button
                    type="button"
                    onClick={onPlaySolo}
                    className="inline-flex h-11 cursor-pointer items-center rounded-xl border border-white/[0.1] bg-[#040812] px-4 text-xs font-semibold text-slate-300 hover:text-slate-100"
                  >
                    Play Solo as Guest Instead
                  </button>
                </div>
              </div>
            )}

            {/* Authenticated Matchup Lobby / Share & Play Controls */}
            {!detail.requiresAuth && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Creator Card */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#040812]/85 p-5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <PlayerAvatar
                          displayName={detail.creator.effectiveDisplayName}
                          discordAvatarUrl={detail.creator.discordAvatarUrl}
                          preset={detail.creator.customAvatarPreset}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Challenger
                          </div>
                          <div className="font-semibold text-slate-100 truncate">
                            {detail.creator.effectiveDisplayName}
                          </div>
                          <div className="text-xs text-slate-400 truncate">
                            @{detail.creator.discordUsername}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        {detail.creatorSummary ? (
                          <div className="font-mono text-2xl font-extrabold text-[#4DA2FF] tabular-nums">
                            {detail.creatorSummary.finalScore}
                            <span className="text-xs font-normal text-slate-500">
                              {' '}
                              / 1,000
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs font-medium text-slate-400">
                            {detail.creatorCompleted
                              ? 'Attempt locked in'
                              : 'Not played yet'}
                          </span>
                        )}
                      </div>
                    </div>

                    {detail.creatorSummary && (
                      <div className="mt-4 pt-3 border-t border-white/[0.06] flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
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

                  {/* Opponent Card */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#040812]/85 p-5">
                    {detail.opponent ? (
                      <>
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <PlayerAvatar
                              displayName={detail.opponent.effectiveDisplayName}
                              discordAvatarUrl={detail.opponent.discordAvatarUrl}
                              preset={detail.opponent.customAvatarPreset}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                                Opponent
                              </div>
                              <div className="font-semibold text-slate-100 truncate">
                                {detail.opponent.effectiveDisplayName}
                              </div>
                              <div className="text-xs text-slate-400 truncate">
                                @{detail.opponent.discordUsername}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            {detail.opponentSummary ? (
                              <div className="font-mono text-2xl font-extrabold text-[#4DA2FF] tabular-nums">
                                {detail.opponentSummary.finalScore}
                                <span className="text-xs font-normal text-slate-500">
                                  {' '}
                                  / 1,000
                                </span>
                              </div>
                            ) : (
                              <span className="text-xs font-medium text-slate-400">
                                {detail.opponentCompleted
                                  ? 'Attempt locked in'
                                  : 'Not played yet'}
                              </span>
                            )}
                          </div>
                        </div>

                        {detail.opponentSummary && (
                          <div className="mt-4 pt-3 border-t border-white/[0.06] flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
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
                        <div className="mt-1 text-xs text-slate-400">
                          Share the invite link below so your friend receives the exact same 10 questions in the exact same order.
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Winner / Tie Banner when completed */}
                {detail.status === 'completed' && detail.winner && (
                  <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Trophy className="h-6 w-6 text-amber-300 shrink-0" />
                      <div>
                        <div className="font-display text-lg font-extrabold text-slate-50">
                          {detail.winner === 'tie'
                            ? "It's a Tie!"
                            : detail.winner === 'creator'
                              ? `${detail.creator.effectiveDisplayName} Wins!`
                              : `${detail.opponent?.effectiveDisplayName ?? 'Opponent'} Wins!`}
                        </div>
                        <div className="text-xs text-slate-300">
                          Both participants completed identical 10-question, 5-second server-verified rounds.
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Share Link & Invitation Box when pending */}
                {detail.status === 'pending' && detail.viewerRole === 'creator' && (
                  <div className="rounded-2xl border border-[#4DA2FF]/30 bg-[#040812]/90 p-4 sm:p-5 space-y-3">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-[#4DA2FF]">
                        Invite a Friend or Share in Discord
                      </div>
                      <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                        Issued by{' '}
                        <strong className="text-slate-100">
                          {detail.creator.effectiveDisplayName}
                        </strong>{' '}
                        · Recipients open directly onto this 10-question challenge screen with identical questions, order, and 5-second timer.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        readOnly
                        value={shareUrl}
                        aria-label="Shareable challenge URL"
                        onFocus={(e) => e.currentTarget.select()}
                        className="min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-[#081020] px-3.5 py-2.5 font-mono text-xs text-slate-200 focus:border-[#4DA2FF] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyLink(detail.id)}
                        className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 whitespace-nowrap"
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
                        className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#040812] hover:brightness-110 whitespace-nowrap"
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
                        className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/15 px-4 text-xs font-bold text-[#C7D2FE] hover:bg-[#5865F2]/25 whitespace-nowrap"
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
                      <p className="text-xs text-[#4DA2FF]">{shareNote}</p>
                    )}
                  </div>
                )}

                {/* Primary Match Actions */}
                {detail.status === 'expired' ? (
                  <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-3 text-xs text-slate-400">
                    This challenge expired before both players completed their attempts.
                  </div>
                ) : detail.status === 'declined' ? (
                  <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3.5 text-xs sm:text-sm text-rose-200 flex items-center gap-2.5">
                    <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    <span>
                      This challenge invitation was declined and can no longer be played.
                    </span>
                  </div>
                ) : detail.canAccept ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={isAccepting || isDeclining}
                      onClick={() => void handleAccept(detail.id)}
                      className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold text-[#040812] hover:brightness-110 disabled:opacity-60"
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
                      className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-5 text-sm font-bold text-rose-200 hover:bg-rose-500/20 disabled:opacity-60"
                    >
                      {isDeclining ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <XCircle className="h-4 w-4" />
                      )}
                      <span>DECLINE CHALLENGE</span>
                    </button>
                  </div>
                ) : detail.canPlay ? (
                  <div className="rounded-2xl border border-[#4DA2FF]/30 bg-[#4DA2FF]/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                      <strong className="text-slate-50 block">
                        Ready for your challenge attempt?
                      </strong>
                      One attempt only · 10 questions · 5 seconds each · Exact same questions and A/B/C options for both players.
                    </div>
                    <button
                      type="button"
                      disabled={isStartingChallenge}
                      onClick={() => onStartChallengePlay(detail.id)}
                      className="inline-flex h-12 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold text-[#040812] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                    >
                      {isStartingChallenge ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ArrowRight className="h-4 w-4" />
                      )}
                      <span>START CHALLENGE ROUND</span>
                    </button>
                  </div>
                ) : detail.status !== 'completed' ? (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#040812]/80 px-4 py-3.5 text-xs sm:text-sm text-slate-300 flex items-center gap-2.5">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-[#4DA2FF]" />
                    <span>
                      {detail.viewerCompleted
                        ? 'Your attempt is locked in. Full side-by-side comparison unlocks as soon as your opponent finishes.'
                        : 'Your attempt has already been started for this challenge.'}
                    </span>
                  </div>
                ) : null}

                {/* Full Question-by-Question Comparison when Completed */}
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

                    <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#040812]/85">
                      {detail.questionComparison.map((row) => (
                        <article
                          key={`${detail.id}-${row.questionId}-${row.index}`}
                          className="p-4 sm:p-5 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                            <span>
                              Q{row.index + 1} · {row.category} · {row.difficulty}
                            </span>
                            <span className="text-emerald-300 font-medium">
                              Correct: {row.correctLabel}. {row.correctText}
                            </span>
                          </div>

                          <h3 className="text-sm sm:text-base font-semibold text-slate-100">
                            {row.questionText}
                          </h3>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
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
                                className="rounded-xl border border-white/[0.07] bg-[#070E1D] p-3"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-200 truncate">
                                    {side.name}
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1 font-mono font-bold ${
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
                                      ? '+100'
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
                            className="inline-flex items-center gap-1 text-xs text-[#4DA2FF] hover:underline"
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
          </section>
        )}
      </main>
    );
  }

  // -------------------------------------------------------------------------
  // Challenge Hub View
  // -------------------------------------------------------------------------
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 sm:py-12 space-y-6">
      <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 shadow-[0_20px_56px_rgba(0,0,0,0.45)]">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div>
            <div className="flex items-center gap-2 text-[#4DA2FF] text-xs font-semibold tracking-wider">
              <Swords className="h-3.5 w-3.5 shrink-0" />
              <span>HEAD-TO-HEAD · IDENTICAL 10-QUESTION MATCHUPS</span>
            </div>
            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50">
              Challenge a Friend
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-300 leading-relaxed">
              Create a shareable challenge link. Both players receive the exact same 10 questions, question order, A/B/C option placements, and 5-second countdown—with answers revealed only after both finish.
            </p>
          </div>

          {player ? (
            <button
              type="button"
              disabled={isCreating}
              onClick={() => void handleCreateChallenge()}
              className="inline-flex h-12 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold text-[#040812] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
            >
              {isCreating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Swords className="h-4 w-4" />
              )}
              <span>CREATE CHALLENGE</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isConnectingDiscord}
              onClick={() => onConnectDiscord()}
              className="inline-flex h-12 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-5 text-sm font-bold text-white hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
            >
              {isConnectingDiscord ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <DiscordMark size={16} />
              )}
              <span>Connect Discord to Challenge</span>
            </button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-center gap-2.5 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {!player ? (
          <div className="mt-6 rounded-2xl border border-white/[0.07] bg-[#040812]/80 p-6 sm:p-8 text-center space-y-3">
            <p className="text-base font-semibold text-slate-100">
              Discord identity required for friend challenges
            </p>
            <p className="text-sm text-slate-400 max-w-lg mx-auto">
              Guests can play solo SUI QUICKFIRE rounds anytime without registration. Connect Discord to create challenge links, accept friend invites, and compare verified match results.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={onPlaySolo}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.1] bg-[#081020] px-4 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45"
              >
                <span>Play Solo Guest Round</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : isLoadingList ? (
          <div className="py-12 flex items-center justify-center gap-2.5 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
            <span>Loading your challenges...</span>
          </div>
        ) : challenges.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-6 py-10 text-center">
            <p className="text-base font-semibold text-slate-200">
              No challenges created or accepted yet
            </p>
            <p className="mt-1.5 text-sm text-slate-400">
              Click Create Challenge above to generate a unique shareable link and test a friend on identical Sui questions.
            </p>
          </div>
        ) : (
          <div className="mt-6 divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#040812]/85">
            {challenges.map((item) => {
              const statusInfo = formatStatusLabel(item.status);
              const rival =
                item.viewerRole === 'creator' ? item.opponent : item.creator;

              return (
                <div
                  key={item.id}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {rival ? (
                      <PlayerAvatar
                        displayName={rival.effectiveDisplayName}
                        discordAvatarUrl={rival.discordAvatarUrl}
                        preset={rival.customAvatarPreset}
                        size="sm"
                      />
                    ) : (
                      <div className="h-7 w-7 rounded-lg border border-white/[0.1] bg-[#081020] flex items-center justify-center text-slate-400 shrink-0">
                        <Swords className="h-3.5 w-3.5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100">
                        <span className="truncate">
                          {rival
                            ? `vs ${rival.effectiveDisplayName}`
                            : 'Open Challenge Link'}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className={`text-xs ${statusInfo.className}`}>
                          {statusInfo.label}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-400 font-mono break-words">
                        {item.id} · Created {formatDateTime(item.createdAt)}
                        {item.status === 'completed' &&
                        item.creatorSummary &&
                        item.opponentSummary
                          ? ` · Score ${item.creatorSummary.finalScore} vs ${item.opponentSummary.finalScore}`
                          : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {item.status === 'pending' &&
                      item.viewerRole === 'creator' && (
                        <button
                          type="button"
                          onClick={() => void handleCopyLink(item.id)}
                          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#081020] px-3 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 whitespace-nowrap"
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
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3.5 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25"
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
      </section>
    </main>
  );
}
