import { ArrowUpRight, History, Loader2, X } from 'lucide-react';
import type { StoredGameSummary } from '../types/game';
import { AlertBanner, ModalShell } from './ui/QuickfireUI';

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
    <ModalShell titleId="migration-modal-title" maxWidthClassName="max-w-lg">
      <button
        type="button"
        onClick={onSkip}
        disabled={isMigrating}
        aria-label="Skip migration for now"
        className="absolute right-4 top-4 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-[#040915] text-slate-400 hover:border-white/25 hover:text-white transition-colors disabled:opacity-50"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-[#60B4FF]">
        <History className="h-4 w-4 shrink-0" />
        <span>LOCAL GUEST HISTORY DETECTED</span>
      </div>

      <h2
        id="migration-modal-title"
        className="mt-2 font-display text-2xl font-extrabold text-slate-50 pr-8 text-balance"
      >
        Link {count} local {count === 1 ? 'round' : 'rounds'} to {discordDisplayName}?
      </h2>

      <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
        We found {count} completed guest {count === 1 ? 'round' : 'rounds'} saved on this device (highest score{' '}
        <span className="font-mono font-bold text-slate-100 tabular-nums">
          {bestScore} / 1,000
        </span>
        ). Would you like to associate them with your connected player account?
      </p>

      <AlertBanner tone="warning" className="mt-4">
        Original dates and scores are preserved. Migrated guest rounds are marked as historical so leaderboards stay fair.
      </AlertBanner>

      {errorMessage && (
        <AlertBanner tone="error" className="mt-4">
          {errorMessage}
        </AlertBanner>
      )}

      <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <button
          type="button"
          disabled={isMigrating}
          onClick={onMigrate}
          className="inline-flex min-h-[46px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-sm font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 transition-all disabled:opacity-60 whitespace-nowrap"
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
          className="inline-flex min-h-[46px] cursor-pointer items-center justify-center rounded-xl border border-white/[0.12] bg-[#040915] px-5 text-sm font-semibold text-slate-200 hover:border-white/[0.25] hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          Keep Local Only
        </button>
      </div>
    </ModalShell>
  );
}
