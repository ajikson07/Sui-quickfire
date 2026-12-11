import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { getSuiTestnetTxUrl, shortenSuiAddress } from '../sui/constants';
import type {
  LocalGameStats,
  PersistedGameSummary,
  PlayerProfile,
  StoredGameSummary,
  ZkLoginSessionState,
} from '../types/game';
import { DiscordMark } from './DiscordMark';
import { SuiLogo } from './SuiLogo';
import {
  AlertBanner,
  EmptyState,
  PageHeader,
  StatBar,
  SurfacePanel,
} from './ui/QuickfireUI';

interface HistoryScreenProps {
  player: PlayerProfile | null;
  zkLogin: ZkLoginSessionState;
  persistedGames: PersistedGameSummary[];
  isLoadingPersisted: boolean;
  guestHistory: StoredGameSummary[];
  guestStats: LocalGameStats;
  isConnectingDiscord: boolean;
  isConnectingZkLogin: boolean;
  retryingRoundId?: string | null;
  onRetryRecordRound?: (roundId: string) => void;
  onConnectDiscord: () => void;
  onConnectZkLogin: () => void;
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
  zkLogin,
  persistedGames,
  isLoadingPersisted,
  guestHistory,
  guestStats,
  isConnectingDiscord,
  isConnectingZkLogin,
  retryingRoundId = null,
  onRetryRecordRound,
  onConnectDiscord,
  onConnectZkLogin,
  onOpenProfile,
  onClearGuestHistory,
  onStartGame,
}: HistoryScreenProps) {
  const [confirmClear, setConfirmClear] = useState(false);

  if (player) {
    const identityLabel =
      player.zkLoginLinked && player.discordLinked
        ? 'ZKLOGIN + DISCORD LINKED'
        : player.zkLoginLinked
          ? `ZKLOGIN · ${player.suiAddress ? shortenSuiAddress(player.suiAddress, 4, 8) : ''}`
          : 'DISCORD ACCOUNT SYNCED';

    return (
      <main className="qf-animate-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10">
        <SurfacePanel accent className="space-y-6">
          <PageHeader
            kickerIcon={<UserCheck className="h-3.5 w-3.5 shrink-0" />}
            kickerText={`${identityLabel} · ${player.effectiveDisplayName}`}
            kickerTone="emerald"
            title="My Results"
            description="Your saved rounds and on-chain recording status."
            actions={
              <button
                type="button"
                onClick={onOpenProfile}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-[#4DA2FF]/40 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 transition-colors whitespace-nowrap shrink-0"
              >
                <span>Full Profile &amp; Answer Reviews</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            }
          />

          <StatBar
            columnsClassName="grid-cols-1 sm:grid-cols-3"
            items={[
              {
                label: 'Highest Score',
                value: player.stats.highestScore,
                sublabel: 'out of 1,000 pts',
                valueClassName: 'text-[#4DA2FF]',
              },
              {
                label: 'Games Played',
                value: player.stats.totalGamesPlayed,
                sublabel: 'verified rounds',
              },
              {
                label: 'Average Score',
                value: player.stats.averageScore,
                sublabel: 'points per round',
              },
            ]}
          />

          {isLoadingPersisted ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
              <span>Loading saved rounds...</span>
            </div>
          ) : persistedGames.length === 0 ? (
            <EmptyState
              icon={<History className="h-6 w-6" />}
              title="No persistent rounds recorded yet"
              description={`Complete a 10-question round to save your score${zkLogin.authenticated ? ' and record it on Sui.' : '.'}`}
              action={
                <button
                  type="button"
                  onClick={onStartGame}
                  className="inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold tracking-wide text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 transition-all whitespace-nowrap"
                >
                  <span>START QUICKFIRE</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              }
            />
          ) : (
            <div className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-[#040915]/85 overflow-hidden">
              {persistedGames.map((entry) => {
                const canRetryOnChain =
                  Boolean(entry.onChainRoundId) &&
                  (entry.onChainStatus === 'pending' ||
                    entry.onChainStatus === 'delayed' ||
                    entry.onChainStatus === 'failed');
                const isRetryingThis =
                  Boolean(entry.onChainRoundId) &&
                  retryingRoundId === entry.onChainRoundId;

                return (
                  <div
                    key={entry.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-4 sm:px-5 hover:bg-white/[0.025] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-xl font-extrabold text-slate-50 tabular-nums">
                          {entry.finalScore} / 1,000
                        </span>
                        <span className="text-xs font-semibold text-[#60B4FF]">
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

                        {entry.onChainStatus === 'confirmed' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                            <span>Recorded on Sui</span>
                            {entry.onChainTxDigest && (
                              <a
                                href={getSuiTestnetTxUrl(entry.onChainTxDigest)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[#60B4FF] hover:underline ml-1"
                              >
                                <span>TX</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </span>
                        )}

                        {entry.onChainStatus === 'recording' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-300">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            <span>Recording on Sui…</span>
                          </span>
                        )}

                        {entry.onChainStatus === 'delayed' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-300">
                            <Clock className="h-3.5 w-3.5" />
                            <span>Recording delayed</span>
                          </span>
                        )}

                        {entry.onChainStatus === 'failed' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-300">
                            <AlertCircle className="h-3.5 w-3.5" />
                            <span>Recording failed</span>
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-400">
                        {formatDateTime(entry.completedAt)}
                        {entry.onChainError && entry.onChainStatus !== 'confirmed'
                          ? ` · ${entry.onChainError}`
                          : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-sm text-slate-300 font-mono tabular-nums shrink-0">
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
                      {canRetryOnChain && onRetryRecordRound && entry.onChainRoundId && (
                        <button
                          type="button"
                          disabled={isRetryingThis}
                          onClick={() => onRetryRecordRound(entry.onChainRoundId!)}
                          className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3 font-sans text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 disabled:opacity-60 whitespace-nowrap"
                        >
                          {isRetryingThis ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <RotateCcw className="h-3 w-3" />
                          )}
                          <span>Retry Sui Record</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SurfacePanel>
      </main>
    );
  }

  // Guest Mode Local Device History (Verifier-Graded Practice)
  return (
    <main className="qf-animate-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10">
      <SurfacePanel accent className="space-y-6">
        <PageHeader
          kickerIcon={<History className="h-3.5 w-3.5 shrink-0" />}
          kickerText="GUEST MODE · LOCAL DEVICE RESULTS"
          kickerTone="amber"
          title="My Results"
          description="Guest rounds are saved locally in this browser. Sign in with zkLogin or Discord to save results across sessions."
          actions={
            guestHistory.length > 0 ? (
              !confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-white/[0.1] bg-[#040915] px-3.5 text-xs font-medium text-slate-300 hover:border-rose-500/50 hover:text-rose-300 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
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
                    className="inline-flex min-h-[42px] cursor-pointer items-center rounded-xl bg-rose-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-rose-400 transition-colors whitespace-nowrap"
                  >
                    Confirm Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="inline-flex min-h-[42px] cursor-pointer items-center rounded-xl border border-white/[0.12] bg-[#0B152A] px-3 text-xs font-medium text-slate-200 hover:bg-[#101F3D] transition-colors whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              )
            ) : undefined
          }
        />

        {/* Guest Upgrade Callout */}
        <AlertBanner
          tone="info"
          action={
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isConnectingZkLogin}
                onClick={onConnectZkLogin}
                className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 transition-all whitespace-nowrap disabled:opacity-60"
              >
                {isConnectingZkLogin ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <SuiLogo size={14} color="#030712" />
                )}
                <span>Continue with zkLogin</span>
              </button>
              <button
                type="button"
                disabled={isConnectingDiscord}
                onClick={onConnectDiscord}
                className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-4 text-xs font-bold text-white hover:brightness-110 transition-all whitespace-nowrap disabled:opacity-60"
              >
                {isConnectingDiscord ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <DiscordMark size={15} />
                )}
                <span>Connect Discord</span>
              </button>
            </div>
          }
        >
          Sign in with zkLogin or connect Discord to save new rounds to your profile and join the leaderboard. Guest rounds stay saved locally as guest results.
        </AlertBanner>

        {/* Aggregate Guest Stats */}
        <StatBar
          columnsClassName="grid-cols-1 sm:grid-cols-3"
          items={[
            {
              label: 'Local Best',
              value: guestStats.personalBest,
              sublabel: 'out of 1,000 pts',
              valueClassName: 'text-[#4DA2FF]',
            },
            {
              label: 'Local Rounds',
              value: guestStats.gamesPlayed,
              sublabel: 'completed on device',
            },
            {
              label: 'Local Average',
              value: guestStats.averageScore,
              sublabel: 'points per round',
            },
          ]}
        />

        {/* Round List or Empty State */}
        {guestHistory.length === 0 ? (
          <EmptyState
            icon={<History className="h-6 w-6" />}
            title="No completed rounds yet"
            description="Finish a 10-question round to see your score and response speed saved on this device."
            action={
              <button
                type="button"
                onClick={onStartGame}
                className="inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold tracking-wide text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 transition-all whitespace-nowrap"
              >
                <span>START QUICKFIRE</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            }
          />
        ) : (
          <div className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-[#040915]/85 overflow-hidden">
            {guestHistory.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-4 sm:px-5 hover:bg-white/[0.025] transition-colors"
              >
                <div>
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span className="font-mono text-xl font-extrabold text-slate-50 tabular-nums">
                      {entry.score} / 1,000
                    </span>
                    <span className="text-xs font-semibold text-[#60B4FF]">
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
      </SurfacePanel>
    </main>
  );
}
