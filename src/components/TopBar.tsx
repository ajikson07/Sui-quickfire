import { useState } from 'react';
import { Loader2, LogOut, Menu, Volume2, VolumeX, X } from 'lucide-react';
import type { GameView, PlayerProfile } from '../types/game';
import { BrandMark } from './BrandMark';
import { DiscordMark } from './DiscordMark';
import { PlayerAvatar } from './PlayerAvatar';

interface TopBarProps {
  currentView: GameView;
  player: PlayerProfile | null;
  isConnectingDiscord: boolean;
  onNavigate: (view: GameView) => void;
  onStartGame: () => void;
  onConnectDiscord: () => void;
  onLogout: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
}

const NAV_ITEMS: { view: GameView; label: string }[] = [
  { view: 'HOW_TO_PLAY', label: 'How to Play' },
  { view: 'LEADERBOARD', label: 'Leaderboard' },
  { view: 'CHALLENGES', label: 'Challenges' },
  { view: 'HISTORY', label: 'My Results' },
  { view: 'ABOUT', label: 'About' },
];

export function TopBar({
  currentView,
  player,
  isConnectingDiscord,
  onNavigate,
  onStartGame,
  onConnectDiscord,
  onLogout,
  isMuted,
  onToggleMute,
}: TopBarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleNav = (view: GameView) => {
    setMobileMenuOpen(false);
    onNavigate(view);
  };

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#040812]/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 sm:h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        {/* Zone 1: Brand wordmark */}
        <button
          type="button"
          onClick={() => handleNav('HOME')}
          className="cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF] rounded-lg py-1 shrink-0"
          aria-label="SUI QUICKFIRE Home"
        >
          <BrandMark size="sm" />
        </button>

        {/* Zone 2: Desktop single-line nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const active = currentView === item.view;
            return (
              <button
                key={item.view}
                type="button"
                onClick={() => handleNav(item.view)}
                className={`cursor-pointer whitespace-nowrap shrink-0 py-1.5 transition-colors border-b-2 ${
                  active
                    ? 'border-[#4DA2FF] text-slate-50'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF] rounded-sm`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Identity, sound toggle & primary action */}
        <div className="flex items-center gap-2 shrink-0">
          {player ? (
            <button
              type="button"
              onClick={() => handleNav('PROFILE')}
              aria-label={`Open profile for ${player.effectiveDisplayName}`}
              className={`hidden sm:inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border px-2.5 pr-3 text-xs font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF] ${
                currentView === 'PROFILE'
                  ? 'border-[#4DA2FF] bg-[#0F1B33] text-slate-50'
                  : 'border-white/[0.1] bg-[#0B1324] text-slate-100 hover:border-[#4DA2FF]/50'
              }`}
            >
              <PlayerAvatar
                displayName={player.effectiveDisplayName}
                discordAvatarUrl={player.discordAvatarUrl}
                preset={player.customAvatarPreset}
                size="sm"
              />
              <span className="max-w-[116px] truncate">
                {player.effectiveDisplayName}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isConnectingDiscord}
              onClick={onConnectDiscord}
              className="hidden sm:inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/15 px-3.5 text-xs font-bold text-[#A5B4FC] hover:bg-[#5865F2]/25 hover:text-white transition-colors whitespace-nowrap disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5865F2]"
            >
              {isConnectingDiscord ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <DiscordMark size={15} />
              )}
              <span>Connect Discord</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Unmute sound effects' : 'Mute sound effects'}
            title={isMuted ? 'Unmute sound effects' : 'Mute sound effects'}
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-white/[0.08] bg-[#0B1324] text-slate-300 hover:border-[#4DA2FF]/40 hover:text-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            {isMuted ? (
              <VolumeX className="h-4 w-4" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>

          {currentView !== 'HOME' && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onStartGame();
              }}
              className="hidden lg:inline-flex h-10 cursor-pointer items-center justify-center rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-bold tracking-wide text-[#040812] shadow-[0_0_20px_rgba(77,162,255,0.25)] hover:brightness-110 transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
            >
              START QUICKFIRE
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            className="inline-flex md:hidden h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-white/[0.08] bg-[#0B1324] text-slate-200 hover:border-[#4DA2FF]/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            {mobileMenuOpen ? (
              <X className="h-5 w-5" />
            ) : (
              <Menu className="h-5 w-5" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile navigation drawer */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-white/[0.07] bg-[#070D1B] px-4 py-3 flex flex-col gap-1.5"
        >
          {/* Mobile Identity Block */}
          {player ? (
            <div className="mb-1 flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0B1324] px-3 py-2.5">
              <button
                type="button"
                onClick={() => handleNav('PROFILE')}
                className="flex flex-1 items-center gap-2.5 text-left min-w-0"
              >
                <PlayerAvatar
                  displayName={player.effectiveDisplayName}
                  discordAvatarUrl={player.discordAvatarUrl}
                  preset={player.customAvatarPreset}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-100 truncate">
                    {player.effectiveDisplayName}
                  </div>
                  <div className="text-xs text-slate-400 truncate">
                    @{player.discordUsername} · View Profile
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onLogout();
                }}
                aria-label="Disconnect Discord"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] text-slate-400 hover:text-rose-300"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isConnectingDiscord}
              onClick={() => {
                setMobileMenuOpen(false);
                onConnectDiscord();
              }}
              className="mb-1 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/20 text-sm font-bold text-[#C7D2FE]"
            >
              {isConnectingDiscord ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <DiscordMark size={16} />
              )}
              <span>Connect Discord</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleNav('HOME')}
            className={`w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
              currentView === 'HOME'
                ? 'bg-[#0F1B33] text-[#4DA2FF]'
                : 'text-slate-300 hover:bg-[#0B1324]'
            }`}
          >
            Home
          </button>
          {NAV_ITEMS.map((item) => {
            const active = currentView === item.view;
            return (
              <button
                key={item.view}
                type="button"
                onClick={() => handleNav(item.view)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? 'bg-[#0F1B33] text-[#4DA2FF]'
                    : 'text-slate-300 hover:bg-[#0B1324]'
                }`}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onStartGame();
            }}
            className="mt-2 w-full h-11 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] text-sm font-bold tracking-wide text-[#040812] hover:brightness-110 transition-all"
          >
            START QUICKFIRE
          </button>
        </nav>
      )}
    </header>
  );
}
