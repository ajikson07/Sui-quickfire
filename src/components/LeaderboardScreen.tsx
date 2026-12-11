import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Crown,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Swords,
  Trophy,
  UserCheck,
} from 'lucide-react';
import { fetchLeaderboard, fetchOnChainLeaderboard } from '../api/client';
import { getSuiTestnetObjectUrl, shortenSuiAddress } from '../sui/constants';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  LeaderboardScope,
  LocalGameStats,
  OnChainLeaderboardEntry,
  OnChainLeaderboardResponse,
  OnChainPlayerProfile,
  PlayerProfile,
  ZkLoginSessionState,
} from '../types/game';
import { DiscordMark } from './DiscordMark';
import { PlayerAvatar } from './PlayerAvatar';
import { SuiLogo } from './SuiLogo';
import {
  AlertBanner,
  EmptyState,
  PageHeader,
  SegmentedTabs,
  StatBar,
  SurfacePanel,
} from './ui/QuickfireUI';

type LeaderboardSource = 'sui_testnet' | 'discord_club';
type LeaderboardTab = 'all_time' | 'weekly' | 'my_position';

interface LeaderboardScreenProps {
  player: PlayerProfile | null;
  zkLogin: ZkLoginSessionState;
  onChainProfile?: OnChainPlayerProfile | null;
  guestStats: LocalGameStats;
  onChainRefreshNonce?: number;
  isConnectingDiscord: boolean;
  isConnectingZkLogin: boolean;
  onConnectDiscord: () => void;
  onConnectZkLogin: () => void;
  onStartGame: () => void;
  onOpenChallenges: () => void;
  onOpenProfile: () => void;
}

