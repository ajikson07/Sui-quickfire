import { useEffect } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  History,
  Info,
  Loader2,
  Swords,
  Trophy,
  X,
} from 'lucide-react';
import type {
  GameView,
  InvitePreview,
  LocalGameStats,
  PlayerProfile,
} from '../types/game';
import { DiscordMark } from './DiscordMark';
import { GameLogo } from './GameLogo';
import { PlayerAvatar } from './PlayerAvatar';

interface HomeScreenProps {
  stats: LocalGameStats;
  player: PlayerProfile | null;
  questionBankCount: number;
  isStartingGame: boolean;
  isConnectingDiscord: boolean;
  authError: string | null;
  invitePreview?: InvitePreview | null;
  onDismissInvite?: () => void;
  onDismissAuthError: () => void;
  onConnectDiscord: () => void;
  onOpenProfile: () => void;
  onStartGame: () => void;
  onNavigate: (view: GameView) => void;
}

const MECHANICS = [
  { value: '10', label: 'QUESTIONS' },
  { value: '3', label: 'OPTIONS' },
  { value: '5', label: 'SECONDS' },
];

export function HomeScreen({
  stats,
  player,
  questionBankCount,
  isStartingGame,
  isConnectingDiscord,
  authError,
  invitePreview = null,
  onDismissInvite,
  onDismissAuthError,
  onConnectDiscord,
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
    : stats.gamesPlayed;
  const activeBest = player ? player.stats.highestScore : stats.personalBest;
  const activeAverage = player ? player.stats.averageScore : stats.averageScore;

  return (
    <main className="relative flex-1 flex flex-col justify-between overflow-hidden bg-[#040812]">
      {/* Subtle Midnight Navy Ambient Lighting & Sui Connected-Object Geometry */}
      <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        <div className="absolute -top-36 left-1/2 -translate-x-1/2 h-[540px] w-[820px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(77,162,255,0.16)_0%,rgba(56,189,248,0.06)_45%,transparent_72%)]" />
        <div className="absolute bottom-0 inset-x-0 h-56 bg-gradient-to-t from-[#040812] to-transparent" />

        {/* Precision connected-object network vector graphic */}
        <svg
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[960px] h-[640px] opacity-30"
          viewBox="0 0 960 640"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <circle
            cx="480"
            cy="300"
            r="210"
            stroke="url(#suiOrbitA)"
            strokeWidth="1"
            strokeDasharray="4 8"
          />
          <circle
            cx="480"
            cy="300"
            r="310"
            stroke="url(#suiOrbitB)"
            strokeWidth="1"
          />
          <path
            d="M150 220 C270 155, 360 185, 480 150 C600 115, 700 175, 810 245"
            stroke="rgba(77,162,255,0.22)"
            strokeWidth="1"
          />
          <path
            d="M140 410 C285 450, 385 415, 480 450 C590 490, 710 430, 820 370"
            stroke="rgba(34,211,238,0.16)"
            strokeWidth="1"
          />
          <circle cx="270" cy="300" r="3.5" fill="#4DA2FF" fillOpacity="0.65" />
          <circle cx="690" cy="300" r="3.5" fill="#38BDF8" fillOpacity="0.65" />
          <circle cx="480" cy="90" r="3" fill="#4DA2FF" fillOpacity="0.55" />
          <circle cx="480" cy="510" r="3" fill="#22D3EE" fillOpacity="0.45" />
          <defs>
            <linearGradient
              id="suiOrbitA"
              x1="270"
              y1="90"
              x2="690"
              y2="510"
              gradientUnits="userSpaceOnUse"
            >
              <stop stopColor="#4DA2FF" stopOpacity="0.45" />
              <stop offset="1" stopColor="#22D3EE" stopOpacity="0.1" />
            </linearGradient>
            <linearGradient
              id="suiOrbitB"
              x1="170"
              y1="300"
              x2="790"
              y2="300"
              gradientUnits="userSpaceOnUse"
            >
              <stop stopColor="#4DA2FF" stopOpacity="0.06" />
              <stop offset="0.5" stopColor="#4DA2FF" stopOpacity="0.24" />
              <stop offset="1" stopColor="#22D3EE" stopOpacity="0.06" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      {/* Main Hero Composition */}
      <section className="relative z-10 mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-4 py-8 sm:px-6 sm:py-12 text-center">
        {authError && (
          <div
            role="alert"
            className="mb-5 flex w-full max-w-lg items-start gap-2.5 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-left text-xs sm:text-sm text-rose-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
            <span className="flex-1 leading-relaxed">{authError}</span>
            <button
              type="button"
              onClick={onDismissAuthError}
              aria-label="Dismiss error"
              className="text-rose-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {invitePreview && (
          <div className="mb-5 flex w-full max-w-lg items-center gap-3 rounded-2xl border border-[#4DA2FF]/35 bg-[#081020]/90 px-4 py-3 text-left shadow-[0_10px_30px_rgba(0,0,0,0.35)]">
            <PlayerAvatar
              displayName={invitePreview.inviter.effectiveDisplayName}
              discordAvatarUrl={invitePreview.inviter.discordAvatarUrl}
              preset={invitePreview.inviter.customAvatarPreset}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                {invitePreview.inviter.effectiveDisplayName} invited you to SUI QUICKFIRE
              </div>
              <div className="text-[11px] sm:text-xs text-slate-400">
                {player
                  ? 'Start a quickfire round or accept a 1v1 challenge below.'
                  : 'Play immediately as a guest, or connect Discord to join under their invite.'}
              </div>
            </div>
            {onDismissInvite && (
              <button
                type="button"
                onClick={onDismissInvite}
                aria-label="Dismiss invite notice"
                className="cursor-pointer text-slate-400 hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}

        {/* Official SUI QUICKFIRE Logo Centerpiece */}
        <div className="mb-5 flex items-center justify-center">
          <div className="relative flex items-center justify-center">
            <div className="pointer-events-none absolute -inset-2 rounded-3xl bg-[#4DA2FF]/20 blur-xl" />
            <GameLogo size="xl" alt="SUI QUICKFIRE logo" className="relative" />
          </div>
        </div>

        <div className="font-display text-sm sm:text-base font-bold tracking-[0.22em] text-[#4DA2FF]">
          SUI QUICKFIRE
        </div>

        <h1 className="mt-2 font-display text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tight text-slate-50 text-balance max-w-2xl leading-[1.06]">
          Know Sui. Beat the clock.
        </h1>

        <p className="mt-3.5 max-w-lg text-sm sm:text-base text-slate-300/90 leading-relaxed">
          Precision knowledge competition for the Sui ecosystem across {questionBankCount} source-verified challenges and 11 categories. Up to 1,000 points per round.
        </p>

        {/* Compact Mechanics Composition: 10 QUESTIONS · 3 OPTIONS · 5 SECONDS */}
        <div className="mt-7 w-full max-w-lg rounded-2xl border border-white/[0.08] bg-[#081020]/90 p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.45)]">
          <div className="grid grid-cols-3 divide-x divide-white/[0.07]">
            {MECHANICS.map((item) => (
              <div
                key={item.label}
                className="px-2 py-3.5 sm:px-4 sm:py-4 text-center"
              >
                <div className="font-mono text-2xl sm:text-3xl font-bold text-slate-50 tabular-nums">
                  {item.value}
                </div>
                <div className="mt-1 text-[11px] sm:text-xs font-semibold tracking-[0.12em] text-[#4DA2FF]">
                  {item.label}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Primary CTA + Optional Discord Identity Action */}
        <div className="mt-7 flex flex-col items-center gap-3 w-full sm:w-auto">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 w-full sm:w-auto">
            <button
              type="button"
              disabled={isStartingGame}
              onClick={onStartGame}
              className="group inline-flex h-14 w-full sm:w-auto min-w-[250px] cursor-pointer items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-8 text-base font-extrabold tracking-wide text-[#040812] shadow-[0_10px_34px_rgba(77,162,255,0.34)] hover:brightness-110 active:scale-[0.985] transition-all duration-150 whitespace-nowrap disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
            >
              {isStartingGame ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>PREPARING ROUND...</span>
                </>
              ) : (
                <>
                  <span>START QUICKFIRE</span>
                  <ArrowRight className="h-5 w-5 transition-transform duration-150 group-hover:translate-x-0.5" />
                </>
              )}
            </button>

            {!player && (
              <button
                type="button"
                disabled={isConnectingDiscord}
                onClick={onConnectDiscord}
                className="inline-flex h-14 cursor-pointer items-center justify-center gap-2.5 rounded-2xl border border-[#5865F2]/50 bg-[#5865F2]/15 px-6 text-sm font-bold text-[#C7D2FE] hover:bg-[#5865F2]/25 hover:text-white transition-colors whitespace-nowrap disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5865F2]"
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

          <p className="text-xs text-slate-400">
            {player
              ? 'Server-verified scores sync automatically to your Discord profile'
              : 'Play immediately as a guest, or connect Discord to save permanent records'}
          </p>
        </div>

        {/* Connected Player Identity or Guest Stats Summary */}
        {player ? (
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-white/[0.08] bg-[#081020]/85 px-4 py-2.5 text-xs sm:text-sm text-slate-300">
            <PlayerAvatar
              displayName={player.effectiveDisplayName}
              discordAvatarUrl={player.discordAvatarUrl}
              preset={player.customAvatarPreset}
              size="sm"
            />
            <span className="font-semibold text-slate-100">
              {player.effectiveDisplayName}
            </span>
            <span className="text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="tabular-nums">
              Best:{' '}
              <strong className="font-mono text-[#4DA2FF]">
                {activeBest} / 1,000
              </strong>
            </span>
            <span className="text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="tabular-nums">
              Saved:{' '}
              <strong className="font-mono text-slate-100">
                {activeGamesCount}
              </strong>
            </span>
            <button
              type="button"
              onClick={onOpenProfile}
              className="ml-1 cursor-pointer font-semibold text-[#4DA2FF] hover:text-sky-300 hover:underline"
            >
              Profile
            </button>
          </div>
        ) : (
          activeGamesCount > 0 && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-400 tabular-nums">
              <span>Guest Mode (Local)</span>
              <span aria-hidden="true">·</span>
              <span>
                Best:{' '}
                <strong className="font-mono text-slate-100">
                  {activeBest} / 1,000
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Rounds:{' '}
                <strong className="font-mono text-slate-100">
                  {activeGamesCount}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Avg:{' '}
                <strong className="font-mono text-slate-100">
                  {activeAverage}
                </strong>
              </span>
            </div>
          )
        )}
      </section>

      {/* Bottom Utility Navigation Strip */}
      <section className="relative z-10 border-t border-white/[0.07] bg-[#060C1A]/95">
        <div className="mx-auto grid max-w-6xl grid-cols-2 lg:grid-cols-5 divide-x divide-y lg:divide-y-0 divide-white/[0.06]">
          <button
            type="button"
            onClick={() => onNavigate('HOW_TO_PLAY')}
            className="flex cursor-pointer items-center gap-3 px-4 py-4 text-left hover:bg-[#0B152A] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4DA2FF]"
          >
            <BookOpen className="h-5 w-5 shrink-0 text-[#4DA2FF]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-100 truncate">
                How to Play
              </div>
              <div className="text-xs text-slate-400 truncate">
                5-second rules
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('LEADERBOARD')}
            className="flex cursor-pointer items-center gap-3 px-4 py-4 text-left hover:bg-[#0B152A] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4DA2FF]"
          >
            <Trophy className="h-5 w-5 shrink-0 text-[#4DA2FF]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-100 truncate">
                Leaderboard
              </div>
              <div className="text-xs text-slate-400 truncate">
                All-time &amp; Weekly
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('CHALLENGES')}
            className="flex cursor-pointer items-center gap-3 px-4 py-4 text-left hover:bg-[#0B152A] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4DA2FF]"
          >
            <Swords className="h-5 w-5 shrink-0 text-[#4DA2FF]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-100 truncate">
                Challenges
              </div>
              <div className="text-xs text-slate-400 truncate">
                1v1 friend match
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate(player ? 'PROFILE' : 'HISTORY')}
            className="flex cursor-pointer items-center gap-3 px-4 py-4 text-left hover:bg-[#0B152A] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4DA2FF]"
          >
            <History className="h-5 w-5 shrink-0 text-[#4DA2FF]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-100 truncate">
                {player ? 'Player Profile' : 'My Results'}
              </div>
              <div className="text-xs text-slate-400 truncate">
                {activeGamesCount > 0
                  ? `${activeGamesCount} ${player ? 'saved' : 'local'} ${activeGamesCount === 1 ? 'round' : 'rounds'}`
                  : player
                    ? 'Ranks & stats'
                    : 'Local guest history'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('ABOUT')}
            className="col-span-2 lg:col-span-1 flex cursor-pointer items-center gap-3 px-4 py-4 text-left hover:bg-[#0B152A] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4DA2FF]"
          >
            <Info className="h-5 w-5 shrink-0 text-[#4DA2FF]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-100 truncate">
                About
              </div>
              <div className="text-xs text-slate-400 truncate">
                Platform &amp; rules
              </div>
            </div>
          </button>
        </div>
      </section>
    </main>
  );
}
