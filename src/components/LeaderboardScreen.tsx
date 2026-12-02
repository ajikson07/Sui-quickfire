import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Loader2,
  RefreshCw,
  Swords,
  Trophy,
  UserCheck,
} from 'lucide-react';
import { fetchLeaderboard } from '../api/client';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  LeaderboardScope,
  LocalGameStats,
  PlayerProfile,
} from '../types/game';
import { DiscordMark } from './DiscordMark';
import { PlayerAvatar } from './PlayerAvatar';

type LeaderboardTab = 'all_time' | 'weekly' | 'my_position';

interface LeaderboardScreenProps {
  player: PlayerProfile | null;
  guestStats: LocalGameStats;
  isConnectingDiscord: boolean;
  onConnectDiscord: () => void;
  onStartGame: () => void;
  onOpenChallenges: () => void;
  onOpenProfile: () => void;
}

export function LeaderboardScreen({
  player,
  guestStats,
  isConnectingDiscord,
  onConnectDiscord,
  onStartGame,
  onOpenChallenges,
  onOpenProfile,
}: LeaderboardScreenProps) {
  const [activeTab, setActiveTab] = useState<LeaderboardTab>('all_time');
  const [allTimeData, setAllTimeData] = useState<LeaderboardResponse | null>(
    null,
  );
  const [weeklyData, setWeeklyData] = useState<LeaderboardResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadScope = useCallback(async (scope: LeaderboardScope) => {
    const response = await fetchLeaderboard(scope, 50);
    if (scope === 'all_time') {
      setAllTimeData(response);
    } else {
      setWeeklyData(response);
    }
    return response;
  }, []);

  const refreshActiveData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      if (activeTab === 'my_position') {
        await Promise.all([loadScope('all_time'), loadScope('weekly')]);
      } else {
        await loadScope(activeTab);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load leaderboard rankings right now.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [activeTab, loadScope]);

  useEffect(() => {
    void refreshActiveData();
  }, [refreshActiveData, player?.id, player?.stats.verifiedGamesPlayed]);

  const displayedResponse =
    activeTab === 'weekly' ? weeklyData : allTimeData;

  const renderRankBadge = (rank: number) => {
    if (rank === 1) {
      return (
        <span className="font-mono text-base font-extrabold text-amber-300 tabular-nums">
          #1
        </span>
      );
    }
    if (rank === 2) {
      return (
        <span className="font-mono text-base font-extrabold text-slate-200 tabular-nums">
          #2
        </span>
      );
    }
    if (rank === 3) {
      return (
        <span className="font-mono text-base font-extrabold text-amber-600 tabular-nums">
          #3
        </span>
      );
    }
    return (
      <span className="font-mono text-sm font-bold text-slate-400 tabular-nums">
        #{rank}
      </span>
    );
  };

  const renderRankingRows = (entries: LeaderboardEntry[]) => (
    <>
      {/* Mobile card layout: zero horizontal scroll on 360px+ viewports */}
      <div className="mt-6 space-y-2.5 md:hidden">
        {entries.map((entry) => (
          <div
            key={entry.playerId}
            className={`rounded-2xl border p-3.5 ${
              entry.isCurrentPlayer
                ? 'border-[#4DA2FF]/45 bg-[#4DA2FF]/10'
                : 'border-white/[0.08] bg-[#040812]/85'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 shrink-0">{renderRankBadge(entry.rank)}</div>
                <PlayerAvatar
                  displayName={entry.effectiveDisplayName}
                  discordAvatarUrl={entry.discordAvatarUrl}
                  preset={entry.customAvatarPreset}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-100 truncate">
                    <span className="truncate">{entry.effectiveDisplayName}</span>
                    {entry.isCurrentPlayer && (
                      <span className="text-[11px] font-bold text-[#4DA2FF]">
                        You
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400 truncate">
                    @{entry.discordUsername}
                  </div>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono text-base font-extrabold text-[#4DA2FF] tabular-nums">
                  {entry.totalPoints.toLocaleString()}
                </div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  pts
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-2.5 text-center text-xs">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Games
                </div>
                <div className="mt-0.5 font-mono font-semibold text-slate-200 tabular-nums">
                  {entry.completedGames}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Avg
                </div>
                <div className="mt-0.5 font-mono font-semibold text-slate-200 tabular-nums">
                  {entry.averageScore.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Best
                </div>
                <div className="mt-0.5 font-mono font-semibold text-emerald-300 tabular-nums">
                  {entry.bestScore.toLocaleString()}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Desktop table */}
      <div className="mt-6 hidden md:block overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#040812]/85">
        <table className="w-full min-w-[660px] text-left border-collapse">
          <thead>
            <tr className="border-b border-white/[0.07] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <th className="py-3.5 pl-4 pr-3 w-16">Rank</th>
              <th className="py-3.5 px-3">Player</th>
              <th className="py-3.5 px-3 text-right">Total Points</th>
              <th className="py-3.5 px-3 text-right">Games</th>
              <th className="py-3.5 px-3 text-right">Avg Score</th>
              <th className="py-3.5 pl-3 pr-4 text-right">Best Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06] text-sm">
            {entries.map((entry) => (
              <tr
                key={entry.playerId}
                className={
                  entry.isCurrentPlayer
                    ? 'bg-[#4DA2FF]/10'
                    : 'hover:bg-white/[0.02] transition-colors'
                }
              >
                <td className="py-3.5 pl-4 pr-3">{renderRankBadge(entry.rank)}</td>
                <td className="py-3.5 px-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <PlayerAvatar
                      displayName={entry.effectiveDisplayName}
                      discordAvatarUrl={entry.discordAvatarUrl}
                      preset={entry.customAvatarPreset}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-semibold text-slate-100 truncate">
                        <span className="truncate">{entry.effectiveDisplayName}</span>
                        {entry.isCurrentPlayer && (
                          <span className="text-[11px] font-bold text-[#4DA2FF]">
                            You
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400 truncate">
                        @{entry.discordUsername}
                        {entry.effectiveDisplayName !== entry.discordDisplayName
                          ? ` · ${entry.discordDisplayName}`
                          : ''}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="py-3.5 px-3 text-right font-mono font-bold text-[#4DA2FF] tabular-nums">
                  {entry.totalPoints.toLocaleString()}
                </td>
                <td className="py-3.5 px-3 text-right font-mono text-slate-200 tabular-nums">
                  {entry.completedGames}
                </td>
                <td className="py-3.5 px-3 text-right font-mono text-slate-200 tabular-nums">
                  {entry.averageScore.toLocaleString()}
                </td>
                <td className="py-3.5 pl-3 pr-4 text-right font-mono font-semibold text-emerald-300 tabular-nums">
                  {entry.bestScore.toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-12 space-y-6">
      <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 shadow-[0_20px_56px_rgba(0,0,0,0.45)]">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div>
            <div className="flex items-center gap-2 text-[#4DA2FF] text-xs font-semibold tracking-wider">
              <Trophy className="h-3.5 w-3.5 shrink-0" />
              <span>COMPETITIVE RANKINGS · SERVER-VERIFIED ONLY</span>
            </div>
            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50">
              Global Leaderboard
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-300 leading-relaxed">
              Live rankings calculated from authenticated, server-verified SUI QUICKFIRE rounds. Guest sessions and historical migrated records never enter competitive standings.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenChallenges}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 transition-colors whitespace-nowrap"
            >
              <Swords className="h-3.5 w-3.5" />
              <span>Challenge a Friend</span>
            </button>

            <button
              type="button"
              onClick={onStartGame}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#040812] hover:brightness-110 transition-all whitespace-nowrap"
            >
              <span>PLAY ROUND</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Category Segmented Tabs + Refresh */}
        <div className="mt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Leaderboard views"
            className="inline-flex rounded-xl border border-white/[0.09] bg-[#040812] p-1 gap-1 self-start"
          >
            {(
              [
                { id: 'all_time', label: 'All-time' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'my_position', label: 'My position' },
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`cursor-pointer rounded-lg px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
                    selected
                      ? 'bg-[#4DA2FF] text-[#040812]'
                      : 'text-slate-300 hover:text-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-400">
            {displayedResponse && (
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[#4DA2FF]" />
                <span>
                  {activeTab === 'weekly'
                    ? `Week: ${displayedResponse.weekWindow.label}`
                    : `${displayedResponse.totalRankedPlayers} ranked ${displayedResponse.totalRankedPlayers === 1 ? 'player' : 'players'}`}
                </span>
              </span>
            )}
            <button
              type="button"
              onClick={() => void refreshActiveData()}
              disabled={isLoading}
              aria-label="Refresh leaderboard"
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#040812] px-2.5 text-xs font-medium text-slate-300 hover:border-[#4DA2FF]/45 hover:text-slate-100 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Error Alert */}
        {error && (
          <div
            role="alert"
            className="mt-5 flex items-center gap-2.5 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {/* Loading State */}
        {isLoading ? (
          <div className="py-16 flex items-center justify-center gap-2.5 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
            <span>Calculating live standings...</span>
          </div>
        ) : activeTab === 'my_position' ? (
          /* My Position View */
          <div className="mt-6 space-y-5">
            {!player ? (
              <div className="rounded-2xl border border-white/[0.08] bg-[#040812]/85 p-6 sm:p-8 text-center">
                <p className="font-display text-xl font-bold text-slate-100">
                  Connect Discord to claim your competitive rank
                </p>
                <p className="mt-2 mx-auto max-w-lg text-sm text-slate-400 leading-relaxed">
                  You are currently playing in Guest Mode
                  {guestStats.gamesPlayed > 0
                    ? ` (${guestStats.gamesPlayed} local ${guestStats.gamesPlayed === 1 ? 'round' : 'rounds'}, best ${guestStats.personalBest} / 1,000).`
                    : '.'}{' '}
                  Guest scores stay local on this device and do not enter competitive rankings.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={isConnectingDiscord}
                    onClick={onConnectDiscord}
                    className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-[#5865F2] px-5 text-xs font-bold text-white hover:brightness-110 disabled:opacity-60"
                  >
                    {isConnectingDiscord ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <DiscordMark size={16} />
                    )}
                    <span>Connect Discord</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="rounded-2xl border border-white/[0.08] bg-[#040812]/85 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <PlayerAvatar
                      displayName={player.effectiveDisplayName}
                      discordAvatarUrl={player.discordAvatarUrl}
                      preset={player.customAvatarPreset}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#4DA2FF]">
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>YOUR COMPETITIVE STANDING</span>
                      </div>
                      <h2 className="mt-0.5 font-display text-xl font-bold text-slate-50 truncate">
                        {player.effectiveDisplayName}
                      </h2>
                      <div className="text-xs text-slate-400">
                        @{player.discordUsername} ·{' '}
                        {player.stats.verifiedGamesPlayed} server-verified{' '}
                        {player.stats.verifiedGamesPlayed === 1
                          ? 'round'
                          : 'rounds'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenProfile}
                    className="cursor-pointer text-xs font-semibold text-[#4DA2FF] hover:text-sky-300 hover:underline self-start sm:self-center"
                  >
                    Open Full Profile
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* All-Time Position Card */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#040812]/85 p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        All-Time Standing
                      </span>
                      <span className="font-mono text-xs text-slate-400">
                        {allTimeData?.totalRankedPlayers ?? 0} ranked
                      </span>
                    </div>
                    {allTimeData?.myEntry ? (
                      <>
                        <div className="font-mono text-3xl font-extrabold text-[#4DA2FF] tabular-nums">
                          #{allTimeData.myEntry.rank}
                          <span className="ml-2 text-sm font-normal text-slate-400">
                            of {allTimeData.totalRankedPlayers}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-xs">
                          <div className="rounded-xl border border-white/[0.06] bg-[#070E1D] p-3">
                            <div className="text-slate-400">Total Points</div>
                            <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                              {allTimeData.myEntry.totalPoints.toLocaleString()}
                            </div>
                          </div>
                          <div className="rounded-xl border border-white/[0.06] bg-[#070E1D] p-3">
                            <div className="text-slate-400">Completed Games</div>
                            <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                              {allTimeData.myEntry.completedGames}
                            </div>
                          </div>
                          <div className="rounded-xl border border-white/[0.06] bg-[#070E1D] p-3">
                            <div className="text-slate-400">Average Score</div>
                            <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                              {allTimeData.myEntry.averageScore}
                            </div>
                          </div>
                          <div className="rounded-xl border border-white/[0.06] bg-[#070E1D] p-3">
                            <div className="text-slate-400">Best Score</div>
                            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
                              {allTimeData.myEntry.bestScore}
                            </div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <p className="text-sm text-slate-400 leading-relaxed">
                        You have not completed an eligible server-verified round yet. Play one verified round to enter the all-time rankings.
                      </p>
                    )}
                  </div>

                  {/* Weekly Position Card */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#040812]/85 p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Weekly Standing
                      </span>
                      <span className="font-mono text-xs text-slate-400">
                        {weeklyData?.weekWindow.label ?? ''}
                      </span>
                    </div>
                    {weeklyData?.myEntry ? (
                      <>
                        <div className="font-mono text-3xl font-extrabold text-sky-300 tabular-nums">
                          #{weeklyData.myEntry.rank}
                          <span className="ml-2 text-sm font-normal text-slate-400">
                            of {weeklyData.totalRankedPlayers}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-xs">
                          <div className="rounded-xl border border-white/[0.06] bg-[#070E1D] p-3">
                            <div className="text-slate-400">Weekly Points</div>
                            <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                              {weeklyData.myEntry.totalPoints.toLocaleString()}
                            </div>
                          </div>
                          <div className="rounded-xl border border-white/[0.06] bg-[#070E1D] p-3">
                            <div className="text-slate-400">Weekly Games</div>
                            <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                              {weeklyData.myEntry.completedGames}
                            </div>
                          </div>
                          <div className="rounded-xl border border-white/[0.06] bg-[#070E1D] p-3">
                            <div className="text-slate-400">Weekly Average</div>
                            <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                              {weeklyData.myEntry.averageScore}
                            </div>
                          </div>
                          <div className="rounded-xl border border-white/[0.06] bg-[#070E1D] p-3">
                            <div className="text-slate-400">Weekly Best</div>
                            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
                              {weeklyData.myEntry.bestScore}
                            </div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <p className="text-sm text-slate-400 leading-relaxed">
                        No eligible server-verified rounds recorded during the current UTC week ({weeklyData?.weekWindow.label ?? 'this week'}). Play a round now to place on this week&apos;s board.
                      </p>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        ) : displayedResponse && displayedResponse.entries.length > 0 ? (
          renderRankingRows(displayedResponse.entries)
        ) : (
          <div className="mt-6 rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-6 py-12 text-center">
            <p className="text-base font-semibold text-slate-200">
              {activeTab === 'weekly'
                ? 'No verified scores recorded this week yet'
                : 'No ranked players yet'}
            </p>
            <p className="mt-1.5 text-sm text-slate-400">
              Be the first to complete a server-verified round while connected with Discord.
            </p>
          </div>
        )}

        {/* Documented Ranking & Tie-Break Rules */}
        <div className="mt-6 border-t border-white/[0.07] pt-4 text-xs text-slate-400 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span>
            Tie-break rule:{' '}
            {displayedResponse?.tieBreakRule ??
              'Ranked by Total Eligible Points (highest first), then Average Score, then Best Score, then earliest first verified completion.'}
          </span>
          <span className="text-slate-500 shrink-0">
            Weekly reset: Monday 00:00 UTC
          </span>
        </div>
      </section>
    </main>
  );
}
