import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  History,
  Home,
  Loader2,
  LogOut,
  Menu,
  ShieldCheck,
  Swords,
  Trophy,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { shortenSuiAddress } from '../sui/constants';
import type {
  GameView,
  OnChainPlayerProfile,
  PlayerProfile,
  ZkLoginSessionState,
} from '../types/game';
import { BrandMark } from './BrandMark';
import { DiscordMark } from './DiscordMark';
import { PlayerAvatar } from './PlayerAvatar';
import type { ProfileTab } from './ProfileScreen';
import { SuiLogo } from './SuiLogo';

interface TopBarProps {
  currentView: GameView;
  activeProfileTab?: ProfileTab;
  player: PlayerProfile | null;
  zkLogin: ZkLoginSessionState;
  onChainProfile?: OnChainPlayerProfile | null;
  isConnectingDiscord: boolean;
  isConnectingZkLogin: boolean;
  onNavigate: (view: GameView) => void;
  onStartGame: () => void;
  onConnectDiscord: () => void;
  onConnectZkLogin: () => void;
  onLogout: () => void;
  onLogoutZkLogin: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
}

export function TopBar({
  currentView,
  activeProfileTab = 'overview',
  player,
  zkLogin,
  onChainProfile = null,
  isConnectingDiscord,
  isConnectingZkLogin,
  onNavigate,
  onStartGame,
  onConnectDiscord,
  onConnectZkLogin,
  onLogout,
  onLogoutZkLogin,
  isMuted,
  onToggleMute,
}: TopBarProps) {
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [accountMenuOpen]);

  const handleNav = (view: GameView) => {
    setAccountMenuOpen(false);
    setMobileMoreOpen(false);
    onNavigate(view);
  };

  const isSignedIn = Boolean(player || (zkLogin.authenticated && zkLogin.suiAddress));

  const onChainCustomName =
    onChainProfile?.displayName?.trim() &&
    onChainProfile.displayName.trim().toLowerCase() !== 'sui player'
      ? onChainProfile.displayName.trim()
      : null;

  const resolvedDisplayName =
    player?.effectiveDisplayName ??
    onChainCustomName ??
    (zkLogin.authenticated && zkLogin.suiAddress
      ? `Sui ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`
      : null);

  const resolvedPreset =
    player?.customAvatarPreset ?? onChainProfile?.avatarPreset ?? 'sui_droplet';

  const triggerLabel = resolvedDisplayName ?? 'Sign In';

  return (
    <>
      <header className="relative md:sticky md:top-0 z-30 border-b border-white/[0.08] bg-[#030712] md:bg-[#030712]/90 md:backdrop-blur-md">
        <div className="mx-auto flex h-14 md:h-16 max-w-6xl items-center justify-between gap-4 md:gap-8 px-4 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => handleNav('HOME')}
            className="cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF] rounded-lg py-1 shrink-0 whitespace-nowrap"
            aria-label="SUI QUICKFIRE Home"
          >
            <BrandMark size="sm" />
          </button>

          {/* Zone 2: Clean Desktop Text Navigation */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 lg:gap-7 text-sm font-medium"
          >
            {(
              [
                { view: 'LEADERBOARD' as GameView, label: 'Leaderboard' },
                { view: 'CHALLENGES' as GameView, label: 'Challenges' },
                {
                  view: 'HISTORY' as GameView,
                  label: isSignedIn ? 'History' : 'My Results',
                },
                { view: 'HOW_TO_PLAY' as GameView, label: 'Rules & Info' },
              ] as const
            ).map((item) => {
              const active =
                item.view === 'HISTORY'
                  ? currentView === 'HISTORY' ||
                    (currentView === 'PROFILE' && activeProfileTab === 'history')
                  : item.view === 'HOW_TO_PLAY'
                    ? currentView === 'HOW_TO_PLAY' || currentView === 'ABOUT'
                    : currentView === item.view;
              return (
                <button
                  key={item.view}
                  type="button"
                  onClick={() => handleNav(item.view)}
                  className={`cursor-pointer whitespace-nowrap shrink-0 py-1.5 transition-colors border-b-2 ${
                    active
                      ? 'border-[#4DA2FF] text-slate-50 font-semibold'
                      : 'border-transparent text-slate-400 hover:text-slate-100'
                  } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF] rounded-sm`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Cohesive Identity / Action Control */}
          <div className="flex items-center gap-2 shrink-0" ref={menuRef}>
            <div className="relative">
              <button
                type="button"
                onClick={() => setAccountMenuOpen((prev) => !prev)}
                aria-expanded={accountMenuOpen}
                aria-haspopup="menu"
                className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF] ${
                  isSignedIn
                    ? currentView === 'PROFILE'
                      ? 'border-[#4DA2FF]/65 bg-[#0E1E3C] text-slate-50'
                      : 'border-white/[0.12] bg-[#091326] text-slate-100 hover:border-[#4DA2FF]/50'
                    : 'border-[#4DA2FF]/45 bg-[#4DA2FF]/12 text-[#7CC0FF] hover:bg-[#4DA2FF]/22 hover:text-white'
                }`}
              >
                {isSignedIn && resolvedDisplayName ? (
                  <PlayerAvatar
                    displayName={resolvedDisplayName}
                    discordAvatarUrl={player?.discordAvatarUrl ?? null}
                    avatarUrl={player?.avatarUrl ?? null}
                    preset={resolvedPreset}
                    size="sm"
                  />
                ) : (
                  <User className="h-3.5 w-3.5 text-[#4DA2FF]" />
                )}
                <span
                  className={`max-w-[132px] truncate ${
                    !player && !onChainCustomName && zkLogin.authenticated
                      ? 'font-mono'
                      : ''
                  }`}
                >
                  {triggerLabel}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-150 ${
                    accountMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {accountMenuOpen && (
                <div
                  role="menu"
                  aria-label="Account and preferences"
                  className="qf-animate-enter absolute right-0 mt-2 w-72 rounded-2xl border border-white/[0.12] bg-[#081226] p-3 shadow-[0_24px_60px_rgba(0,0,0,0.75)] z-50 space-y-2.5"
                >
                  {/* zkLogin Identity Row */}
                  {zkLogin.authenticated && zkLogin.suiAddress ? (
                    <div className="rounded-xl border border-[#4DA2FF]/30 bg-[#040915] px-3 py-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleNav('PROFILE')}
                        className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <PlayerAvatar
                          displayName={
                            resolvedDisplayName ??
                            shortenSuiAddress(zkLogin.suiAddress, 4, 8)
                          }
                          discordAvatarUrl={player?.discordAvatarUrl ?? null}
                          avatarUrl={player?.avatarUrl ?? null}
                          preset={resolvedPreset}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100 truncate">
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#4DA2FF]" />
                            <span className="truncate">
                              {resolvedDisplayName ??
                                shortenSuiAddress(zkLogin.suiAddress, 4, 8)}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 truncate">
                            {shortenSuiAddress(zkLogin.suiAddress, 4, 8)}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onLogoutZkLogin();
                        }}
                        aria-label="Sign out Sui account"
                        title="Sign out"
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/[0.08] text-slate-400 hover:border-rose-500/40 hover:text-rose-300 transition-colors"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isConnectingZkLogin}
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onConnectZkLogin();
                      }}
                      className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-3.5 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                    >
                      {isConnectingZkLogin ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <SuiLogo size={14} color="#030712" />
                      )}
                      <span>Continue with zkLogin</span>
                    </button>
                  )}

                  {/* Discord Identity Add-On */}
                  {player && player.discordLinked ? (
                    <div className="rounded-xl border border-white/[0.08] bg-[#040915] px-3 py-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleNav('PROFILE')}
                        className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <PlayerAvatar
                          displayName={player.effectiveDisplayName}
                          discordAvatarUrl={player.discordAvatarUrl}
                          avatarUrl={player.avatarUrl}
                          preset={player.customAvatarPreset}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-100 truncate">
                            {player.effectiveDisplayName}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {player.discordUsername
                              ? `@${player.discordUsername} · Discord`
                              : 'Discord Linked'}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onLogout();
                        }}
                        aria-label="Disconnect Discord"
                        title="Disconnect Discord"
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/[0.08] text-slate-400 hover:border-rose-500/40 hover:text-rose-300 transition-colors"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : zkLogin.authenticated && zkLogin.suiAddress ? (
                    <button
                      type="button"
                      disabled={isConnectingDiscord}
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onConnectDiscord();
                      }}
                      className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/18 px-3.5 text-xs font-bold text-[#C7D2FE] hover:bg-[#5865F2]/28 hover:text-white disabled:opacity-60 whitespace-nowrap"
                    >
                      {isConnectingDiscord ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <DiscordMark size={15} />
                      )}
                      <span>Connect Discord (Optional)</span>
                    </button>
                  ) : (
                    <p className="px-1 text-[11px] leading-snug text-slate-400">
                      Sign in with zkLogin first. You can optionally link Discord afterward.
                    </p>
                  )}

                  <div className="border-t border-white/[0.08] pt-2 space-y-1">
                    {isSignedIn && (
                      <button
                        type="button"
                        onClick={() => handleNav('PROFILE')}
                        className="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/[0.05] transition-colors"
                      >
                        <span>Open Player Profile</span>
                        <User className="h-3.5 w-3.5 text-[#4DA2FF]" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={onToggleMute}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/[0.05] transition-colors"
                    >
                      <span>{isMuted ? 'Sound Effects: Off' : 'Sound Effects: On'}</span>
                      {isMuted ? (
                        <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-[#4DA2FF]" />
                      )}
                    </button>

                    {currentView !== 'HOME' && (
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onStartGame();
                        }}
                        className="mt-1 flex h-9 w-full cursor-pointer items-center justify-center rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] text-xs font-extrabold text-[#030712] hover:brightness-110 transition-all"
                      >
                        Start Quickfire Round
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Mobile secondary rules/about drawer toggle */}
            <button
              type="button"
              onClick={() => setMobileMoreOpen((prev) => !prev)}
              aria-expanded={mobileMoreOpen}
              aria-label={mobileMoreOpen ? 'Close navigation menu' : 'Open rules and info menu'}
              className="inline-flex md:hidden h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-[#091326] text-slate-200 hover:border-[#4DA2FF]/45 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
            >
              {mobileMoreOpen ? (
                <X className="h-4.5 w-4.5" />
              ) : (
                <Menu className="h-4.5 w-4.5" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile secondary menu for Rules & Sound */}
        {mobileMoreOpen && (
          <nav
            aria-label="Secondary mobile navigation"
            className="md:hidden border-t border-white/[0.08] bg-[#060D1C] px-4 py-3 space-y-1.5"
          >
            <button
              type="button"
              onClick={() => handleNav('HOW_TO_PLAY')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                currentView === 'HOW_TO_PLAY' || currentView === 'ABOUT'
                  ? 'bg-[#0F1E3D] text-[#4DA2FF]'
                  : 'text-slate-200 hover:bg-white/[0.04]'
              }`}
            >
              <BookOpen className="h-4 w-4 text-[#4DA2FF]" />
              <span>Rules &amp; Info</span>
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-slate-200 hover:bg-white/[0.04]"
            >
              <span className="flex items-center gap-2.5">
                {isMuted ? (
                  <VolumeX className="h-4 w-4 text-slate-400" />
                ) : (
                  <Volume2 className="h-4 w-4 text-[#4DA2FF]" />
                )}
                <span>{isMuted ? 'Sound Effects: Off' : 'Sound Effects: On'}</span>
              </span>
            </button>
          </nav>
        )}
      </header>

      {/* Fixed Thumb-Zone Bottom Navigation Bar on Mobile (<= 8% viewport height) */}
      <nav
        aria-label="Mobile thumb navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-white/[0.1] bg-[#040915] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-14 items-center">
          {(
            [
              { view: 'HOME' as GameView, label: 'Play', Icon: Home },
              { view: 'LEADERBOARD' as GameView, label: 'Ranks', Icon: Trophy },
              { view: 'CHALLENGES' as GameView, label: 'Duels', Icon: Swords },
              {
                view: (isSignedIn ? 'PROFILE' : 'HISTORY') as GameView,
                label: isSignedIn ? 'Profile' : 'Results',
                Icon: isSignedIn ? User : History,
              },
              { view: 'HOW_TO_PLAY' as GameView, label: 'Rules', Icon: BookOpen },
            ] as const
          ).map(({ view, label, Icon }) => {
            const active =
              currentView === view ||
              (view === 'HOME' && currentView === 'RESULTS') ||
              (view === 'PROFILE' && currentView === 'HISTORY') ||
              (view === 'HOW_TO_PLAY' && currentView === 'ABOUT');
            return (
              <button
                key={label}
                type="button"
                onClick={() => handleNav(view)}
                className={`flex h-full min-w-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 transition-colors ${
                  active ? 'text-[#4DA2FF]' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={active ? 2.4 : 1.9} />
                <span className="text-[10px] font-semibold tracking-tight">
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
