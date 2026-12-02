import { useState } from 'react';
import {
  ArrowRight,
  Loader2,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type {
  LocalGameStats,
  PersistedGameSummary,
  PlayerProfile,
  StoredGameSummary,
} from '../types/game';
import { DiscordMark } from './DiscordMark';

interface HistoryScreenProps {
  player: PlayerProfile | null;
  persistedGames: PersistedGameSummary[];
  isLoadingPersisted: boolean;
  guestHistory: StoredGameSummary[];
  guestStats: LocalGameStats;
  isConnectingDiscord: boolean;
  onConnectDiscord: () => void;
  onOpenProfile: () => void;
  onClearGuestHistory: () => void;
  onStartGame: () => void;
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function HistoryScreen({
  player,
  persistedGames,
  isLoadingPersisted,
  guestHistory,
  guestStats,
  isConnectingDiscord,
  onConnectDiscord,
  onOpenProfile,
  onClearGuestHistory,
  onStartGame,
}: HistoryScreenProps) {
  const [confirmClear, setConfirmClear] = useState(false);

  if (player) {
    return (
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 shadow-[0_20px_56px_rgba(0,0,0,0.45)]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-white/[0.08] pb-5">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                <UserCheck className="h-3.5 w-3.5" />
                <span>DISCORD ACCOUNT SYNCED · {player.effectiveDisplayName}</span>
              </div>
              <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50">
                My Results
              </h1>
              <p className="mt-1.5 text-sm text-slate-400">
                Persistent records retrieved from your SUI QUICKFIRE backend profile across devices.
              </p>
            </div>

            <button
              type="button"
              onClick={onOpenProfile}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#4DA2FF]/40 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Full Profile &amp; Answer Reviews</span>
            </button>
          </div>

          <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-4">
              <div className="text-xs text-slate-400">Highest Score</div>
              <div className="mt-1 font-mono text-3xl font-extrabold text-[#4DA2FF] tabular-nums">
                {player.stats.highestScore}
                <span className="ml-1 text-sm font-medium text-slate-500">
                  / 1,000
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-4">
              <div className="text-xs text-slate-400">Games Played</div>
              <div className="mt-1 font-mono text-3xl font-extrabold text-slate-100 tabular-nums">
                {player.stats.totalGamesPlayed}
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-4">
              <div className="text-xs text-slate-400">Average Score</div>
              <div className="mt-1 font-mono text-3xl font-extrabold text-slate-100 tabular-nums">
                {player.stats.averageScore}
              </div>
            </div>
          </div>

          {isLoadingPersisted ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
              <span>Loading saved rounds...</span>
            </div>
          ) : persistedGames.length === 0 ? (
            <div className="mt-8 rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-6 py-10 text-center">
              <p className="text-base font-semibold text-slate-200">
                No persistent rounds recorded yet
              </p>
              <p className="mt-1.5 text-sm text-slate-400">
                Complete a 10-question round to store your server-verified score in your Discord profile.
              </p>
              <button
                type="button"
                onClick={onStartGame}
                className="mt-5 inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold tracking-wide text-[#040812] hover:brightness-110 transition-all whitespace-nowrap"
              >
                <span>START QUICKFIRE</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="mt-7 divide-y divide-white/[0.06] rounded-2xl border border-white/[0.07] bg-[#040812]/80">
              {persistedGames.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-4 sm:px-5"
                >
                  <div>
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <span className="font-mono text-xl font-extrabold text-slate-50 tabular-nums">
                        {entry.finalScore} / 1,000
                      </span>
                      <span className="text-xs font-semibold text-[#4DA2FF]">
                        {entry.performanceLabel}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium ${
                          entry.verificationStatus === 'verified_server'
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                        }`}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {entry.verificationStatus === 'verified_server'
                          ? 'Server Verified'
                          : 'Migrated Guest'}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      {formatDateTime(entry.completedAt)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-300 font-mono tabular-nums">
                    <span className="text-emerald-400">
                      {entry.correctAnswers} correct
                    </span>
                    <span className="text-rose-400">
                      {entry.incorrectAnswers} wrong
                    </span>
                    <span className="text-amber-400">
                      {entry.unansweredQuestions} timeout
                    </span>
                    <span className="text-slate-400">
                      {(entry.averageResponseMs / 1000).toFixed(2)}s avg
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    );
  }

  // Guest Mode Local Device History
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
      <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 shadow-[0_20px_56px_rgba(0,0,0,0.45)]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div>
            <div className="text-xs font-semibold tracking-wider text-amber-400">
              GUEST MODE · THIS DEVICE ONLY
            </div>
            <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50">
              My Results
            </h1>
            <p className="mt-1.5 text-sm text-slate-400">
              Guest scores are stored locally in your browser. Permanent cross-device records and leaderboard eligibility require a connected Discord identity.
            </p>
          </div>

          {guestHistory.length > 0 && (
            <div className="shrink-0">
              {!confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-[#040812] px-3.5 text-xs font-medium text-slate-300 hover:border-rose-500/50 hover:text-rose-300 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear Local History</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClearGuestHistory();
                      setConfirmClear(false);
                    }}
                    className="inline-flex h-10 cursor-pointer items-center rounded-xl bg-rose-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-rose-400 transition-colors whitespace-nowrap"
                  >
                    Confirm Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="inline-flex h-10 cursor-pointer items-center rounded-xl border border-white/[0.1] bg-[#0B152A] px-3 text-xs font-medium text-slate-200 hover:bg-[#101F3D] transition-colors whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Guest Discord Upgrade Callout */}
        <div className="mt-6 rounded-2xl border border-[#5865F2]/35 bg-[#5865F2]/10 px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
            Connect Discord to save your progress across devices, claim your player profile, and migrate existing local rounds.
          </p>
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

        {/* Aggregate Guest Stats */}
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-4">
            <div className="text-xs text-slate-400">Local Best</div>
            <div className="mt-1 font-mono text-3xl font-extrabold text-[#4DA2FF] tabular-nums">
              {guestStats.personalBest}
              <span className="ml-1 text-sm font-medium text-slate-500">
                / 1,000
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-4">
            <div className="text-xs text-slate-400">Local Rounds</div>
            <div className="mt-1 font-mono text-3xl font-extrabold text-slate-100 tabular-nums">
              {guestStats.gamesPlayed}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-4">
            <div className="text-xs text-slate-400">Local Average</div>
            <div className="mt-1 font-mono text-3xl font-extrabold text-slate-100 tabular-nums">
              {guestStats.averageScore}
            </div>
          </div>
        </div>

        {/* Round List or Empty State */}
        {guestHistory.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-6 py-10 text-center">
            <p className="text-base font-semibold text-slate-200">
              No completed rounds yet
            </p>
            <p className="mt-1.5 text-sm text-slate-400">
              Finish a 10-question round to record your score and response speed on this device.
            </p>
            <button
              type="button"
              onClick={onStartGame}
              className="mt-5 inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold tracking-wide text-[#040812] hover:brightness-110 transition-all whitespace-nowrap"
            >
              <span>START QUICKFIRE</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="mt-7 divide-y divide-white/[0.06] rounded-2xl border border-white/[0.07] bg-[#040812]/80">
            {guestHistory.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-4 sm:px-5"
              >
                <div>
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span className="font-mono text-xl font-extrabold text-slate-50 tabular-nums">
                      {entry.score} / 1,000
                    </span>
                    <span className="text-xs font-semibold text-[#4DA2FF]">
                      {entry.performanceLabel}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    {formatDateTime(entry.completedAt)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-300 font-mono tabular-nums">
                  <span className="text-emerald-400">
                    {entry.correctCount} correct
                  </span>
                  <span className="text-rose-400">
                    {entry.incorrectCount} wrong
                  </span>
                  <span className="text-amber-400">
                    {entry.unansweredCount} timeout
                  </span>
                  <span className="text-slate-400">
                    {(entry.averageResponseMs / 1000).toFixed(2)}s avg
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
