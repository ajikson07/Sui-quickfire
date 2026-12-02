import { AlertTriangle, ArrowUpRight, History, Loader2, X } from 'lucide-react';
import type { StoredGameSummary } from '../types/game';

interface GuestMigrationModalProps {
  pendingRounds: StoredGameSummary[];
  discordDisplayName: string;
  isMigrating: boolean;
  errorMessage: string | null;
  onMigrate: () => void;
  onSkip: () => void;
}

export function GuestMigrationModal({
  pendingRounds,
  discordDisplayName,
  isMigrating,
  errorMessage,
  onMigrate,
  onSkip,
}: GuestMigrationModalProps) {
  const count = pendingRounds.length;
  const bestScore = pendingRounds.reduce(
    (max, item) => Math.max(max, item.score),
    0,
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="migration-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div className="relative w-full max-w-lg rounded-3xl border border-white/[0.1] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-7 shadow-[0_24px_80px_rgba(0,0,0,0.7)]">
        <button
          type="button"
          onClick={onSkip}
          disabled={isMigrating}
          aria-label="Skip migration for now"
          className="absolute right-4 top-4 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-white/[0.08] bg-[#040812] text-slate-400 hover:text-slate-100 transition-colors disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-[#4DA2FF]">
          <History className="h-4 w-4 shrink-0" />
          <span>LOCAL GUEST HISTORY DETECTED</span>
        </div>

        <h2
          id="migration-modal-title"
          className="mt-2 font-display text-2xl font-extrabold text-slate-50"
        >
          Link {count} local {count === 1 ? 'round' : 'rounds'} to {discordDisplayName}?
        </h2>

        <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
          We found {count} completed guest {count === 1 ? 'round' : 'rounds'} saved on this device (highest score{' '}
          <span className="font-mono font-bold text-slate-100">
            {bestScore} / 1,000
          </span>
          ). Would you like to associate them with your Discord-linked player account?
        </p>

        <div className="mt-4 rounded-2xl border border-amber-400/25 bg-amber-500/10 p-3.5 text-xs text-amber-200/90 leading-relaxed flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
          <div>
            Original dates and scores are preserved without duplication. Migrated guest rounds are marked as{' '}
            <strong className="font-semibold text-amber-100">
              Historical (Unverified)
            </strong>{' '}
            so future competitive leaderboards only rank server-verified authenticated rounds.
          </div>
        </div>

        {errorMessage && (
          <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            {errorMessage}
          </div>
        )}

        <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            type="button"
            disabled={isMigrating}
            onClick={onMigrate}
            className="inline-flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-sm font-extrabold text-[#040812] hover:brightness-110 transition-all disabled:opacity-60"
          >
            {isMigrating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Migrating Records...</span>
              </>
            ) : (
              <>
                <span>Migrate {count} {count === 1 ? 'Round' : 'Rounds'}</span>
                <ArrowUpRight className="h-4 w-4" />
              </>
            )}
          </button>

          <button
            type="button"
            disabled={isMigrating}
            onClick={onSkip}
            className="inline-flex h-11 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-[#040812] px-5 text-sm font-semibold text-slate-300 hover:border-white/[0.2] hover:text-slate-100 transition-colors disabled:opacity-50"
          >
            Keep Local Only
          </button>
        </div>
      </div>
    </div>
  );
}
