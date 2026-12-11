import { useEffect } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  History,
  Info,
  Loader2,
  ShieldCheck,
  Swords,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { shortenSuiAddress } from '../sui/constants';
import type {
  GameView,
  InvitePreview,
  LocalGameStats,
  OnChainPlayerProfile,
  PlayerProfile,
  ZkLoginSessionState,
} from '../types/game';
import { DiscordMark } from './DiscordMark';
import { PlayerAvatar } from './PlayerAvatar';
import { SuiLogo } from './SuiLogo';
import { AlertBanner, StatBar } from './ui/QuickfireUI';

interface HomeScreenProps {
  stats: LocalGameStats;
  player: PlayerProfile | null;
  zkLogin: ZkLoginSessionState;
  onChainProfile: OnChainPlayerProfile | null;
  questionBankCount: number;
  isStartingGame: boolean;
  isConnectingDiscord: boolean;
  isConnectingZkLogin: boolean;
  authError: string | null;
  invitePreview?: InvitePreview | null;
  onDismissInvite?: () => void;
  onDismissAuthError: () => void;
  onConnectDiscord: () => void;
  onConnectZkLogin: () => void;
  onOpenProfile: () => void;
  onStartGame: () => void;
  onNavigate: (view: GameView) => void;
}

const MECHANICS = [
  { value: '10', label: 'Questions' },
  { value: '3', label: 'Options' },
  { value: '5s', label: 'Per Prompt' },
];

