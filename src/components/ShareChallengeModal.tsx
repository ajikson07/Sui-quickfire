import { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  MessageCircle,
  Send,
  Share2,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import type {
  ChallengePosterFormat,
  RenderedChallengePoster,
  RenderChallengePosterParams,
} from '../utils/challengeGraphics';
import {
  buildChallengeDiscordPost,
  buildChallengeShareText,
  buildChallengeTelegramShareUrl,
  buildChallengeWhatsAppShareUrl,
  buildChallengeXShareUrl,
  formatScheduledDateTime,
  renderChallengePosterPng,
} from '../utils/challengeGraphics';
import { canNativeShareImageFile, shareResultImageFile } from '../utils/share';
import { DiscordMark } from './DiscordMark';
import { AlertBanner, ModalShell, SegmentedTabs } from './ui/QuickfireUI';

interface ShareChallengeModalProps {
  posterParams: Omit<RenderChallengePosterParams, 'format'>;
  canEditSchedule?: boolean;
  onSaveSchedule?: (scheduledAtIso: string | null) => Promise<void>;
  onClose: () => void;
}

function isoToLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ShareChallengeModal({
  posterParams,
  canEditSchedule = false,
  onSaveSchedule,
  onClose,
}: ShareChallengeModalProps) {
  const [format, setFormat] = useState<ChallengePosterFormat>('portrait');
  const [poster, setPoster] = useState<RenderedChallengePoster | null>(null);
  const [isGenerating, setIsGenerating] = useState(true);
  const [genError, setGenError] = useState<string | null>(null);

  const [scheduleInput, setScheduleInput] = useState(() =>
    isoToLocalInputValue(posterParams.scheduledAt),
  );
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<'link' | 'discord' | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);

  useEffect(() => {
    setScheduleInput(isoToLocalInputValue(posterParams.scheduledAt));
  }, [posterParams.scheduledAt]);

  useEffect(() => {
    let active = true;
    setIsGenerating(true);
    setGenError(null);

    renderChallengePosterPng({ ...posterParams, format })
      .then((rendered) => {
        if (!active) return;
        setPoster(rendered);
        setIsGenerating(false);
      })
      .catch((err) => {
        if (!active) return;
        setGenError(
          err instanceof Error
            ? err.message
            : 'Unable to generate challenge poster.',
        );
        setIsGenerating(false);
      });

    return () => {
      active = false;
    };
  }, [posterParams, format]);

  const supportsFileShare = canNativeShareImageFile(poster?.file ?? null);

  const copyWithFeedback = async (
    text: string,
    key: 'link' | 'discord',
  ) => {
    setShareNote(null);
    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', 'true');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
      if (key === 'discord') {
        setShareNote(
          'Discord post copied — download the PNG above and drop it into your Discord message.',
        );
      }
    } else {
      setShareNote(`Copy manually: ${text}`);
    }
  };

  const handleDownload = () => {
    if (!poster) return;
    const anchor = document.createElement('a');
    anchor.href = poster.dataUrl;
    anchor.download = poster.file.name;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setShareNote(`Saved ${poster.file.name} — ready to attach to any social post.`);
  };

  const handleNativeShare = async () => {
    if (!poster) return;
    setShareNote(null);
    const shareText = buildChallengeShareText({
      state: posterParams.state,
      challengerName: posterParams.challenger.displayName,
      opponentName: posterParams.opponent?.displayName ?? null,
      winner: posterParams.winner ?? null,
      scheduledAt: posterParams.scheduledAt,
      shareUrl: posterParams.shareUrl,
    });
    const outcome = await shareResultImageFile(poster.file, {
      title: 'SUI QUICKFIRE 1v1 Challenge',
      text: shareText,
      url: posterParams.shareUrl,
    });
    if (outcome === 'shared') {
      setShareNote('Challenge graphic shared.');
    } else if (outcome === 'unsupported') {
      setShareNote(
        'Direct file sharing is unavailable here. Download the PNG to share it.',
      );
    }
  };

  const handleSaveSchedule = async (nextIso: string | null) => {
    if (!onSaveSchedule || isSavingSchedule) return;
    setScheduleError(null);
    setIsSavingSchedule(true);
    try {
      await onSaveSchedule(nextIso);
    } catch (err) {
      setScheduleError(
        err instanceof Error ? err.message : 'Unable to update schedule.',
      );
    } finally {
      setIsSavingSchedule(false);
    }
  };

  const shareTextParams = {
    state: posterParams.state,
    challengerName: posterParams.challenger.displayName,
    opponentName: posterParams.opponent?.displayName ?? null,
    winner: posterParams.winner ?? null,
    scheduledAt: posterParams.scheduledAt,
    shareUrl: posterParams.shareUrl,
  };

  const xUrl = buildChallengeXShareUrl(shareTextParams);
  const telegramUrl = buildChallengeTelegramShareUrl(shareTextParams);
  const whatsappUrl = buildChallengeWhatsAppShareUrl(shareTextParams);
  const discordPost = buildChallengeDiscordPost({
    ...shareTextParams,
    kindLabel: posterParams.kindLabel,
  });

  const formattedSchedule = formatScheduledDateTime(posterParams.scheduledAt);
  const isCompletedPoster = posterParams.state === 'completed';

  return (
    <ModalShell
      titleId="share-challenge-modal-title"
      maxWidthClassName="max-w-2xl"
    >
      <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <div
            className={`flex items-center gap-2 text-xs font-bold ${
              isCompletedPoster ? 'text-amber-300' : 'text-[#60B4FF]'
            }`}
          >
            {isCompletedPoster ? (
              <Trophy className="h-3.5 w-3.5" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {isCompletedPoster
                ? 'Championship Victory Graphic'
                : 'Shareable Challenge Graphic'}
            </span>
          </div>
          <h2
            id="share-challenge-modal-title"
            className="mt-1 font-display text-xl sm:text-2xl font-extrabold text-slate-50"
          >
            {posterParams.state === 'open'
              ? 'Promote Open 1v1 Challenge'
              : posterParams.state === 'accepted'
                ? 'Promote Accepted 1v1 Match'
                : 'Share Winner Graphic'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close challenge share modal"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Format Picker */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          ariaLabel="Poster aspect ratio"
          value={format}
          onChange={setFormat}
          options={[
            { id: 'portrait', label: 'Portrait 4:5' },
            { id: 'square', label: 'Square 1:1' },
            { id: 'landscape', label: 'Landscape 16:9' },
          ]}
        />
        {formattedSchedule && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
            <Calendar className="h-3.5 w-3.5" />
            <span>Scheduled: {formattedSchedule}</span>
          </span>
        )}
      </div>

      {/* Optional Match Schedule Control (only when explicitly available for creator) */}
      {canEditSchedule && onSaveSchedule && posterParams.state !== 'completed' && (
        <div className="mt-3 rounded-2xl border border-white/[0.08] bg-[#040915]/90 p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="challenge-schedule-input"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200"
            >
              <Calendar className="h-3.5 w-3.5 text-[#4DA2FF]" />
              <span>Match Date &amp; Time (1-hour play window)</span>
            </label>
            {posterParams.scheduledAt && (
              <button
                type="button"
                disabled={isSavingSchedule}
                onClick={() => {
                  setScheduleInput('');
                  void handleSaveSchedule(null);
                }}
                className="cursor-pointer text-[11px] font-semibold text-slate-400 hover:text-rose-300 disabled:opacity-50"
              >
                Clear schedule
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="challenge-schedule-input"
              type="datetime-local"
              value={scheduleInput}
              onChange={(e) => setScheduleInput(e.target.value)}
              className="flex-1 min-w-[200px] rounded-xl border border-white/[0.12] bg-[#081226] px-3 py-2 text-xs text-slate-100 focus:border-[#4DA2FF] focus:outline-none"
            />
            <button
              type="button"
              disabled={!scheduleInput || isSavingSchedule}
              onClick={() => {
                const parsed = new Date(scheduleInput);
                if (Number.isNaN(parsed.getTime())) {
                  setScheduleError('Please pick a valid date and time.');
                  return;
                }
                void handleSaveSchedule(parsed.toISOString());
              }}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3.5 text-xs font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25 disabled:opacity-50"
            >
              {isSavingSchedule && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Apply to Poster</span>
            </button>
          </div>
          {scheduleError && (
            <p className="text-xs text-rose-300">{scheduleError}</p>
          )}
        </div>
      )}

      {/* Poster Preview Stage */}
      <div className="mt-4 flex justify-center rounded-2xl border border-white/[0.08] bg-[#040812] p-4">
        {isGenerating ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin text-[#4DA2FF]" />
            <span>Rendering Quickfire poster...</span>
          </div>
        ) : genError ? (
          <AlertBanner tone="error">{genError}</AlertBanner>
        ) : poster ? (
          <img
            src={poster.dataUrl}
            alt="Generated Quickfire challenge promotional graphic"
            className="max-h-[420px] w-auto rounded-xl border border-white/[0.1] object-contain shadow-[0_16px_44px_rgba(0,0,0,0.65)]"
          />
        ) : null}
      </div>

      {shareNote && (
        <AlertBanner tone="info" className="mt-3">
          {shareNote}
        </AlertBanner>
      )}

      {/* Primary File Actions */}
      <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {supportsFileShare && (
          <button
            type="button"
            disabled={!poster || isGenerating}
            onClick={() => void handleNativeShare()}
            className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-50"
          >
            <Share2 className="h-4 w-4" />
            <span>Share Graphic</span>
          </button>
        )}

        <button
          type="button"
          disabled={!poster || isGenerating}
          onClick={handleDownload}
          className={`inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-xs font-extrabold transition-all disabled:opacity-50 ${
            supportsFileShare
              ? 'border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 text-[#88C7FF] hover:bg-[#4DA2FF]/25'
              : 'bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] text-[#030712] hover:brightness-110'
          }`}
        >
          <Download className="h-4 w-4" />
          <span>Download PNG</span>
        </button>

        <button
          type="button"
          onClick={() => void copyWithFeedback(posterParams.shareUrl, 'link')}
          className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#040915] px-4 text-xs font-bold text-slate-200 hover:border-[#4DA2FF]/45"
        >
          {copiedKey === 'link' ? (
            <>
              <Check className="h-4 w-4 text-emerald-400" />
              <span>Copied Link</span>
            </>
          ) : (
            <>
              <Copy className="h-4 w-4" />
              <span>Copy Link</span>
            </>
          )}
        </button>
      </div>

      {/* Social Destinations */}
      <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
        <a
          href={xUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#040915] px-3 text-xs font-bold text-slate-200 hover:border-[#4DA2FF]/50"
        >
          <span>Post on X</span>
          <ExternalLink className="h-3.5 w-3.5 opacity-75" />
        </a>

        <a
          href={telegramUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3 text-xs font-bold text-sky-200 hover:bg-sky-500/20"
        >
          <Send className="h-3.5 w-3.5" />
          <span>Telegram</span>
        </a>

        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-200 hover:bg-emerald-500/20"
        >
          <MessageCircle className="h-3.5 w-3.5" />
          <span>WhatsApp</span>
        </a>

        <button
          type="button"
          onClick={() => void copyWithFeedback(discordPost, 'discord')}
          className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/18 px-3 text-xs font-bold text-[#C7D2FE] hover:bg-[#5865F2]/28"
        >
          {copiedKey === 'discord' ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span>Copied Post</span>
            </>
          ) : (
            <>
              <DiscordMark size={14} />
              <span>Discord Post</span>
            </>
          )}
        </button>
      </div>
    </ModalShell>
  );
}
