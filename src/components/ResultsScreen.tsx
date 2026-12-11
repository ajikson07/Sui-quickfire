import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Home,
  Loader2,
  RotateCcw,
  Share2,
  ShieldCheck,
  Swords,
  Trophy,
  XCircle,
} from 'lucide-react';
import { getSuiTestnetTxUrl, shortenSuiAddress } from '../sui/constants';
import type {
  AnyRoundAttestation,
  OnChainPlayerProfile,
  PlayerProfile,
  RoundResult,
  ZkLoginSessionState,
} from '../types/game';
import {
  type RenderedResultCard,
  cardOptionsFromPlayer,
  getShareAppUrl,
  renderResultCardPng,
} from '../utils/share';
import { DiscordMark } from './DiscordMark';
import { PlayerAvatar } from './PlayerAvatar';
import { ShareResultModal } from './ShareResultModal';
import { SuiLogo } from './SuiLogo';
import { AlertBanner, StatBar, SurfacePanel } from './ui/QuickfireUI';

export type RoundSaveStatus =
  | 'guest_local'
  | 'saving'
  | 'saved_verified'
  | 'save_error';

export type ResultProvenance =
  | 'guest_verifier'
  | 'sui_ranked_verifier'
  | 'discord_server';

export interface OnChainTxState {
  status: 'idle' | 'recording' | 'confirmed' | 'delayed' | 'failed';
  digest: string | null;
  error: string | null;
  delayReason?: 'gas' | 'credentials' | 'prover' | null;
  initializingProfile?: boolean;
}

interface ResultsScreenProps {
  result: RoundResult | null;
  resultProvenance: ResultProvenance;
  player: PlayerProfile | null;
  zkLogin: ZkLoginSessionState;
  onChainProfile?: OnChainPlayerProfile | null;
  proverConfigured: boolean;
  gasSponsorshipEnabled?: boolean;
  pendingAttestation: AnyRoundAttestation | null;
  onChainTxState: OnChainTxState;
  inviteUrl?: string | null;
  saveStatus: RoundSaveStatus;
  saveError: string | null;
  isRetryingSave?: boolean;
  isConnectingDiscord: boolean;
  isConnectingZkLogin: boolean;
  onRetrySave?: () => void;
  onRetryRecord?: () => void;
  onReauthorizeAndRecord?: () => void;
  onConnectDiscord: () => void;
  onConnectZkLogin: () => void;
  onOpenProfile: () => void;
  onOpenLeaderboard: () => void;
  onOpenChallenges: () => void;
  onPlayAgain: () => void;
  onGoHome: () => void;
}

const SCORE_GAUGE_RADIUS = 76;
const SCORE_GAUGE_CIRCUMFERENCE = 2 * Math.PI * SCORE_GAUGE_RADIUS;