export function LeaderboardScreen({
  player,
  zkLogin,
  onChainProfile = null,
  guestStats,
  onChainRefreshNonce = 0,
  isConnectingDiscord,
  isConnectingZkLogin,
  onConnectDiscord,
  onConnectZkLogin,
  onStartGame,
  onOpenChallenges,
  onOpenProfile,
}: LeaderboardScreenProps) {
  const [source, setSource] = useState<LeaderboardSource>('sui_testnet');
  const [activeTab, setActiveTab] = useState<LeaderboardTab>('all_time');

  const [onChainAllTime, setOnChainAllTime] =
    useState<OnChainLeaderboardResponse | null>(null);
  const [onChainWeekly, setOnChainWeekly] =
    useState<OnChainLeaderboardResponse | null>(null);

  const [allTimeData, setAllTimeData] = useState<LeaderboardResponse | null>(
    null,
  );
  const [weeklyData, setWeeklyData] = useState<LeaderboardResponse | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOffChainScope = useCallback(async (scope: LeaderboardScope) => {
    const response = await fetchLeaderboard(scope, 50);
    if (scope === 'all_time') {
      setAllTimeData(response);
    } else {
      setWeeklyData(response);
    }
    return response;
  }, []);

  const loadOnChainScope = useCallback(
    async (scope: LeaderboardScope) => {
      const response = await fetchOnChainLeaderboard(
        scope,
        zkLogin.suiAddress,
      );
      if (scope === 'all_time') {
        setOnChainAllTime(response);
      } else {
        setOnChainWeekly(response);
      }
      return response;
    },
    [zkLogin.suiAddress],
  );

  const refreshActiveData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      if (source === 'sui_testnet') {
        if (activeTab === 'my_position') {
          await Promise.all([
            loadOnChainScope('all_time'),
            loadOnChainScope('weekly'),
          ]);
        } else {
          await loadOnChainScope(activeTab);
        }
      } else {
        if (activeTab === 'my_position') {
          await Promise.all([
            loadOffChainScope('all_time'),
            loadOffChainScope('weekly'),
          ]);
        } else {
          await loadOffChainScope(activeTab);
        }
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
  }, [activeTab, loadOffChainScope, loadOnChainScope, source]);

  useEffect(() => {
    void refreshActiveData();
  }, [
    refreshActiveData,
    player?.id,
    player?.stats.verifiedGamesPlayed,
    zkLogin.suiAddress,
    onChainRefreshNonce,
  ]);

  const displayedOffChain =
    activeTab === 'weekly' ? weeklyData : allTimeData;
  const displayedOnChain =
    activeTab === 'weekly' ? onChainWeekly : onChainAllTime;

  const renderRankBadge = (rank: number) => {
    if (rank === 1) {
      return (
        <span className="inline-flex items-center gap-1 font-mono text-sm font-extrabold text-amber-300 tabular-nums">
          <Crown className="h-3.5 w-3.5 shrink-0" />
          <span>1</span>
        </span>
      );
    }
    if (rank === 2) {
      return (
        <span className="font-mono text-sm font-extrabold text-slate-200 tabular-nums">
          #2
        </span>
      );
    }
    if (rank === 3) {
      return (
        <span className="font-mono text-sm font-extrabold text-amber-500 tabular-nums">
          #3
        </span>
      );
    }
    return (
      <span className="font-mono text-xs font-semibold text-slate-400 tabular-nums">
        #{rank}
      </span>
    );
  };

  const renderOnChainRows = (entries: OnChainLeaderboardEntry[]) => (
    <div className="mt-4 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#040915]/90">
      {/* Compact mobile list */}
      <div className="md:hidden">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-3 py-2 text-[11px] font-semibold text-slate-400">
          <div className="flex items-center gap-2.5">
            <span className="w-8">Rank</span>
            <span>Player</span>
          </div>
          <span>Points</span>
        </div>
        <ul className="divide-y divide-white/[0.06]">
          {entries.map((entry) => (
            <li
              key={entry.player}
              className={`flex items-center justify-between gap-2.5 px-3 py-2 ${
                entry.isCurrentPlayer
                  ? 'bg-[#4DA2FF]/12'
                  : entry.rank === 1
                    ? 'bg-amber-500/[0.04]'
                    : ''
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-8 shrink-0">{renderRankBadge(entry.rank)}</div>
                <PlayerAvatar
                  displayName={entry.displayName}
                  avatarUrl={entry.avatarUrl}
                  discordAvatarUrl={entry.discordAvatarUrl ?? null}
                  preset={entry.avatarPreset}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1 text-[13px] font-semibold leading-tight text-slate-100">
                    <span className="truncate">{entry.displayName}</span>
                    {entry.isCurrentPlayer && (
                      <span className="shrink-0 text-[11px] font-bold text-[#4DA2FF]">
                        · You
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] leading-tight text-slate-400 font-mono tabular-nums truncate">
                    <span className="truncate">
                      {entry.discordHandle
                        ? `@${entry.discordHandle}`
                        : shortenSuiAddress(entry.player, 4, 4)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0">{entry.gamesPlayed}g</span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0 text-emerald-300">
                      {entry.bestScore.toLocaleString()} best
                    </span>
                  </div>
                </div>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <div className="font-mono text-sm font-extrabold leading-tight text-[#60B4FF]">
                  {entry.totalPoints.toLocaleString()}
                </div>
                <div className="mt-0.5 font-mono text-[10px] leading-tight text-slate-400">
                  {entry.averageScore.toLocaleString()} avg
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* Compact desktop table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-white/[0.08] text-xs font-semibold text-slate-400">
              <th className="py-2.5 pl-4 pr-2 w-16">Rank</th>
              <th className="py-2.5 px-3">Player</th>
              <th className="py-2.5 px-2.5 text-right w-20">Games</th>
              <th className="py-2.5 px-2.5 text-right w-24">Avg Score</th>
              <th className="py-2.5 px-2.5 text-right w-24">Best</th>
              <th className="py-2.5 pl-2.5 pr-4 text-right w-28">Total Pts</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06] text-sm">
            {entries.map((entry) => (
              <tr
                key={entry.player}
                className={
                  entry.isCurrentPlayer
                    ? 'bg-[#4DA2FF]/12'
                    : entry.rank === 1
                      ? 'bg-amber-500/[0.04] hover:bg-amber-500/[0.07] transition-colors'
                      : 'hover:bg-white/[0.02] transition-colors'
                }
              >
                <td className="py-2.5 pl-4 pr-2">{renderRankBadge(entry.rank)}</td>
                <td className="py-2.5 px-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PlayerAvatar
                      displayName={entry.displayName}
                      avatarUrl={entry.avatarUrl}
                      discordAvatarUrl={entry.discordAvatarUrl ?? null}
                      preset={entry.avatarPreset}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-semibold leading-tight text-slate-100 truncate">
                        <span className="truncate">{entry.displayName}</span>
                        {entry.isCurrentPlayer && (
                          <span className="shrink-0 text-[11px] font-bold text-[#4DA2FF]">
                            · You
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] leading-tight text-slate-400 truncate">
                        {shortenSuiAddress(entry.player, 4, 6)}
                        {entry.discordHandle ? ` · @${entry.discordHandle}` : ''}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono text-xs text-slate-200 tabular-nums">
                  {entry.gamesPlayed}
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono text-xs text-slate-200 tabular-nums">
                  {entry.averageScore.toLocaleString()}
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                  {entry.bestScore.toLocaleString()}
                </td>
                <td className="py-2.5 pl-2.5 pr-4 text-right font-mono text-sm font-bold text-[#60B4FF] tabular-nums">
                  {entry.totalPoints.toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderOffChainRows = (entries: LeaderboardEntry[]) => (
    <div className="mt-4 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#040915]/90">
      {/* Compact mobile list */}
      <div className="md:hidden">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-3 py-2 text-[11px] font-semibold text-slate-400">
          <div className="flex items-center gap-2.5">
            <span className="w-8">Rank</span>
            <span>Player</span>
          </div>
          <span>Points</span>
        </div>
        <ul className="divide-y divide-white/[0.06]">
          {entries.map((entry) => (
            <li
              key={entry.playerId}
              className={`flex items-center justify-between gap-2.5 px-3 py-2 ${
                entry.isCurrentPlayer
                  ? 'bg-[#4DA2FF]/12'
                  : entry.rank === 1
                    ? 'bg-amber-500/[0.04]'
                    : ''
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-8 shrink-0">{renderRankBadge(entry.rank)}</div>
                <PlayerAvatar
                  displayName={entry.effectiveDisplayName}
                  avatarUrl={entry.avatarUrl}
                  discordAvatarUrl={entry.discordAvatarUrl}
                  preset={entry.customAvatarPreset}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1 text-[13px] font-semibold leading-tight text-slate-100">
                    <span className="truncate">{entry.effectiveDisplayName}</span>
                    {entry.isCurrentPlayer && (
                      <span className="shrink-0 text-[11px] font-bold text-[#4DA2FF]">
                        · You
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] leading-tight text-slate-400 font-mono tabular-nums truncate">
                    <span className="truncate">
                      {entry.discordUsername
                        ? `@${entry.discordUsername}`
                        : entry.suiAddress
                          ? shortenSuiAddress(entry.suiAddress, 4, 4)
                          : 'Unified'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0">{entry.completedGames}g</span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0 text-emerald-300">
                      {entry.bestScore.toLocaleString()} best
                    </span>
                  </div>
                </div>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <div className="font-mono text-sm font-extrabold leading-tight text-[#60B4FF]">
                  {entry.totalPoints.toLocaleString()}
                </div>
                <div className="mt-0.5 font-mono text-[10px] leading-tight text-slate-400">
                  {entry.averageScore.toLocaleString()} avg
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* Compact desktop table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-white/[0.08] text-xs font-semibold text-slate-400">
              <th className="py-2.5 pl-4 pr-2 w-16">Rank</th>
              <th className="py-2.5 px-3">Player</th>
              <th className="py-2.5 px-2.5 text-right w-20">Games</th>
              <th className="py-2.5 px-2.5 text-right w-24">Avg Score</th>
              <th className="py-2.5 px-2.5 text-right w-24">Best</th>
              <th className="py-2.5 pl-2.5 pr-4 text-right w-28">Total Pts</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06] text-sm">
            {entries.map((entry) => (
              <tr
                key={entry.playerId}
                className={
                  entry.isCurrentPlayer
                    ? 'bg-[#4DA2FF]/12'
                    : entry.rank === 1
                      ? 'bg-amber-500/[0.04] hover:bg-amber-500/[0.07] transition-colors'
                      : 'hover:bg-white/[0.02] transition-colors'
                }
              >
                <td className="py-2.5 pl-4 pr-2">{renderRankBadge(entry.rank)}</td>
                <td className="py-2.5 px-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PlayerAvatar
                      displayName={entry.effectiveDisplayName}
                      avatarUrl={entry.avatarUrl}
                      discordAvatarUrl={entry.discordAvatarUrl}
                      preset={entry.customAvatarPreset}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-semibold leading-tight text-slate-100 truncate">
                        <span className="truncate">{entry.effectiveDisplayName}</span>
                        {entry.isCurrentPlayer && (
                          <span className="shrink-0 text-[11px] font-bold text-[#4DA2FF]">
                            · You
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-tight text-slate-400 truncate">
                        {entry.discordUsername
                          ? `@${entry.discordUsername}`
                          : entry.suiAddress
                            ? shortenSuiAddress(entry.suiAddress, 4, 6)
                            : 'Unified Player'}
                        {' · '}
                        <span className="text-emerald-300">
                          {entry.onChainGames} on-chain
                        </span>
                        {' · '}
                        <span>{entry.offChainGames} off-chain</span>
                      </div>
                    </div>
                  </div>
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono text-xs text-slate-200 tabular-nums">
                  {entry.completedGames}
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono text-xs text-slate-200 tabular-nums">
                  {entry.averageScore.toLocaleString()}
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                  {entry.bestScore.toLocaleString()}
                </td>
                <td className="py-2.5 pl-2.5 pr-4 text-right font-mono text-sm font-bold text-[#60B4FF] tabular-nums">
                  {entry.totalPoints.toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <main className="qf-animate-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10 space-y-6">
      <SurfacePanel accent>
        <PageHeader
          kickerIcon={<Trophy className="h-4 w-4 shrink-0" />}
          kickerText={
            source === 'sui_testnet'
              ? 'Sui On-Chain · Verified Standings'
              : 'Unified Leaderboard · All Players'
          }
          title="Global Leaderboard"
          description={
            source === 'sui_testnet'
              ? 'Live standings recorded directly on Sui.'
              : 'Combined standings across signed-in players.'
          }
          actions={
            <>
              <button
                type="button"
                onClick={onOpenChallenges}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25 transition-colors whitespace-nowrap"
              >
                <Swords className="h-3.5 w-3.5" />
                <span>Challenge a Friend</span>
              </button>

              <button
                type="button"
                onClick={onStartGame}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 transition-all whitespace-nowrap"
              >
                <span>PLAY ROUND</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </>
          }
        />

        {/* Source & Scope Switchers */}
        <div className="mt-6 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs
              ariaLabel="Leaderboard source"
              value={source}
              onChange={setSource}
              options={[
                {
                  id: 'sui_testnet',
                  label: 'Sui On-Chain',
                  icon: <SuiLogo size={12} color="#4DA2FF" />,
                  tone: 'sui',
                },
                {
                  id: 'discord_club',
                  label: 'Unified Leaderboard',
                  icon: <Trophy className="h-3.5 w-3.5 text-[#4DA2FF]" />,
                  tone: 'discord',
                },
              ]}
            />

            {source === 'sui_testnet' && displayedOnChain?.leaderboardId && (
              <a
                href={getSuiTestnetObjectUrl(displayedOnChain.leaderboardId)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-mono text-[#60B4FF] hover:underline"
              >
                <span>
                  Contract{' '}
                  {shortenSuiAddress(displayedOnChain.leaderboardId, 6, 4)}
                </span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <SegmentedTabs
              ariaLabel="Leaderboard views"
              value={activeTab}
              onChange={setActiveTab}
              options={[
                { id: 'all_time', label: 'All-time', tone: 'solid' },
                { id: 'weekly', label: 'Weekly', tone: 'solid' },
                { id: 'my_position', label: 'My position', tone: 'solid' },
              ]}
            />

            <div className="flex items-center gap-3 text-xs text-slate-400">
              {source === 'sui_testnet' && displayedOnChain && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Calendar className="h-3.5 w-3.5 text-[#4DA2FF]" />
                  <span>
                    {activeTab === 'weekly'
                      ? `Week: ${displayedOnChain.weekWindow.label}`
                      : `${displayedOnChain.totalRankedPlayers} on-chain ${displayedOnChain.totalRankedPlayers === 1 ? 'player' : 'players'}`}
                  </span>
                </span>
              )}
              {source === 'discord_club' && displayedOffChain && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Calendar className="h-3.5 w-3.5 text-[#4DA2FF]" />
                  <span>
                    {activeTab === 'weekly'
                      ? `Week: ${displayedOffChain.weekWindow.label}`
                      : `${displayedOffChain.totalRankedPlayers} ranked ${displayedOffChain.totalRankedPlayers === 1 ? 'player' : 'players'}`}
                  </span>
                </span>
              )}
              <button
                type="button"
                onClick={() => void refreshActiveData()}
                disabled={isLoading}
                aria-label="Refresh leaderboard"
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#040915] px-3 text-xs font-medium text-slate-300 hover:border-[#4DA2FF]/45 hover:text-slate-100 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                />
                <span>Refresh</span>
              </button>
            </div>
          </div>
        </div>

        {error && (
          <AlertBanner tone="error" className="mt-5">
            {error}
          </AlertBanner>
        )}

        {isLoading ? (
          <div className="py-16 flex items-center justify-center gap-2.5 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
            <span>
              {source === 'sui_testnet'
                ? 'Loading on-chain standings...'
                : 'Calculating live standings...'}
            </span>
          </div>
        ) : source === 'sui_testnet' ? (
          activeTab === 'my_position' ? (
            <div className="mt-6 space-y-5">
              {!zkLogin.authenticated || !zkLogin.suiAddress ? (
                <EmptyState
                  icon={<SuiLogo size={24} color="#4DA2FF" />}
                  title="Sign in with zkLogin to claim your on-chain rank"
                  description={`Guest practice rounds${
                    guestStats.gamesPlayed > 0
                      ? ` (${guestStats.gamesPlayed} local ${guestStats.gamesPlayed === 1 ? 'round' : 'rounds'}, best ${guestStats.personalBest} / 1,000)`
                      : ''
                  } stay local on this device.`}
                  action={
                    <button
                      type="button"
                      disabled={isConnectingZkLogin}
                      onClick={onConnectZkLogin}
                      className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-5 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60"
                    >
                      {isConnectingZkLogin ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <SuiLogo size={15} color="#030712" />
                      )}
                      <span>Sign in with zkLogin</span>
                    </button>
                  }
                />
              ) : (
                <>
                  <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <PlayerAvatar
                        displayName={
                          player?.effectiveDisplayName ??
                          onChainAllTime?.myEntry?.displayName ??
                          onChainProfile?.displayName ??
                          `Sui ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`
                        }
                        avatarUrl={
                          player?.avatarUrl ??
                          onChainAllTime?.myEntry?.avatarUrl ??
                          null
                        }
                        discordAvatarUrl={
                          player?.discordAvatarUrl ??
                          onChainAllTime?.myEntry?.discordAvatarUrl ??
                          null
                        }
                        preset={
                          player?.customAvatarPreset ??
                          onChainAllTime?.myEntry?.avatarPreset ??
                          onChainProfile?.avatarPreset ??
                          'sui_droplet'
                        }
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#60B4FF]">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>Your On-Chain Standing</span>
                        </div>
                        <h2 className="mt-0.5 font-display text-xl font-bold text-slate-50 truncate">
                          {player?.effectiveDisplayName ??
                            onChainAllTime?.myEntry?.displayName ??
                            onChainProfile?.displayName ??
                            `Sui ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`}
                        </h2>
                        <div className="font-mono text-xs text-slate-400 truncate">
                          {shortenSuiAddress(zkLogin.suiAddress, 4, 8)}
                          {player?.discordUsername
                            ? ` · @${player.discordUsername}`
                            : onChainAllTime?.myEntry?.discordHandle
                              ? ` · @${onChainAllTime.myEntry.discordHandle}`
                              : ''}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenProfile}
                      className="cursor-pointer text-xs font-semibold text-[#60B4FF] hover:text-sky-300 hover:underline self-start sm:self-center shrink-0"
                    >
                      Open Sui Profile
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5 space-y-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-300">
                          All-Time Standing
                        </span>
                        <span className="font-mono text-xs text-slate-400 tabular-nums">
                          {onChainAllTime?.totalRankedPlayers ?? 0} ranked
                        </span>
                      </div>
                      {onChainAllTime?.myEntry ? (
                        <>
                          <div className="font-mono text-3xl font-extrabold text-[#60B4FF] tabular-nums">
                            #{onChainAllTime.myEntry.rank}
                            <span className="ml-2 text-sm font-normal text-slate-400">
                              of {onChainAllTime.totalRankedPlayers}
                            </span>
                          </div>
                          <StatBar
                            columnsClassName="grid-cols-2"
                            items={[
                              {
                                label: 'Total Points',
                                value:
                                  onChainAllTime.myEntry.totalPoints.toLocaleString(),
                              },
                              {
                                label: 'Games',
                                value: onChainAllTime.myEntry.gamesPlayed,
                              },
                              {
                                label: 'Avg Score',
                                value: onChainAllTime.myEntry.averageScore,
                              },
                              {
                                label: 'Best Score',
                                value: onChainAllTime.myEntry.bestScore,
                                valueClassName: 'text-emerald-300',
                              },
                            ]}
                          />
                        </>
                      ) : (
                        <p className="text-sm text-slate-400 leading-relaxed">
                          No on-chain rounds recorded yet. Play a ranked round to submit automatically.
                        </p>
                      )}
                    </div>

                    <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-300">
                          Weekly Standing
                        </span>
                        <span className="font-mono text-xs text-slate-400">
                          {onChainWeekly?.weekWindow.label ?? ''}
                        </span>
                      </div>
                      {onChainWeekly?.myEntry ? (
                        <>
                          <div className="font-mono text-3xl font-extrabold text-sky-300 tabular-nums">
                            #{onChainWeekly.myEntry.rank}
                            <span className="ml-2 text-sm font-normal text-slate-400">
                              of {onChainWeekly.totalRankedPlayers}
                            </span>
                          </div>
                          <StatBar
                            columnsClassName="grid-cols-2"
                            items={[
                              {
                                label: 'Weekly Points',
                                value:
                                  onChainWeekly.myEntry.totalPoints.toLocaleString(),
                              },
                              {
                                label: 'Weekly Games',
                                value: onChainWeekly.myEntry.gamesPlayed,
                              },
                              {
                                label: 'Weekly Avg',
                                value: onChainWeekly.myEntry.averageScore,
                              },
                              {
                                label: 'Weekly Best',
                                value: onChainWeekly.myEntry.bestScore,
                                valueClassName: 'text-emerald-300',
                              },
                            ]}
                          />
                        </>
                      ) : (
                        <p className="text-sm text-slate-400 leading-relaxed">
                          No on-chain rounds submitted during this UTC week (
                          {onChainWeekly?.weekWindow.label ?? 'this week'}).
                        </p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : displayedOnChain && displayedOnChain.entries.length > 0 ? (
            renderOnChainRows(displayedOnChain.entries)
          ) : (
            <EmptyState
              className="mt-6"
              icon={<Trophy className="h-6 w-6 text-[#4DA2FF]" />}
              title={
                activeTab === 'weekly'
                  ? 'No on-chain verified scores recorded this week yet'
                  : 'No on-chain ranked players yet'
              }
              description="Sign in with zkLogin and complete a ranked round to join the on-chain leaderboard."
              action={
                <button
                  type="button"
                  onClick={onStartGame}
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-5 text-xs font-extrabold text-[#030712] hover:brightness-110"
                >
                  <span>Play Ranked Round</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              }
            />
          )
        ) : activeTab === 'my_position' ? (
          <div className="mt-6 space-y-5">
            {!player ? (
              <EmptyState
                icon={<UserCheck className="h-6 w-6 text-[#4DA2FF]" />}
                title="Sign in to view your Unified Leaderboard rank"
                description={`You are currently playing in Guest Mode${
                  guestStats.gamesPlayed > 0
                    ? ` (${guestStats.gamesPlayed} local ${guestStats.gamesPlayed === 1 ? 'round' : 'rounds'}, best ${guestStats.personalBest} / 1,000).`
                    : '.'
                } Guest scores stay local on this device.`}
                action={
                  <>
                    <button
                      type="button"
                      disabled={isConnectingZkLogin}
                      onClick={onConnectZkLogin}
                      className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-5 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60"
                    >
                      {isConnectingZkLogin ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <SuiLogo size={15} color="#030712" />
                      )}
                      <span>Continue with zkLogin</span>
                    </button>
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
                  </>
                }
              />
            ) : (
              <>
                <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <PlayerAvatar
                      displayName={player.effectiveDisplayName}
                      avatarUrl={player.avatarUrl}
                      discordAvatarUrl={player.discordAvatarUrl}
                      preset={player.customAvatarPreset}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#60B4FF]">
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>Your Unified Standing</span>
                      </div>
                      <h2 className="mt-0.5 font-display text-xl font-bold text-slate-50 truncate">
                        {player.effectiveDisplayName}
                      </h2>
                      <div className="text-xs text-slate-400">
                        {player.discordUsername
                          ? `@${player.discordUsername}`
                          : player.suiAddress
                            ? shortenSuiAddress(player.suiAddress, 4, 8)
                            : 'Unified Profile'}
                        {' · '}
                        {player.stats.onChainConfirmedGames} on-chain ·{' '}
                        {player.stats.offChainVerifiedGames} off-chain verified
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenProfile}
                    className="cursor-pointer text-xs font-semibold text-[#60B4FF] hover:text-sky-300 hover:underline self-start sm:self-center"
                  >
                    Open Full Profile
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-300">
                        All-Time Standing
                      </span>
                      <span className="font-mono text-xs text-slate-400 tabular-nums">
                        {allTimeData?.totalRankedPlayers ?? 0} ranked
                      </span>
                    </div>
                    {allTimeData?.myEntry ? (
                      <>
                        <div className="font-mono text-3xl font-extrabold text-[#60B4FF] tabular-nums">
                          #{allTimeData.myEntry.rank}
                          <span className="ml-2 text-sm font-normal text-slate-400">
                            of {allTimeData.totalRankedPlayers}
                          </span>
                        </div>
                        <StatBar
                          columnsClassName="grid-cols-2"
                          items={[
                            {
                              label: 'Total Points',
                              value:
                                allTimeData.myEntry.totalPoints.toLocaleString(),
                            },
                            {
                              label: 'Completed Games',
                              value: allTimeData.myEntry.completedGames,
                            },
                            {
                              label: 'Average Score',
                              value: allTimeData.myEntry.averageScore,
                            },
                            {
                              label: 'Best Score',
                              value: allTimeData.myEntry.bestScore,
                              valueClassName: 'text-emerald-300',
                            },
                          ]}
                        />
                      </>
                    ) : (
                      <p className="text-sm text-slate-400 leading-relaxed">
                        You have not completed an eligible server-verified round yet.
                      </p>
                    )}
                  </div>

                  <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-300">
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
                        <StatBar
                          columnsClassName="grid-cols-2"
                          items={[
                            {
                              label: 'Weekly Points',
                              value:
                                weeklyData.myEntry.totalPoints.toLocaleString(),
                            },
                            {
                              label: 'Weekly Games',
                              value: weeklyData.myEntry.completedGames,
                            },
                            {
                              label: 'Weekly Average',
                              value: weeklyData.myEntry.averageScore,
                            },
                            {
                              label: 'Weekly Best',
                              value: weeklyData.myEntry.bestScore,
                              valueClassName: 'text-emerald-300',
                            },
                          ]}
                        />
                      </>
                    ) : (
                      <p className="text-sm text-slate-400 leading-relaxed">
                        No eligible server-verified rounds recorded during the current UTC week (
                        {weeklyData?.weekWindow.label ?? 'this week'}).
                      </p>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        ) : displayedOffChain && displayedOffChain.entries.length > 0 ? (
          renderOffChainRows(displayedOffChain.entries)
        ) : (
          <EmptyState
            className="mt-6"
            icon={<Trophy className="h-6 w-6 text-[#4DA2FF]" />}
            title={
              activeTab === 'weekly'
                ? 'No verified scores recorded this week yet'
                : 'No ranked players yet'
            }
            description="Sign in with zkLogin or Discord and complete a round to enter the leaderboard."
          />
        )}

        <div className="mt-6 border-t border-white/[0.08] pt-4 text-xs text-slate-400 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span>
            Tie-break rule:{' '}
            {(source === 'sui_testnet'
              ? displayedOnChain?.tieBreakRule
              : displayedOffChain?.tieBreakRule) ??
              'Ranked by Total Points, then Average Score, then Best Score, then earliest completion.'}
          </span>
          <span className="text-slate-500 shrink-0">
            Weekly reset: Monday 00:00 UTC
          </span>
        </div>
      </SurfacePanel>
    </main>
  );
}