export function HomeScreen({
  stats,
  player,
  zkLogin,
  onChainProfile,
  questionBankCount,
  isStartingGame,
  isConnectingDiscord,
  isConnectingZkLogin,
  authError,
  invitePreview = null,
  onDismissInvite,
  onDismissAuthError,
  onConnectDiscord,
  onConnectZkLogin,
  onOpenProfile,
  onStartGame,
  onNavigate,
}: HomeScreenProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || isStartingGame) return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'BUTTON' ||
          target.tagName === 'A' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onStartGame();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isStartingGame, onStartGame]);

  const activeGamesCount = player
    ? player.stats.totalGamesPlayed
    : onChainProfile
      ? onChainProfile.gamesPlayed
      : stats.gamesPlayed;
  const activeBest = player
    ? player.stats.highestScore
    : onChainProfile
      ? onChainProfile.bestScore
      : stats.personalBest;
  const activeAverage = player
    ? player.stats.averageScore
    : onChainProfile
      ? onChainProfile.averageScore
      : stats.averageScore;

  const hasProfileView = Boolean(player || zkLogin.authenticated);

  return (
    <main className="relative flex-1 flex flex-col justify-between overflow-x-hidden">
      {/* Subtle Orbit Vector Accent (desktop only to keep mobile GPU rasterization crisp) */}
      <div className="pointer-events-none hidden md:block absolute inset-0 z-0 overflow-hidden">
        <svg
          className="absolute right-[-180px] top-[-120px] w-[760px] h-[760px] opacity-25"
          viewBox="0 0 760 760"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <circle
            cx="380"
            cy="380"
            r="220"
            stroke="url(#homeOrbit1)"
            strokeWidth="1"
            strokeDasharray="5 9"
          />
          <circle
            cx="380"
            cy="380"
            r="330"
            stroke="url(#homeOrbit2)"
            strokeWidth="1"
          />
          <defs>
            <linearGradient id="homeOrbit1" x1="160" y1="160" x2="600" y2="600" gradientUnits="userSpaceOnUse">
              <stop stopColor="#4DA2FF" stopOpacity="0.6" />
              <stop offset="1" stopColor="#22D3EE" stopOpacity="0.08" />
            </linearGradient>
            <linearGradient id="homeOrbit2" x1="50" y1="380" x2="710" y2="380" gradientUnits="userSpaceOnUse">
              <stop stopColor="#4DA2FF" stopOpacity="0.06" />
              <stop offset="0.5" stopColor="#38BDF8" stopOpacity="0.28" />
              <stop offset="1" stopColor="#4DA2FF" stopOpacity="0.06" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      {/* Main Content Container */}
      <div className="relative z-10 mx-auto w-full max-w-6xl flex-1 flex flex-col justify-center px-4 py-6 sm:px-6 sm:py-10 lg:py-12 space-y-8">
        {/* Contextual Banners */}
        {(authError || invitePreview) && (
          <div className="space-y-3">
            {authError && (
              <AlertBanner tone="error" onDismiss={onDismissAuthError}>
                {authError}
              </AlertBanner>
            )}

            {invitePreview && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#4DA2FF]/35 bg-[#08142B]/90 px-4 py-3 text-left shadow-[0_12px_32px_rgba(0,0,0,0.35)]">
                <div className="flex items-center gap-3 min-w-0">
                  <PlayerAvatar
                    displayName={invitePreview.inviter.effectiveDisplayName}
                    discordAvatarUrl={invitePreview.inviter.discordAvatarUrl}
                    avatarUrl={invitePreview.inviter.avatarUrl}
                    preset={invitePreview.inviter.customAvatarPreset}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                      {invitePreview.inviter.effectiveDisplayName} invited you to SUI QUICKFIRE
                    </div>
                    <div className="text-xs text-slate-400">
                      {player
                        ? 'Start a quickfire round or accept a 1v1 challenge below.'
                        : 'Play as a guest right away, or sign in with zkLogin or Discord.'}
                    </div>
                  </div>
                </div>
                {onDismissInvite && (
                  <button
                    type="button"
                    onClick={onDismissInvite}
                    aria-label="Dismiss invite notice"
                    className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-slate-100"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Asymmetric 2-Column Desktop Hero Split */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          {/* Left Column: Brand, Headline, Primary CTA & Identity */}
          <div className="lg:col-span-7 flex flex-col justify-center text-left">
            <h1 className="font-display text-[clamp(2.35rem,4.5vw,3.9rem)] font-extrabold tracking-tight text-slate-50 text-balance leading-[1.04]">
              Know Sui.{' '}
              <span className="bg-gradient-to-r from-[#4DA2FF] via-[#38BDF8] to-[#67E8F9] bg-clip-text text-transparent">
                Beat the clock.
              </span>
            </h1>

            <p className="mt-4 max-w-xl text-sm sm:text-base text-slate-300/90 leading-relaxed">
              Test your Sui knowledge across {questionBankCount} questions spanning Move, DeFi, Walrus, DeepBook, and ecosystem milestones. Ten prompts, five seconds each.
            </p>

            {/* Primary Play Action + Identity Buttons */}
            <div className="mt-7 flex flex-col gap-3.5">
              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
                <button
                  type="button"
                  disabled={isStartingGame}
                  onClick={onStartGame}
                  className="group inline-flex h-14 min-w-[230px] cursor-pointer items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-7 text-base font-extrabold tracking-wide text-[#030712] shadow-[0_12px_36px_rgba(77,162,255,0.34)] hover:brightness-110 active:scale-[0.985] transition-all duration-150 whitespace-nowrap shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
                >
                  {isStartingGame ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span>Preparing Round...</span>
                    </>
                  ) : (
                    <>
                      <span>START QUICKFIRE</span>
                      <ArrowRight className="h-5 w-5 transition-transform duration-150 group-hover:translate-x-0.5" />
                    </>
                  )}
                </button>

                {!zkLogin.authenticated && (
                  <button
                    type="button"
                    disabled={isConnectingZkLogin}
                    onClick={onConnectZkLogin}
                    className="inline-flex h-14 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/12 px-5 text-sm font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/22 hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
                  >
                    {isConnectingZkLogin ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <SuiLogo size={16} color="#4DA2FF" />
                    )}
                    <span>Continue with zkLogin</span>
                  </button>
                )}

                {!player && (
                  <button
                    type="button"
                    disabled={isConnectingDiscord}
                    onClick={onConnectDiscord}
                    className="inline-flex h-14 cursor-pointer items-center justify-center gap-2.5 rounded-2xl border border-[#5865F2]/50 bg-[#5865F2]/16 px-5 text-sm font-bold text-[#C7D2FE] hover:bg-[#5865F2]/26 hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5865F2]"
                  >
                    {isConnectingDiscord ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <DiscordMark size={18} />
                    )}
                    <span>Connect Discord</span>
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">
                {zkLogin.authenticated
                  ? 'Signed in with zkLogin — verified rounds save and record on-chain automatically.'
                  : player
                    ? 'Signed in — rounds save to your profile. Add zkLogin to record scores on-chain.'
                    : 'Play immediately as a guest, or sign in with zkLogin to record scores on-chain.'}
              </p>
            </div>
          </div>

          {/* Right Column: Live Arena Showcase & Player Snapshot */}
          <div className="lg:col-span-5 flex">
            <div className="qf-surface-accent relative w-full rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-5 overflow-hidden">
              {/* Arena Mini-Stage Visual */}
              <div>
                <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#60B4FF]">
                    <Zap className="h-3.5 w-3.5" />
                    <span>Quickfire Round Preview</span>
                  </span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    +100 pts / correct
                  </span>
                </div>

                {/* Live 10-step progress preview */}
                <div className="mt-3 grid grid-cols-10 gap-1" aria-hidden="true">
                  <div className="h-1.5 rounded-full bg-[#38BDF8]" />
                  <div className="h-1.5 rounded-full bg-[#38BDF8]" />
                  <div className="h-1.5 rounded-full bg-[#38BDF8]" />
                  <div className="h-1.5 rounded-full bg-[#4DA2FF]" />
                  <div className="h-1.5 rounded-full bg-white/10" />
                  <div className="h-1.5 rounded-full bg-white/10" />
                  <div className="h-1.5 rounded-full bg-white/10" />
                  <div className="h-1.5 rounded-full bg-white/10" />
                  <div className="h-1.5 rounded-full bg-white/10" />
                  <div className="h-1.5 rounded-full bg-white/10" />
                </div>

                {/* Mocked Arena Prompt Composition */}
                <div className="mt-4 rounded-2xl border border-white/[0.08] bg-[#040915]/90 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-xs font-medium text-slate-400">
                      Q4 / 10 · Sui Fundamentals
                    </div>
                    <div className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[#4DA2FF] tabular-nums">
                      <span>3.8s</span>
                    </div>
                  </div>
                  <div className="text-sm font-semibold text-slate-100 leading-snug">
                    Which consensus engine delivers sub-second finality on Sui?
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center gap-2.5 rounded-xl border border-white/[0.06] bg-[#081226]/70 px-3 py-2 text-slate-400">
                      <span className="font-mono font-bold text-slate-500">A</span>
                      <span>Proof of History</span>
                    </div>
                    <div className="flex items-center justify-between gap-2.5 rounded-xl border border-[#4DA2FF]/60 bg-[#4DA2FF]/15 px-3 py-2 text-sky-50 font-semibold">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono font-bold text-[#4DA2FF]">B</span>
                        <span>Mysticeti</span>
                      </div>
                      <CheckCircle2 className="h-4 w-4 text-[#4DA2FF] shrink-0" />
                    </div>
                    <div className="flex items-center gap-2.5 rounded-xl border border-white/[0.06] bg-[#081226]/70 px-3 py-2 text-slate-400">
                      <span className="font-mono font-bold text-slate-500">C</span>
                      <span>Optimistic Rollup</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Mechanics Hairline Bar */}
              <StatBar
                items={MECHANICS.map((item) => ({
                  label: item.label,
                  value: item.value,
                  valueClassName: 'text-[#60B4FF]',
                }))}
                columnsClassName="grid-cols-3"
              />

              {/* Connected Identity or Local Progress Footer */}
              {zkLogin.authenticated && zkLogin.suiAddress ? (
                <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] pt-3.5 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PlayerAvatar
                      displayName={
                        player?.effectiveDisplayName ??
                        onChainProfile?.displayName ??
                        `Sui ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`
                      }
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
                      <div className="font-semibold text-slate-100 truncate">
                        {player?.effectiveDisplayName ??
                          onChainProfile?.displayName ??
                          `Sui ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`}
                      </div>
                      <div className="text-slate-400 font-mono tabular-nums truncate">
                        Best {activeBest}/1,000 · {activeGamesCount} saved
                        {onChainProfile
                          ? ` · ${onChainProfile.gamesPlayed} on-chain`
                          : ''}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenProfile}
                    className="cursor-pointer font-semibold text-[#4DA2FF] hover:text-sky-300 hover:underline whitespace-nowrap shrink-0"
                  >
                    Profile
                  </button>
                </div>
              ) : player ? (
                <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] pt-3.5 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PlayerAvatar
                      displayName={player.effectiveDisplayName}
                      discordAvatarUrl={player.discordAvatarUrl}
                      avatarUrl={player.avatarUrl}
                      preset={player.customAvatarPreset}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-100 truncate">
                        {player.effectiveDisplayName}
                      </div>
                      <div className="text-slate-400 font-mono tabular-nums truncate">
                        Best {activeBest}/1,000 · {activeGamesCount} saved rounds
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenProfile}
                    className="cursor-pointer font-semibold text-[#4DA2FF] hover:text-sky-300 hover:underline whitespace-nowrap shrink-0"
                  >
                    Profile
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] pt-3.5 text-xs text-slate-400 tabular-nums">
                  <span>
                    {activeGamesCount > 0
                      ? `Guest · Best ${activeBest}/1,000 · Avg ${activeAverage}`
                      : 'Guest Mode ready · Press Enter or Space to start'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('HISTORY')}
                    className="cursor-pointer font-semibold text-[#4DA2FF] hover:text-sky-300 hover:underline whitespace-nowrap shrink-0"
                  >
                    {activeGamesCount > 0 ? 'My Results' : 'Rules'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Full-Width Destination Grid Below Hero */}
        <section aria-label="Quick navigation">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              {
                view: 'LEADERBOARD' as GameView,
                title: 'Leaderboard',
                subtitle: 'On-chain & weekly ranks',
                icon: <Trophy className="h-4.5 w-4.5 text-amber-300" />,
              },
              {
                view: 'CHALLENGES' as GameView,
                title: '1v1 Challenges',
                subtitle: 'On-chain & Discord duels',
                icon: <Swords className="h-4.5 w-4.5 text-[#4DA2FF]" />,
              },
              {
                view: (hasProfileView ? 'PROFILE' : 'HISTORY') as GameView,
                title: hasProfileView ? 'Player Profile' : 'My Results',
                subtitle:
                  activeGamesCount > 0
                    ? `${activeGamesCount} ${hasProfileView ? 'recorded' : 'local'} ${activeGamesCount === 1 ? 'round' : 'rounds'}`
                    : hasProfileView
                      ? 'Sui account & stats'
                      : 'Local device history',
                icon: <History className="h-4.5 w-4.5 text-sky-300" />,
              },
              {
                view: 'HOW_TO_PLAY' as GameView,
                title: 'How to Play',
                subtitle: '5-second sprint rules',
                icon: <BookOpen className="h-4.5 w-4.5 text-emerald-300" />,
              },
              {
                view: 'ABOUT' as GameView,
                title: 'About',
                subtitle: 'How Quickfire works',
                icon: <Info className="h-4.5 w-4.5 text-slate-300" />,
              },
            ].map((item) => (
              <button
                key={item.title}
                type="button"
                onClick={() => onNavigate(item.view)}
                className="group flex min-h-[68px] cursor-pointer items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#071022]/85 px-4 py-3.5 text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-[#4DA2FF]/45 hover:bg-[#0B1730] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#040915]">
                    {item.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-100 truncate">
                      {item.title}
                    </div>
                    <div className="text-xs text-slate-400 truncate">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#4DA2FF]" />
              </button>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