export function ResultsScreen({
  result,
  resultProvenance,
  player,
  zkLogin,
  onChainProfile = null,
  proverConfigured,
  gasSponsorshipEnabled = false,
  pendingAttestation,
  onChainTxState,
  inviteUrl = null,
  saveStatus,
  saveError,
  isRetryingSave = false,
  isConnectingDiscord,
  isConnectingZkLogin,
  onRetrySave,
  onRetryRecord,
  onReauthorizeAndRecord,
  onConnectDiscord,
  onConnectZkLogin,
  onOpenProfile,
  onOpenLeaderboard,
  onOpenChallenges,
  onPlayAgain,
  onGoHome,
}: ResultsScreenProps) {
  const [showReview, setShowReview] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [preRenderedCard, setPreRenderedCard] =
    useState<RenderedResultCard | null>(null);

  const shareUrl = inviteUrl?.trim() || getShareAppUrl();

  const onChainCustomName =
    onChainProfile?.displayName?.trim() &&
    onChainProfile.displayName.trim().toLowerCase() !== 'sui player'
      ? onChainProfile.displayName.trim()
      : '';
  const resolvedPlayerName =
    player?.effectiveDisplayName ??
    (onChainCustomName ||
      (zkLogin.suiAddress
        ? `Sui ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`
        : ''));

  // Pre-render 1080x1350 PNG File on mount so Share modal & Web Share API have it immediately
  useEffect(() => {
    if (!result) {
      setPreRenderedCard(null);
      return;
    }
    let active = true;
    const options = cardOptionsFromPlayer(player, {
      playerName: resolvedPlayerName || undefined,
      suiAddress: player?.suiAddress ?? zkLogin.suiAddress ?? null,
      customAvatarPreset:
        player?.customAvatarPreset ?? onChainProfile?.avatarPreset,
      shareUrl,
    });
    renderResultCardPng(result, options)
      .then((card) => {
        if (active) setPreRenderedCard(card);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [
    onChainProfile?.avatarPreset,
    player,
    resolvedPlayerName,
    result,
    shareUrl,
    zkLogin.suiAddress,
  ]);

  if (!result) {
    return (
      <main className="qf-animate-enter relative mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6 sm:py-16">
        <SurfacePanel accent className="text-center space-y-5">
          {saveStatus === 'saving' ? (
            <>
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-[#4DA2FF]/35 bg-[#4DA2FF]/12">
                <Loader2 className="h-7 w-7 animate-spin text-[#4DA2FF]" />
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-50 text-balance">
                Verifying Round Answers...
              </h1>
              <p className="mx-auto max-w-md text-sm text-slate-400 leading-relaxed">
                Checking your answers and calculating your official round score.
              </p>
            </>
          ) : (
            <>
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-rose-500/35 bg-rose-500/12">
                <AlertCircle className="h-7 w-7 text-rose-400" />
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-50 text-balance">
                Verification Required
              </h1>
              <p className="mx-auto max-w-lg text-sm text-rose-200 leading-relaxed">
                {saveError ||
                  'Unable to verify this round right now.'}
              </p>
              <p className="mx-auto max-w-md text-xs text-slate-400 leading-relaxed">
                Your submitted choices are preserved. Retry verification below.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                {onRetrySave && (
                  <button
                    type="button"
                    disabled={isRetryingSave}
                    onClick={onRetrySave}
                    className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-6 text-sm font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60"
                  >
                    {isRetryingSave ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RotateCcw className="h-4 w-4" />
                    )}
                    <span>
                      {isRetryingSave ? 'Retrying...' : 'Retry Verification'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onGoHome}
                  className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.12] bg-[#040915] px-5 text-sm font-bold text-slate-300 hover:text-slate-100"
                >
                  <Home className="h-4 w-4" />
                  <span>Home</span>
                </button>
              </div>
            </>
          )}
        </SurfacePanel>
      </main>
    );
  }

  const isPerfectScore = result.score === result.maxScore;
  const scoreRatio = Math.max(0, Math.min(1, result.score / result.maxScore));
  const gaugeDashoffset = SCORE_GAUGE_CIRCUMFERENCE * (1 - scoreRatio);

  return (
    <main className="qf-animate-enter relative mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10 space-y-6">
      <SurfacePanel
        accent={!isPerfectScore}
        className={`relative overflow-hidden ${
          isPerfectScore
            ? 'border-emerald-400/45 shadow-[0_24px_72px_rgba(16,185,129,0.16)]'
            : ''
        }`}
      >
        {/* Subtle radial highlight behind score dial */}
        <div
          className={`pointer-events-none absolute -top-24 left-12 h-72 w-72 rounded-full blur-3xl ${
            isPerfectScore ? 'bg-emerald-500/18' : 'bg-[#4DA2FF]/16'
          }`}
        />

        {/* Top Score Showcase */}
        <div className="relative z-10 flex flex-col md:flex-row items-center gap-7 md:gap-10 border-b border-white/[0.08] pb-7">
          {/* Circular Score Centerpiece */}
          <div className="relative flex h-44 w-44 sm:h-48 sm:w-48 shrink-0 items-center justify-center">
            <svg
              className="h-full w-full -rotate-90"
              viewBox="0 0 184 184"
              aria-hidden="true"
            >
              <circle
                cx="92"
                cy="92"
                r={SCORE_GAUGE_RADIUS}
                fill="rgba(4, 9, 21, 0.85)"
                stroke="rgba(255, 255, 255, 0.08)"
                strokeWidth="11"
              />
              <circle
                cx="92"
                cy="92"
                r={SCORE_GAUGE_RADIUS}
                fill="none"
                stroke={isPerfectScore ? '#34D399' : '#4DA2FF'}
                strokeWidth="11"
                strokeLinecap="round"
                strokeDasharray={SCORE_GAUGE_CIRCUMFERENCE}
                strokeDashoffset={gaugeDashoffset}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] font-semibold tracking-widest text-slate-400">
                SCORE
              </span>
              <span className="mt-0.5 font-mono text-4xl sm:text-5xl font-extrabold text-slate-50 tabular-nums leading-none">
                {result.score}
              </span>
              <span className="mt-1 font-mono text-xs font-medium text-slate-400 tabular-nums">
                / {result.maxScore.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Classification & Summary */}
          <div className="flex-1 text-center md:text-left min-w-0">
            <div className="inline-flex items-center gap-2 text-sm font-bold tracking-wide">
              <SuiLogo
                size={15}
                color={isPerfectScore ? '#34D399' : '#4DA2FF'}
              />
              <span className={isPerfectScore ? 'text-emerald-400' : 'text-[#60B4FF]'}>
                {isPerfectScore
                  ? 'Perfect Round · Sui Master'
                  : result.performance.label}
              </span>
            </div>

            <h1 className="mt-1.5 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50 text-balance">
              {isPerfectScore ? 'Flawless Execution' : 'Round Complete'}
            </h1>

            <p className="mt-2.5 max-w-2xl text-sm sm:text-base text-slate-300/90 leading-relaxed">
              {result.performance.summary}
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center md:justify-start gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-400 font-mono tabular-nums">
              <span>{result.correctCount} / 10 correct</span>
              <span aria-hidden="true">·</span>
              <span>{result.accuracyPercent}% accuracy</span>
              <span aria-hidden="true">·</span>
              <span>{(result.totalTimeMs / 1000).toFixed(1)}s total</span>
            </div>
          </div>
        </div>

        {/* Hairline Metric Bar */}
        <StatBar
          className="relative z-10 mt-6"
          items={[
            {
              label: 'Correct',
              value: result.correctCount,
              valueClassName: 'text-emerald-400',
            },
            {
              label: 'Incorrect',
              value: result.incorrectCount,
              valueClassName: 'text-rose-400',
            },
            {
              label: 'Unanswered',
              value: result.unansweredCount,
              valueClassName: 'text-amber-400',
            },
            {
              label: 'Accuracy',
              value: `${result.accuracyPercent}%`,
              valueClassName: 'text-slate-100',
            },
            {
              label: 'Avg Response',
              value: `${(result.averageResponseMs / 1000).toFixed(2)}s`,
              valueClassName: 'text-slate-100',
            },
            {
              label: 'Total Time',
              value: `${(result.totalTimeMs / 1000).toFixed(1)}s`,
              valueClassName: 'text-[#60B4FF]',
            },
          ]}
        />

        {/* Primary Action Row */}
        <div className="relative z-10 mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={onPlayAgain}
            className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-5 text-sm font-extrabold tracking-wide text-[#030712] shadow-[0_10px_28px_rgba(77,162,255,0.3)] hover:brightness-110 transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
          >
            <RotateCcw className="h-4 w-4" />
            <span>PLAY AGAIN</span>
          </button>

          <button
            type="button"
            onClick={() => setShowShareModal(true)}
            className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-5 text-sm font-bold tracking-wide text-[#88C7FF] hover:bg-[#4DA2FF]/25 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            <Share2 className="h-4 w-4" />
            <span>SHARE RESULT</span>
          </button>

          <button
            type="button"
            onClick={() => setShowReview((prev) => !prev)}
            aria-expanded={showReview}
            className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#0B1730] px-5 text-sm font-bold tracking-wide text-slate-100 hover:bg-[#112244] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            <span>REVIEW ANSWERS</span>
            {showReview ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onGoHome}
            className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#040915] px-5 text-sm font-bold tracking-wide text-slate-300 hover:border-white/[0.22] hover:text-slate-100 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            <Home className="h-4 w-4" />
            <span>HOME</span>
          </button>
        </div>

        {/* Provenance & Automatic Sui Testnet Status */}
        <div className="relative z-10 mt-6 border-t border-white/[0.08] pt-5 space-y-3">
          {resultProvenance === 'sui_ranked_verifier' && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <PlayerAvatar
                    displayName={resolvedPlayerName || 'Sui Quickfire'}
                    discordAvatarUrl={player?.discordAvatarUrl ?? null}
                    avatarUrl={player?.avatarUrl ?? null}
                    preset={
                      player?.customAvatarPreset ??
                      onChainProfile?.avatarPreset ??
                      'sui_droplet'
                    }
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-sky-200">
                      <ShieldCheck className="h-4 w-4 text-[#4DA2FF] shrink-0" />
                      <span className="truncate">
                        {resolvedPlayerName
                          ? `${resolvedPlayerName} · Verified Ranked Round`
                          : 'Verified Ranked Round'}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-400 font-mono truncate">
                      {zkLogin.suiAddress
                        ? `${shortenSuiAddress(zkLogin.suiAddress, 4, 8)} · `
                        : ''}
                      Round {result.id}
                    </div>
                  </div>
                </div>

                {onChainTxState.status === 'confirmed' && onChainTxState.digest ? (
                  <a
                    href={getSuiTestnetTxUrl(onChainTxState.digest)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Recorded on Sui · View TX</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : onChainTxState.status === 'recording' ? (
                  <div className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-[#4DA2FF]/35 bg-[#4DA2FF]/12 px-4 text-xs font-bold text-sky-200 whitespace-nowrap">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4DA2FF]" />
                    <span>
                      {onChainTxState.initializingProfile
                        ? 'Recording result on Sui…'
                        : 'Recording result…'}
                    </span>
                  </div>
                ) : onChainTxState.status === 'idle' ? (
                  <div className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-white/[0.1] bg-[#040915] px-4 text-xs font-semibold text-slate-300 whitespace-nowrap">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4DA2FF]" />
                    <span>Preparing on-chain record…</span>
                  </div>
                ) : null}
              </div>

              {onChainTxState.status === 'delayed' && (
                <AlertBanner
                  tone="warning"
                  title="Recording delayed"
                  action={
                    <div className="flex flex-wrap items-center gap-2">
                      {onChainTxState.delayReason === 'gas' &&
                        zkLogin.suiAddress && (
                          <a
                            href={`https://faucet.sui.io/?address=${encodeURIComponent(zkLogin.suiAddress)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 text-xs font-bold text-amber-100 hover:bg-amber-500/30 whitespace-nowrap"
                          >
                            <span>Get SUI Gas</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      {onChainTxState.delayReason === 'credentials' &&
                      onReauthorizeAndRecord ? (
                        <button
                          type="button"
                          disabled={isConnectingZkLogin}
                          onClick={onReauthorizeAndRecord}
                          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-3.5 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                        >
                          {isConnectingZkLogin ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <SuiLogo size={13} color="#030712" />
                          )}
                          <span>Sign in Again &amp; Record</span>
                        </button>
                      ) : (
                        onRetryRecord && (
                          <button
                            type="button"
                            onClick={onRetryRecord}
                            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3 text-xs font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25 whitespace-nowrap"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Retry Recording</span>
                          </button>
                        )
                      )}
                    </div>
                  }
                >
                  {onChainTxState.error ||
                    (!proverConfigured
                      ? 'Your score is saved to your profile. On-chain recording is currently unavailable.'
                      : gasSponsorshipEnabled
                        ? 'Your score is saved to your profile. Complete sign-in or retry to finish recording on-chain.'
                        : 'Your score is saved to your profile. Complete sign-in or fund SUI gas to finish recording on-chain.')}
                </AlertBanner>
              )}

              {onChainTxState.status === 'failed' && (
                <AlertBanner
                  tone="error"
                  title="Recording failed (score saved)"
                  action={
                    onRetryRecord && (
                      <button
                        type="button"
                        onClick={onRetryRecord}
                        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 text-xs font-bold text-rose-100 hover:bg-rose-500/30 whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Retry Recording</span>
                      </button>
                    )
                  }
                >
                  {onChainTxState.error ||
                    'On-chain submission did not complete.'}
                </AlertBanner>
              )}

              {onChainTxState.status === 'confirmed' && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-300">
                  <span>
                    Recorded on the Sui Leaderboard!
                  </span>
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={onOpenLeaderboard}
                      className="inline-flex items-center gap-1 cursor-pointer font-semibold text-sky-300 hover:underline"
                    >
                      <Trophy className="h-3.5 w-3.5" />
                      <span>View Leaderboard</span>
                    </button>
                    <button
                      type="button"
                      onClick={onOpenProfile}
                      className="cursor-pointer font-semibold text-[#60B4FF] hover:underline"
                    >
                      View Profile
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {resultProvenance === 'discord_server' && player && (
            saveStatus === 'saving' ? (
              <div className="flex items-center gap-2.5 text-xs sm:text-sm text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF] shrink-0" />
                <span>
                  Verifying answers and saving record to{' '}
                  {player.effectiveDisplayName}&apos;s profile...
                </span>
              </div>
            ) : saveStatus === 'save_error' ? (
              <AlertBanner
                tone="error"
                action={
                  onRetrySave && (
                    <button
                      type="button"
                      disabled={isRetryingSave}
                      onClick={onRetrySave}
                      className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/15 px-3.5 text-xs font-bold text-rose-100 hover:bg-rose-500/25 disabled:opacity-60 whitespace-nowrap"
                    >
                      {isRetryingSave ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                      <span>{isRetryingSave ? 'Retrying...' : 'Retry Save'}</span>
                    </button>
                  )
                }
              >
                {saveError ||
                  'Could not save this round to your account. Check your connection.'}
              </AlertBanner>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-emerald-300">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>
                    Saved to{' '}
                    <strong className="font-semibold text-slate-100">
                      {player.effectiveDisplayName}
                    </strong>{' '}
                    · Verified Record
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    ({result.id})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={onOpenChallenges}
                    className="inline-flex items-center gap-1 cursor-pointer text-xs font-semibold text-sky-300 hover:text-sky-200 hover:underline whitespace-nowrap"
                  >
                    <Swords className="h-3.5 w-3.5" />
                    <span>Challenge a Friend</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenLeaderboard}
                    className="cursor-pointer text-xs font-semibold text-sky-300 hover:text-sky-200 hover:underline whitespace-nowrap"
                  >
                    View Leaderboard
                  </button>
                  <button
                    type="button"
                    onClick={onOpenProfile}
                    className="cursor-pointer text-xs font-semibold text-[#60B4FF] hover:text-sky-300 hover:underline whitespace-nowrap"
                  >
                    View Profile
                  </button>
                </div>
              </div>
            )
          )}

          {resultProvenance === 'guest_verifier' && (
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-100">
                  <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>
                    Guest Result · Saved locally on this device
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-slate-400">
                  Sign in with zkLogin for automatic on-chain recording and ranked 1v1 duels, or connect Discord to save your history.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!zkLogin.authenticated && (
                  <button
                    type="button"
                    disabled={isConnectingZkLogin}
                    onClick={onConnectZkLogin}
                    className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3.5 text-xs font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25 transition-all whitespace-nowrap disabled:opacity-60"
                  >
                    {isConnectingZkLogin ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <SuiLogo size={14} color="#4DA2FF" />
                    )}
                    <span>Sign in with zkLogin</span>
                  </button>
                )}
                {!player && (
                  <button
                    type="button"
                    disabled={isConnectingDiscord}
                    onClick={onConnectDiscord}
                    className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-3.5 text-xs font-bold text-white hover:brightness-110 transition-all whitespace-nowrap disabled:opacity-60"
                  >
                    {isConnectingDiscord ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <DiscordMark size={15} />
                    )}
                    <span>Connect Discord</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </SurfacePanel>

      {/* Editorial Question-by-Question Review */}
      {showReview && (
        <SurfacePanel aria-label="Answer review" className="space-y-5">
          <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.08] pb-4">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-50">
              Question-by-Question Review
            </h2>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {result.records.length} questions
            </span>
          </div>

          <div className="divide-y divide-white/[0.08]">
            {result.records.map((record, idx) => (
              <article
                key={record.questionId}
                className="py-5 first:pt-1 last:pb-1 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-slate-200 tabular-nums">
                      Q{idx + 1}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{record.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-300">{record.difficulty}</span>
                    {record.projectName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#60B4FF] font-medium">
                          {record.projectName}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2 font-mono tabular-nums">
                    {record.outcome === 'correct' && (
                      <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Correct · +100
                      </span>
                    )}
                    {record.outcome === 'incorrect' && (
                      <span className="inline-flex items-center gap-1 text-rose-400 font-bold">
                        <XCircle className="h-3.5 w-3.5" />
                        Incorrect · +0
                      </span>
                    )}
                    {record.outcome === 'timeout' && (
                      <span className="inline-flex items-center gap-1 text-amber-400 font-bold">
                        <Clock className="h-3.5 w-3.5" />
                        Unanswered · +0
                      </span>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{(record.responseTimeMs / 1000).toFixed(2)}s</span>
                  </div>
                </div>

                <h3 className="text-base sm:text-lg font-semibold text-slate-100 leading-snug">
                  {record.questionText}
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div className="rounded-xl border border-white/[0.07] bg-[#040915]/90 px-3.5 py-2.5">
                    <span className="block text-[11px] font-medium text-slate-400">
                      Your Answer
                    </span>
                    <span
                      className={`mt-0.5 block font-medium ${
                        record.outcome === 'correct'
                          ? 'text-emerald-300'
                          : record.outcome === 'incorrect'
                            ? 'text-rose-300'
                            : 'text-amber-300'
                      }`}
                    >
                      {record.selectedLabel
                        ? `${record.selectedLabel}. ${record.selectedText}`
                        : 'No answer submitted in 5.0s'}
                    </span>
                  </div>

                  <div className="rounded-xl border border-white/[0.07] bg-[#040915]/90 px-3.5 py-2.5">
                    <span className="block text-[11px] font-medium text-slate-400">
                      Correct Answer
                    </span>
                    <span className="mt-0.5 block font-medium text-emerald-300">
                      {record.correctLabel}. {record.correctText}
                    </span>
                  </div>
                </div>

                <p className="text-sm text-slate-300 leading-relaxed">
                  {record.explanation}
                </p>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <a
                    href={record.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#60B4FF] hover:text-sky-300 hover:underline"
                  >
                    <span>Source reference</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <span aria-hidden="true">·</span>
                  <span>Verified {record.verifiedDate}</span>
                </div>
              </article>
            ))}
          </div>
        </SurfacePanel>
      )}

      {showShareModal && (
        <ShareResultModal
          result={result}
          player={player}
          zkLogin={zkLogin}
          onChainProfile={onChainProfile}
          inviteUrl={inviteUrl}
          initialCard={preRenderedCard}
          onClose={() => setShowShareModal(false)}
        />
      )}
    </main>
  );
}
