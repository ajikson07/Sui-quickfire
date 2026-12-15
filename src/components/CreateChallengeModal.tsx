import { useState } from 'react';
import { Calendar, Clock, Loader2, Swords, X } from 'lucide-react';
import {
  CHALLENGE_GRACE_WINDOW_MS,
  formatWindowRange,
} from '../utils/challengeSchedule';
import { SuiLogo } from './SuiLogo';
import { AlertBanner, ModalShell } from './ui/QuickfireUI';

interface CreateChallengeModalProps {
  mode: 'onchain' | 'friend';
  isSubmitting: boolean;
  errorMessage: string | null;
  onConfirm: (scheduledAtIso: string | null) => Promise<void> | void;
  onClose: () => void;
}

function toLocalDateTimeInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getDefaultScheduledInput(): string {
  const target = new Date(Date.now() + 60 * 60 * 1000);
  target.setSeconds(0, 0);
  const mins = target.getMinutes();
  const rounded = Math.ceil(mins / 15) * 15;
  target.setMinutes(rounded);
  return toLocalDateTimeInput(target.getTime());
}

function buildPresetDate(preset: '15m' | '1h' | 'tonight' | 'tomorrow'): string {
  const now = new Date();
  if (preset === '15m') {
    return toLocalDateTimeInput(now.getTime() + 15 * 60 * 1000);
  }
  if (preset === '1h') {
    return toLocalDateTimeInput(now.getTime() + 60 * 60 * 1000);
  }
  const target = new Date(now);
  target.setHours(20, 0, 0, 0);
  if (preset === 'tonight') {
    if (target.getTime() <= now.getTime() + 10 * 60 * 1000) {
      target.setDate(target.getDate() + 1);
    }
    return toLocalDateTimeInput(target.getTime());
  }
  target.setDate(target.getDate() + 1);
  return toLocalDateTimeInput(target.getTime());
}

