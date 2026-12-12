import { CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { shortenSuiAddress } from '../sui/constants';
import type { PlayerProfile, ZkLoginSessionState } from '../types/game';
import { DiscordMark } from './DiscordMark';
import { SuiLogo } from './SuiLogo';

interface DiscordEntryGateProps {
  zkLogin: ZkLoginSessionState;
  player: PlayerProfile | null;
  isConnectingZkLogin: boolean;
  isConnectingDiscord: boolean;
  notice?: string | null;
  onConnectZkLogin: () => void;
  onConnectDiscord: () => void;
}

export function DiscordEntryGate({
  zkLogin,
  player,
  isConnectingZkLogin,
  isConnectingDiscord,
  notice = null,
  onConnectZkLogin,
  onConnectDiscord,
}: DiscordEntryGateProps) {
  const zkConnected = Boolean(zkLogin.authenticated && zkLogin.suiAddress);
  const discordConnected = Boolean(player?.discordLinked && player?.discordUserId);

  if (zkConnected && discordConnected) {
    return null;
  }

  return (
    <section
      aria-label="Discord entry verification"
      className="mx-auto w-full max-w-6xl px-4 pt-5 sm:px-6"
    >
      <div className="rounded-2xl border border-[#5865F2]/40 bg-[#081226]/95 p-4 sm:p-5 shadow-[0_18px_48px_rgba(0,0,0,0.45)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#A5B4FC]">
              <DiscordMark size={14} />
              <span>Discord Server Entry · Both Accounts Required</span>
            </div>
            <h2 className="mt-1 font-display text-lg sm:text-xl font-bold text-slate-50">
              Complete zkLogin &amp; Discord Setup to Continue
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm text-slate-300">
              Because you entered from Discord, connect both your zkLogin Sui account and your Discord account before playing or joining challenges.
            </p>
          </div>
        </div>

        {notice && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-200"
          >
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />
            <span>{notice}</span>
          </div>
        )}

        <div className="divide-y divide-white/[0.08] rounded-xl border border-white/[0.08] bg-[#040915]/90">
          {/* Step 1: zkLogin */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold ${
                  zkConnected
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-[#4DA2FF]/20 text-[#60B4FF]'
                }`}
              >
                {zkConnected ? <CheckCircle2 className="h-4 w-4" /> : '1'}
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-100">
                  Sign in with zkLogin
                </div>
                <div className="text-xs text-slate-400 font-mono truncate">
                  {zkConnected && zkLogin.suiAddress
                    ? `Connected · ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`
                    : 'Primary Sui account for verified scores and duels'}
                </div>
              </div>
            </div>

            {zkConnected ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 shrink-0">
                <CheckCircle2 className="h-4 w-4" />
                <span>Connected</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={isConnectingZkLogin}
                onClick={onConnectZkLogin}
                className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
              >
                {isConnectingZkLogin ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <SuiLogo size={14} color="#030712" />
                )}
                <span>Continue with zkLogin</span>
              </button>
            )}
          </div>

          {/* Step 2: Discord */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold ${
                  discordConnected
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : zkConnected
                      ? 'bg-[#5865F2]/25 text-[#A5B4FC]'
                      : 'bg-white/[0.06] text-slate-500'
                }`}
              >
                {discordConnected ? <CheckCircle2 className="h-4 w-4" /> : '2'}
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-100">
                  Connect your Discord
                </div>
                <div className="text-xs text-slate-400 truncate">
                  {discordConnected
                    ? player?.discordUsername
                      ? `Connected · @${player.discordUsername}`
                      : `Connected · ${player?.effectiveDisplayName}`
                    : zkConnected
                      ? 'Link your Discord handle to your zkLogin account'
                      : 'Complete Step 1 (zkLogin) first'}
                </div>
              </div>
            </div>

            {discordConnected ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 shrink-0">
                <CheckCircle2 className="h-4 w-4" />
                <span>Connected</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={!zkConnected || isConnectingDiscord}
                onClick={onConnectDiscord}
                className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-4 text-xs font-bold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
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
      </div>
    </section>
  );
}
