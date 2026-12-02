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
  XCircle,
} from 'lucide-react';
import type { PlayerProfile, RoundResult } from '../types/game';
import {
  type RenderedResultCard,
  cardOptionsFromPlayer,
  getShareAppUrl,
  renderResultCardPng,
} from '../utils/share';
import { DiscordMark } from './DiscordMark';
import { ShareResultModal } from './ShareResultModal';
import { SuiLogo } from './SuiLogo';

export type RoundSaveStatus =
  | 'guest_local'
  | 'saving'
  | 'saved_verified'
  | 'save_error';

interface ResultsScreenProps {
  result: RoundResult;
  player: PlayerProfile | null;
  inviteUrl?: string | null;
  saveStatus: RoundSaveStatus;
  saveError: string | null;
  isRetryingSave?: boolean;
  isConnectingDiscord: boolean;
  onRetrySave?: () => void;
  onConnectDiscord: () => void;
  onOpenProfile: () => void;
  onOpenLeaderboard: () => void;
  onOpenChallenges: () => void;
  onPlayAgain: () => void;
  onGoHome: () => void;
}

const SCORE_GAUGE_RADIUS = 72;
const SCORE_GAUGE_CIRCUMFERENCE = 2 * Math.PI * SCORE_GAUGE_RADIUS;