export function CreateChallengeModal({
  mode,
  isSubmitting,
  errorMessage,
  onConfirm,
  onClose,
}: CreateChallengeModalProps) {
  const [timing, setTiming] = useState<'anytime' | 'scheduled'>('anytime');
  const [dateTimeInput, setDateTimeInput] = useState<string>(() =>
    getDefaultScheduledInput(),
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const parsedStartMs = dateTimeInput ? Date.parse(dateTimeInput) : NaN;
  const hasValidStart = Number.isFinite(parsedStartMs);
  const previewRange = hasValidStart
    ? formatWindowRange(
        parsedStartMs,
        parsedStartMs + CHALLENGE_GRACE_WINDOW_MS,
      )
    : null;

  const handleSubmit = async () => {
    setLocalError(null);
    if (timing === 'anytime') {
      await onConfirm(null);
      return;
    }
    if (!dateTimeInput.trim()) {
      setLocalError('Pick a date and start time for your scheduled match.');
      return;
    }
    const ms = Date.parse(dateTimeInput);
    if (!Number.isFinite(ms)) {
      setLocalError('Please enter a valid date and time.');
      return;
    }
    const now = Date.now();
    if (ms < now + 60 * 1000) {
      setLocalError('Match start time must be at least 1 minute in the future.');
      return;
    }
    if (ms > now + 14 * 24 * 60 * 60 * 1000) {
      setLocalError('Match start time must be within the next 14 days.');
      return;
    }
    await onConfirm(new Date(ms).toISOString());
  };

  const displayError = localError || errorMessage;

  return (
    <ModalShell
      titleId="create-challenge-modal-title"
      maxWidthClassName="max-w-md"
    >
      <div className="p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#60B4FF]">
              {mode === 'onchain' ? (
                <SuiLogo size={13} color="#4DA2FF" />
              ) : (
                <Swords className="h-3.5 w-3.5" />
              )}
              <span>
                {mode === 'onchain' ? 'On-Chain 1v1 Duel' : 'Friend Match'}
              </span>
            </div>
            <h2
              id="create-challenge-modal-title"
              className="mt-1 font-display text-xl font-extrabold text-slate-50"
            >
              Set Match Timing
            </h2>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-[#040915] text-slate-400 hover:text-white disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              setLocalError(null);
              setTiming('anytime');
            }}
            className={`cursor-pointer rounded-2xl border p-3.5 text-left transition-all ${
              timing === 'anytime'
                ? 'border-[#4DA2FF]/70 bg-[#4DA2FF]/15 text-slate-50 shadow-[0_0_0_1px_rgba(77,162,255,0.25)]'
                : 'border-white/[0.08] bg-[#040915] text-slate-300 hover:border-white/20'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              <Clock className="h-3.5 w-3.5 text-[#4DA2FF]" />
              <span>Play Anytime</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400 leading-snug">
              Open immediately once shared.
            </p>
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              setLocalError(null);
              setTiming('scheduled');
            }}
            className={`cursor-pointer rounded-2xl border p-3.5 text-left transition-all ${
              timing === 'scheduled'
                ? 'border-[#4DA2FF]/70 bg-[#4DA2FF]/15 text-slate-50 shadow-[0_0_0_1px_rgba(77,162,255,0.25)]'
                : 'border-white/[0.08] bg-[#040915] text-slate-300 hover:border-white/20'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              <Calendar className="h-3.5 w-3.5 text-[#4DA2FF]" />
              <span>Schedule Time</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400 leading-snug">
              1-hour play window.
            </p>
          </button>
        </div>

        {timing === 'scheduled' && (
          <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/90 p-4 space-y-3.5">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Quick Pick
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {[
                  { id: '15m' as const, label: 'In 15m' },
                  { id: '1h' as const, label: 'In 1 hr' },
                  { id: 'tonight' as const, label: '8:00 PM' },
                  { id: 'tomorrow' as const, label: 'Tmrw 8 PM' },
                ].map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      setLocalError(null);
                      setDateTimeInput(buildPresetDate(preset.id));
                    }}
                    className="cursor-pointer rounded-lg border border-white/[0.1] bg-[#081226] px-2 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-[#4DA2FF]/50 hover:text-white transition-colors"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="modal-challenge-datetime"
                className="block text-xs font-semibold text-slate-300"
              >
                Match Start Date &amp; Time
              </label>
              <input
                id="modal-challenge-datetime"
                type="datetime-local"
                value={dateTimeInput}
                disabled={isSubmitting}
                onChange={(e) => {
                  setLocalError(null);
                  setDateTimeInput(e.target.value);
                }}
                className="w-full rounded-xl border border-white/[0.12] bg-[#081226] px-3.5 py-2.5 text-sm text-slate-100 focus:border-[#4DA2FF] focus:outline-none"
              />
            </div>

            {previewRange && (
              <div className="rounded-xl border border-[#4DA2FF]/25 bg-[#4DA2FF]/10 px-3 py-2 text-xs text-sky-100">
                <div className="font-semibold">
                  1-Hour Play Window: {previewRange}
                </div>
                <p className="mt-1 text-[11px] text-sky-200/80 leading-relaxed">
                  Your opponent can accept anytime beforehand. Play unlocks at
                  start time and closes 1 hour later—no-shows forfeit
                  automatically.
                </p>
              </div>
            )}
          </div>
        )}

        {displayError && <AlertBanner tone="error">{displayError}</AlertBanner>}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-[#040915] px-4 text-xs font-semibold text-slate-300 hover:border-white/25 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => void handleSubmit()}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-xs font-extrabold text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : mode === 'onchain' ? (
              <SuiLogo size={14} color="#030712" />
            ) : (
              <Swords className="h-4 w-4" />
            )}
            <span>
              {isSubmitting
                ? 'Creating...'
                : timing === 'scheduled'
                  ? 'Create Scheduled Challenge'
                  : 'Create Challenge'}
            </span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
