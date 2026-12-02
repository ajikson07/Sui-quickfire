import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Loader2,
  Share2,
  Swords,
  X,
} from 'lucide-react';
import { createFriendChallenge } from '../api/client';
import type { PlayerProfile, RoundResult } from '../types/game';
import {
  type RenderedResultCard,
  buildChallengeUrl,
  buildDiscordCommunityShareMessage,
  buildShareMessage,
  buildXShareUrl,
  canNativeShareImageFile,
  cardOptionsFromPlayer,
  getShareAppUrl,
  renderResultCardPng,
  shareResultImageFile,
} from '../utils/share';
import { DiscordMark } from './DiscordMark';

interface ShareResultModalProps {
  result: RoundResult;
  player: PlayerProfile | null;
  inviteUrl?: string | null;
  initialCard: RenderedResultCard | null;
  onClose: () => void;
}

type ShareModalTab = 'card' | 'discord';

export function ShareResultModal({
  result,
  player,
  inviteUrl = null,
  initialCard,
  onClose,
}: ShareResultModalProps) {
  const [activeTab, setActiveTab] = useState<ShareModalTab>('card');
  const [playerName, setPlayerName] = useState(
    () => player?.effectiveDisplayName ?? '',
  );
  const [renderedCard, setRenderedCard] = useState<RenderedResultCard | null>(
    initialCard,
  );
  const [isRendering, setIsRendering] = useState(!initialCard);
  const [renderError, setRenderError] = useState(false);

  const [copiedAction, setCopiedAction] = useState<
    'text' | 'link' | 'discord' | null
  >(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  const [attachedChallengeUrl, setAttachedChallengeUrl] = useState<
    string | null
  >(null);
  const [isCreatingChallenge, setIsCreatingChallenge] = useState(false);
  const [challengeError, setChallengeError] = useState<string | null>(null);

  const shareUrl = inviteUrl?.trim() || getShareAppUrl();
  const effectivePlayerName =
    playerName.trim() || player?.effectiveDisplayName || '';
  const shareText = buildShareMessage(result, {
    playerName: effectivePlayerName,
    shareUrl,
  });
  const xShareUrl = buildXShareUrl(result, {
    playerName: effectivePlayerName,
    shareUrl,
  });
  const discordMessage = buildDiscordCommunityShareMessage({
    result,
    playerName: effectivePlayerName,
    gameUrl: shareUrl,
    challengeUrl: attachedChallengeUrl,
    challengeCreatorName: player?.effectiveDisplayName ?? effectivePlayerName,
  });

  const supportsImageShare = canNativeShareImageFile(
    renderedCard?.file ?? null,
  );

  // Re-render portrait 1080x1350 PNG whenever identity/link changes (unless initialCard matches default)
  useEffect(() => {
    const defaultName = player?.effectiveDisplayName ?? '';
    if (
      initialCard &&
      playerName.trim() === defaultName.trim()
    ) {
      setRenderedCard(initialCard);
      setIsRendering(false);
      return;
    }

    let active = true;
    setIsRendering(true);
    const timer = window.setTimeout(() => {
      const options = cardOptionsFromPlayer(player, {
        playerName: playerName.trim(),
        shareUrl,
      });
      renderResultCardPng(result, options)
        .then((card) => {
          if (!active) return;
          setRenderedCard(card);
          setRenderError(false);
          setIsRendering(false);
        })
        .catch(() => {
          if (!active) return;
          setRenderError(true);
          setIsRendering(false);
        });
    }, 150);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [playerName, player, result, initialCard, shareUrl]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const markCopied = (key: 'text' | 'link' | 'discord') => {
    setCopiedAction(key);
    window.setTimeout(() => {
      setCopiedAction((prev) => (prev === key ? null : prev));
    }, 2200);
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      markCopied('text');
    } catch {
      setShareFeedback('Could not copy automatically. Copy the text manually.');
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      markCopied('link');
    } catch {
      setShareFeedback(`Copy this link manually: ${shareUrl}`);
    }
  };

  const handleCopyDiscordMessage = async () => {
    try {
      await navigator.clipboard.writeText(discordMessage);
      markCopied('discord');
    } catch {
      setShareFeedback(
        'Could not copy automatically. Copy the Discord message manually.',
      );
    }
  };

  const handleShareImage = async () => {
    if (!renderedCard) return;
    setShareFeedback(null);
    const outcome = await shareResultImageFile(renderedCard.file, {
      title: 'SUI QUICKFIRE Result',
      text: `${effectivePlayerName ? `${effectivePlayerName} scored` : 'Scored'} ${result.score}/1,000 (${result.correctCount}/10) on SUI QUICKFIRE! Know Sui. Beat the clock.`,
      url: shareUrl,
    });
    if (outcome === 'shared') {
      setShareFeedback('Result image shared via your device share sheet.');
    } else if (outcome === 'unsupported') {
      setShareFeedback(
        'Native file sharing is unavailable in this browser. Download the PNG image below instead.',
      );
    }
  };

  const handleAttachChallenge = async () => {
    if (!player) return;
    setChallengeError(null);
    setIsCreatingChallenge(true);
    try {
      const { challenge } = await createFriendChallenge();
      setAttachedChallengeUrl(buildChallengeUrl(challenge.id));
    } catch (err) {
      setChallengeError(
        err instanceof Error
          ? err.message
          : 'Unable to generate a challenge link right now.',
      );
    } finally {
      setIsCreatingChallenge(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 py-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-white/[0.1] bg-[#070E1D] p-5 sm:p-6 shadow-2xl max-h-[94dvh] overflow-y-auto">
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] pb-3.5">
          <div>
            <h2
              id="share-modal-title"
              className="font-display text-lg font-bold text-slate-50"
            >
              Share SUI QUICKFIRE Result
            </h2>
            <p className="text-xs text-slate-400">
              1080 × 1350 PNG card &amp; Discord community invitation.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-white/[0.08] bg-[#0B152A] text-slate-300 hover:text-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div
          role="tablist"
          aria-label="Share format"
          className="mt-4 grid grid-cols-2 rounded-xl border border-white/[0.09] bg-[#040812] p-1 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'card'}
            onClick={() => setActiveTab('card')}
            className={`h-9 cursor-pointer rounded-lg px-3 text-xs font-bold transition-colors whitespace-nowrap ${
              activeTab === 'card'
                ? 'bg-[#4DA2FF] text-[#040812]'
                : 'text-slate-300 hover:text-slate-50'
            }`}
          >
            Result PNG Card
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'discord'}
            onClick={() => setActiveTab('discord')}
            className={`inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors whitespace-nowrap ${
              activeTab === 'discord'
                ? 'bg-[#5865F2] text-white'
                : 'text-slate-300 hover:text-slate-50'
            }`}
          >
            <DiscordMark size={14} />
            <span>Discord Community</span>
          </button>
        </div>

        {activeTab === 'card' ? (
          <>
            {/* Player Display Name */}
            <div className="mt-4">
              <label
                htmlFor="share-player-name"
                className="block text-xs font-medium text-slate-400 mb-1.5"
              >
                {player
                  ? 'Card Display Name (synced from your Discord profile)'
                  : 'Player Name or Handle (optional)'}
              </label>
              <input
                id="share-player-name"
                type="text"
                maxLength={28}
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="e.g. @sui_builder"
                className="h-10 w-full rounded-xl border border-white/[0.09] bg-[#040812] px-3.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-[#4DA2FF] focus:outline-none"
              />
            </div>

            {/* Portrait 1080x1350 Preview */}
            <div className="mt-4 mx-auto max-w-[290px] sm:max-w-[310px] overflow-hidden rounded-2xl border border-white/[0.1] bg-[#040812] shadow-lg">
              {renderedCard && !renderError ? (
                <img
                  src={renderedCard.dataUrl}
                  alt={`SUI QUICKFIRE result card: ${result.score} out of 1000`}
                  className={`w-full aspect-[4/5] object-contain block transition-opacity duration-150 ${
                    isRendering ? 'opacity-70' : 'opacity-100'
                  }`}
                />
              ) : renderError ? (
                <div className="aspect-[4/5] flex items-center justify-center p-6 text-center text-sm text-slate-400">
                  Unable to render PNG card in this browser.
                </div>
              ) : (
                <div className="aspect-[4/5] flex items-center justify-center text-sm text-slate-400">
                  Rendering 1080 × 1350 PNG...
                </div>
              )}
            </div>

            {shareFeedback && (
              <p className="mt-3 text-center text-xs text-[#4DA2FF]">
                {shareFeedback}
              </p>
            )}

            {!supportsImageShare && renderedCard && (
              <p className="mt-3 text-center text-xs text-slate-400">
                Native file sharing is unavailable in this browser. Download the PNG card or copy your play link separately.
              </p>
            )}

            {/* Primary Image Share / Download / Copy Actions */}
            <div className="mt-4 flex flex-col gap-2.5">
              {supportsImageShare && renderedCard && (
                <button
                  type="button"
                  onClick={handleShareImage}
                  disabled={isRendering}
                  className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-sm font-extrabold tracking-wide text-[#040812] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 transition-all whitespace-nowrap disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
                >
                  <Share2 className="h-4 w-4" />
                  <span>SHARE RESULT IMAGE</span>
                </button>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {renderedCard && (
                  <a
                    href={renderedCard.dataUrl}
                    download={`sui-quickfire-${result.score}.png`}
                    className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-xs sm:text-sm font-bold transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF] ${
                      supportsImageShare
                        ? 'border border-white/[0.1] bg-[#0B152A] text-slate-100 hover:bg-[#101F3D]'
                        : 'bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] text-[#040812] hover:brightness-110'
                    }`}
                  >
                    <Download className="h-4 w-4" />
                    <span>DOWNLOAD PNG</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#0B152A] px-4 text-xs sm:text-sm font-semibold text-slate-200 hover:bg-[#101F3D] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
                >
                  {copiedAction === 'link' ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-400" />
                      <span>COPIED LINK</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="h-4 w-4" />
                      <span>{inviteUrl ? 'COPY INVITE LINK' : 'COPY GAME LINK'}</span>
                    </>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyText}
                  className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-[#040812] px-4 text-xs font-semibold text-slate-300 hover:border-[#4DA2FF]/45 hover:text-slate-100 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
                >
                  {copiedAction === 'text' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>COPIED RESULT TEXT</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>COPY RESULT MESSAGE</span>
                    </>
                  )}
                </button>

                <a
                  href={xShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#0B152A] px-4 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 hover:text-slate-50 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#4DA2FF]" />
                  <span>POST ON X</span>
                </a>
              </div>
            </div>
          </>
        ) : (
          /* Dedicated Sui Discord Community Sharing Panel */
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-[#5865F2]/35 bg-[#5865F2]/10 p-3.5 text-xs text-slate-200 leading-relaxed">
              Copy a formatted SUI QUICKFIRE post for the Sui Discord community, and attach your 1080 × 1350 PNG card alongside it.
            </div>

            {player && !attachedChallengeUrl && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-white/[0.08] bg-[#040812] p-3.5">
                <div className="text-xs text-slate-300">
                  Want Discord members to play your exact 1v1 challenge?
                </div>
                <button
                  type="button"
                  disabled={isCreatingChallenge}
                  onClick={() => void handleAttachChallenge()}
                  className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 disabled:opacity-60 whitespace-nowrap"
                >
                  {isCreatingChallenge ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Swords className="h-3.5 w-3.5" />
                  )}
                  <span>Include Challenge Link</span>
                </button>
              </div>
            )}

            {challengeError && (
              <p className="text-xs text-rose-300">{challengeError}</p>
            )}

            <div>
              <label
                htmlFor="discord-community-message"
                className="block text-xs font-medium text-slate-400 mb-1.5"
              >
                Ready-to-paste Discord Community Post
              </label>
              <textarea
                id="discord-community-message"
                readOnly
                rows={6}
                value={discordMessage}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full rounded-xl border border-white/[0.1] bg-[#040812] p-3.5 font-mono text-xs text-slate-200 leading-relaxed focus:border-[#5865F2] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleCopyDiscordMessage}
                className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-4 text-xs sm:text-sm font-bold text-white hover:brightness-110 transition-all whitespace-nowrap"
              >
                {copiedAction === 'discord' ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-300" />
                    <span>COPIED FOR DISCORD</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    <span>COPY FOR DISCORD</span>
                  </>
                )}
              </button>

              {renderedCard && (
                <a
                  href={renderedCard.dataUrl}
                  download={`sui-quickfire-${result.score}.png`}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#0B152A] px-4 text-xs sm:text-sm font-bold text-slate-100 hover:bg-[#101F3D] transition-colors whitespace-nowrap"
                >
                  <Download className="h-4 w-4" />
                  <span>SAVE PNG TO ATTACH</span>
                </a>
              )}
            </div>

            <p className="text-[11px] text-slate-500 text-center">
              Paste directly in Discord, or use `/play`, `/profile`, `/leaderboard`, and `/challenge` in linked Discord servers.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