export function ResultsScreen({
  result,
  player,
  inviteUrl = null,
  saveStatus,
  saveError,
  isRetryingSave = false,
  isConnectingDiscord,
  onRetrySave,
  onConnectDiscord,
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

  const isPerfectScore = result.score === result.maxScore;
  const scoreRatio = Math.max(0, Math.min(1, result.score / result.maxScore));
  const gaugeDashoffset = SCORE_GAUGE_CIRCUMFERENCE * (1 - scoreRatio);
  const shareUrl = inviteUrl?.trim() || getShareAppUrl();

  // Pre-render 1080x1350 PNG File on mount so Share modal & Web Share API have it immediately
  useEffect(() => {
    let active = true;
    const options = cardOptionsFromPlayer(player, { shareUrl });
    renderResultCardPng(result, options)
      .then((card) => {
        if (active) setPreRenderedCard(card);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [player, result, shareUrl]);

  return (
    <main className="relative mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
      {/* Primary Results Showcase */}
      <section
        className={`relative overflow-hidden rounded-3xl border bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-9 shadow-[0_24px_64px_rgba(0,0,0,0.5)] ${
          isPerfectScore
            ? 'border-emerald-400/40 shadow-[0_0_60px_rgba(52,211,153,0.14)]'
            : 'border-white/[0.09]'
        }`}
      >
        {/* Subtle radial accent */}
        <div
          className={`pointer-events-none absolute -top-24 right-0 h-72 w-72 rounded-full blur-3xl ${
            isPerfectScore ? 'bg-emerald-500/15' : 'bg-[#4DA2FF]/15'
          }`}
        />

        <div className="relative z-10 flex flex-col md:flex-row items-center gap-7 md:gap-10 border-b border-white/[0.08] pb-7">
          {/* Circular Score Centerpiece */}
          <div className="relative flex h-44 w-44 sm:h-48 sm:w-48 shrink-0 items-center justify-center">
            <svg
              className="h-full w-full -rotate-90"
              viewBox="0 0 172 172"
              aria-hidden="true"
            >
              <circle
                cx="86"
                cy="86"
                r={SCORE_GAUGE_RADIUS}
                fill="rgba(4, 8, 18, 0.7)"
                stroke="rgba(255, 255, 255, 0.08)"
                strokeWidth="10"
              />
              <circle
                cx="86"
                cy="86"
                r={SCORE_GAUGE_RADIUS}
                fill="none"
                stroke={isPerfectScore ? '#34D399' : '#4DA2FF'}
                strokeWidth="10"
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
          <div className="flex-1 text-center md:text-left">
            <div className="inline-flex items-center gap-2 text-sm font-bold tracking-wide text-[#4DA2FF]">
              <SuiLogo
                size={15}
                color={isPerfectScore ? '#34D399' : '#4DA2FF'}
              />
              <span className={isPerfectScore ? 'text-emerald-400' : 'text-[#4DA2FF]'}>
                {isPerfectScore
                  ? 'PERFECT ROUND · SUI MASTER'
                  : result.performance.label.toUpperCase()}
              </span>
            </div>

            <h1 className="mt-1.5 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50">
              {isPerfectScore ? 'Flawless Execution' : 'Round Complete'}
            </h1>

            <p className="mt-2.5 max-w-xl text-sm sm:text-base text-slate-300 leading-relaxed">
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

        {/* Breakdown Metrics */}
        <div className="relative z-10 mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-3.5 py-3">
            <div className="text-xs text-slate-400">Correct</div>
            <div className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
              {result.correctCount}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-3.5 py-3">
            <div className="text-xs text-slate-400">Incorrect</div>
            <div className="mt-1 font-mono text-2xl font-bold text-rose-400 tabular-nums">
              {result.incorrectCount}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-3.5 py-3">
            <div className="text-xs text-slate-400">Unanswered</div>
            <div className="mt-1 font-mono text-2xl font-bold text-amber-400 tabular-nums">
              {result.unansweredCount}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-3.5 py-3">
            <div className="text-xs text-slate-400">Accuracy</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-100 tabular-nums">
              {result.accuracyPercent}%
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-3.5 py-3">
            <div className="text-xs text-slate-400">Avg Response</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-100 tabular-nums">
              {(result.averageResponseMs / 1000).toFixed(2)}s
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-3.5 py-3">
            <div className="text-xs text-slate-400">Total Time</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-100 tabular-nums">
              {(result.totalTimeMs / 1000).toFixed(1)}s
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="relative z-10 mt-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={onPlayAgain}
            className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-sm font-extrabold tracking-wide text-[#040812] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
          >
            <RotateCcw className="h-4 w-4" />
            <span>PLAY AGAIN</span>
          </button>

          <button
            type="button"
            onClick={() => setShowShareModal(true)}
            className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-5 text-sm font-bold tracking-wide text-[#7CC0FF] hover:bg-[#4DA2FF]/25 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            <Share2 className="h-4 w-4" />
            <span>SHARE RESULT</span>
          </button>

          <button
            type="button"
            onClick={() => setShowReview((prev) => !prev)}
            aria-expanded={showReview}
            className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#0B152A] px-5 text-sm font-bold tracking-wide text-slate-100 hover:bg-[#101F3D] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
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
            className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-[#040812]/80 px-5 text-sm font-bold tracking-wide text-slate-300 hover:border-white/[0.2] hover:text-slate-100 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            <Home className="h-4 w-4" />
            <span>HOME</span>
          </button>
        </div>

        <p className="relative z-10 mt-4 text-xs text-slate-500">
          Performance ranks reflect SUI QUICKFIRE round scores and are not official Sui certifications.
        </p>

        {/* Persistent Record Status / Guest Discord Invitation */}
        <div className="relative z-10 mt-5 rounded-2xl border border-white/[0.08] bg-[#040812]/85 px-4 py-3.5 sm:px-5">
          {player ? (
            saveStatus === 'saving' ? (
              <div className="flex items-center gap-2.5 text-xs sm:text-sm text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF] shrink-0" />
                <span>
                  Verifying answers and saving record to {player.effectiveDisplayName}&apos;s Discord profile...
                </span>
              </div>
            ) : saveStatus === 'save_error' ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-rose-200">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>
                    {saveError ||
                      'Could not save this round to your account. Check your connection.'}
                  </span>
                </div>
                {onRetrySave && (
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
                )}
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-emerald-300">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>
                    Saved to{' '}
                    <strong className="font-semibold text-slate-100">
                      {player.effectiveDisplayName}
                    </strong>{' '}
                    · Server-Verified Record
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    ({result.id})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={onOpenChallenges}
                    className="cursor-pointer text-xs font-semibold text-sky-300 hover:text-sky-200 hover:underline text-left whitespace-nowrap"
                  >
                    Challenge a Friend
                  </button>
                  <button
                    type="button"
                    onClick={onOpenLeaderboard}
                    className="cursor-pointer text-xs font-semibold text-sky-300 hover:text-sky-200 hover:underline text-left whitespace-nowrap"
                  >
                    View Leaderboard
                  </button>
                  <button
                    type="button"
                    onClick={onOpenProfile}
                    className="cursor-pointer text-xs font-semibold text-[#4DA2FF] hover:text-sky-300 hover:underline text-left sm:text-right whitespace-nowrap"
                  >
                    View Profile &amp; Stats
                  </button>
                </div>
              </div>
            )
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs sm:text-sm font-semibold text-slate-100">
                  Connect Discord to save your progress and join the leaderboard.
                </div>
                <div className="mt-0.5 text-xs text-slate-400">
                  Guest scores stay on this device only. Connect anytime to create a persistent player profile.
                </div>
              </div>
              <button
                type="button"
                disabled={isConnectingDiscord}
                onClick={onConnectDiscord}
                className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-4 text-xs font-bold text-white hover:brightness-110 transition-all whitespace-nowrap disabled:opacity-60"
              >
                {isConnectingDiscord ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <DiscordMark size={15} />
                )}
                <span>Connect Discord</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Expandable Answer Review */}
      {showReview && (
        <section aria-label="Answer review" className="mt-8 space-y-4">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-display text-xl font-bold text-slate-50">
              Question-by-Question Review
            </h2>
            <span className="text-xs text-slate-400 tabular-nums">
              {result.records.length} questions
            </span>
          </div>

          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#070E1D]">
            {result.records.map((record, idx) => (
              <article key={record.questionId} className="p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-slate-300 tabular-nums">
                      Q{idx + 1}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{record.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-300">{record.difficulty}</span>
                    {record.projectName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#4DA2FF]">{record.projectName}</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2 font-mono tabular-nums">
                    {record.outcome === 'correct' && (
                      <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Correct · +100
                      </span>
                    )}
                    {record.outcome === 'incorrect' && (
                      <span className="inline-flex items-center gap-1 text-rose-400 font-semibold">
                        <XCircle className="h-3.5 w-3.5" />
                        Incorrect · +0
                      </span>
                    )}
                    {record.outcome === 'timeout' && (
                      <span className="inline-flex items-center gap-1 text-amber-400 font-semibold">
                        <Clock className="h-3.5 w-3.5" />
                        Unanswered · +0
                      </span>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{(record.responseTimeMs / 1000).toFixed(2)}s</span>
                  </div>
                </div>

                <h3 className="mt-2.5 text-base sm:text-lg font-semibold text-slate-100 leading-snug">
                  {record.questionText}
                </h3>

                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                  <div className="rounded-xl border border-white/[0.07] bg-[#040812] px-3.5 py-2.5">
                    <span className="block text-xs text-slate-400">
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

                  <div className="rounded-xl border border-white/[0.07] bg-[#040812] px-3.5 py-2.5">
                    <span className="block text-xs text-slate-400">
                      Correct Answer
                    </span>
                    <span className="mt-0.5 block font-medium text-emerald-300">
                      {record.correctLabel}. {record.correctText}
                    </span>
                  </div>
                </div>

                <p className="mt-3 text-sm text-slate-300 leading-relaxed">
                  {record.explanation}
                </p>

                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <a
                    href={record.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#4DA2FF] hover:text-sky-300 hover:underline"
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
        </section>
      )}

      {showShareModal && (
        <ShareResultModal
          result={result}
          player={player}
          inviteUrl={inviteUrl}
          initialCard={preRenderedCard}
          onClose={() => setShowShareModal(false)}
        />
      )}
    </main>
  );
}
