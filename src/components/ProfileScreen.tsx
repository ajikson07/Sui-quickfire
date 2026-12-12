import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  History,
  Link2,
  Loader2,
  LogOut,
  RotateCcw,
  Share2,
  ShieldCheck,
  Swords,
  Trash2,
  Trophy,
  Upload,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import {
  attestDiscordLink,
  deletePlayerAvatar,
  fetchPlayerGameDetail,
  uploadPlayerAvatar,
} from '../api/client';
import {
  getSuiTestnetAccountUrl,
  getSuiTestnetObjectUrl,
  getSuiTestnetTxUrl,
  shortenSuiAddress,
} from '../sui/constants';
import { buildLinkDiscordTx } from '../sui/transactions';
import {
  executeZkLoginTransaction,
  getTestnetSuiBalanceMist,
} from '../sui/zkloginClient';
import type {
  AvatarPresetId,
  OnChainPlayerProfile,
  PersistedGameDetail,
  PersistedGameSummary,
  PlayerInviteSummary,
  PlayerProfile,
  ZkLoginSessionState,
} from '../types/game';
import {
  buildDiscordInviteMessage,
  buildDiscordServerEntryUrl,
  buildInviteUrl,
  canNativeShareUrl,
  shareLinkNatively,
} from '../utils/share';
import { AvatarCropModal } from './AvatarCropModal';
import { DiscordMark } from './DiscordMark';
import { AVATAR_PRESET_META, PlayerAvatar } from './PlayerAvatar';
import { SuiLogo } from './SuiLogo';
import {
  AlertBanner,
  EmptyState,
  StatBar,
  SurfacePanel,
} from './ui/QuickfireUI';

interface ProfileScreenProps {
  player: PlayerProfile | null;
  zkLogin: ZkLoginSessionState;
  onChainProfile: OnChainPlayerProfile | null;
  proverConfigured: boolean;
  gasSponsorshipEnabled?: boolean;
  games: PersistedGameSummary[];
  playerInvite: PlayerInviteSummary | null;
  isLoadingHistory: boolean;
  isConnectingDiscord: boolean;
  isConnectingZkLogin: boolean;
  retryingRoundId?: string | null;
  onRetryRecordRound?: (roundId: string) => void;
  onConnectDiscord: () => void;
  onConnectZkLogin: () => void;
  onLogoutZkLogin: () => void;
  onRefreshOnChainProfile: () => Promise<OnChainPlayerProfile | null>;
  onUpdateProfile: (payload: {
    customDisplayName: string | null;
    customAvatarPreset: AvatarPresetId;
  }) => Promise<{
    onChainSyncStatus?: 'synced' | 'skipped' | 'failed';
    onChainError?: string;
  } | void>;
  onSyncProfileToSui?: () => Promise<{
    status: 'synced' | 'skipped' | 'failed';
    digest?: string;
    error?: string;
  }>;
  onPlayerProfileUpdated?: (next: PlayerProfile) => void;
  onLogout: () => Promise<void>;
  onStartGame: () => void;
  onOpenLeaderboard: () => void;
  onOpenChallenges: () => void;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for cross-origin/mobile preview iframes
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function ProfileScreen({
  player,
  zkLogin,
  onChainProfile,
  proverConfigured,
  gasSponsorshipEnabled = false,
  games,
  playerInvite,
  isLoadingHistory,
  isConnectingDiscord,
  isConnectingZkLogin,
  retryingRoundId = null,
  onRetryRecordRound,
  onConnectDiscord,
  onConnectZkLogin,
  onLogoutZkLogin,
  onRefreshOnChainProfile,
  onUpdateProfile,
  onSyncProfileToSui,
  onPlayerProfileUpdated,
  onLogout,
  onStartGame,
  onOpenLeaderboard,
  onOpenChallenges,
}: ProfileScreenProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftName, setDraftName] = useState(player?.customDisplayName ?? '');
  const [draftPreset, setDraftPreset] = useState<AvatarPresetId>(
    player?.customAvatarPreset ?? 'sui_droplet',
  );
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isDeletingAvatar, setIsDeletingAvatar] = useState(false);
  const [cropCandidateFile, setCropCandidateFile] = useState<File | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSavedNote, setProfileSavedNote] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isEditing || !player) return;
    setDraftName(player.customDisplayName ?? '');
    setDraftPreset(player.customAvatarPreset);
  }, [isEditing, player]);

  const [inviteCopied, setInviteCopied] = useState<
    'link' | 'discord' | 'discord_entry' | null
  >(null);
  const [inviteShareNote, setInviteShareNote] = useState<string | null>(null);

  const [expandedGameId, setExpandedGameId] = useState<string | null>(null);
  const [gameDetails, setGameDetails] = useState<
    Record<string, PersistedGameDetail>
  >({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Sui Testnet state
  const [suiBalanceMist, setSuiBalanceMist] = useState<bigint | null>(null);
  const [isRefreshingBalance, setIsRefreshingBalance] = useState(false);
  const [addressCopied, setAddressCopied] = useState(false);
  const [addressCopyNote, setAddressCopyNote] = useState<string | null>(null);
  const [suiBusyAction, setSuiBusyAction] = useState<string | null>(null);
  const [suiTxDigest, setSuiTxDigest] = useState<string | null>(null);
  const [suiActionError, setSuiActionError] = useState<string | null>(null);

  const refreshSuiBalance = async (address: string) => {
    setIsRefreshingBalance(true);
    try {
      const bal = await getTestnetSuiBalanceMist(address);
      setSuiBalanceMist(bal);
    } catch {
      setSuiBalanceMist(null);
    } finally {
      setIsRefreshingBalance(false);
    }
  };

  useEffect(() => {
    if (!zkLogin.authenticated || !zkLogin.suiAddress) {
      setSuiBalanceMist(null);
      return;
    }
    let active = true;
    getTestnetSuiBalanceMist(zkLogin.suiAddress)
      .then((bal) => {
        if (active) setSuiBalanceMist(bal);
      })
      .catch(() => {
        if (active) setSuiBalanceMist(null);
      });
    return () => {
      active = false;
    };
  }, [zkLogin.authenticated, zkLogin.suiAddress, onChainProfile?.profileId]);

  const personalInviteUrl = playerInvite
    ? buildInviteUrl(playerInvite.inviteCode)
    : null;
  const discordServerEntryUrl = playerInvite
    ? buildDiscordServerEntryUrl(playerInvite.inviteCode)
    : null;

  const markInviteCopied = (kind: 'link' | 'discord' | 'discord_entry') => {
    setInviteCopied(kind);
    window.setTimeout(() => {
      setInviteCopied((prev) => (prev === kind ? null : prev));
    }, 2200);
  };

  const verifiedSuiAddress =
    zkLogin.authenticated && zkLogin.suiAddress
      ? zkLogin.suiAddress
      : player?.suiAddress ?? null;

  const handleCopySuiAddress = async () => {
    if (!verifiedSuiAddress) return;
    setAddressCopyNote(null);
    const copied = await copyTextWithFallback(verifiedSuiAddress);
    if (copied) {
      setAddressCopied(true);
      window.setTimeout(() => setAddressCopied(false), 2200);
    } else {
      setAddressCopyNote('Clipboard blocked here — tap the full address below to copy.');
    }
  };

  const handleLinkDiscordOnChain = async () => {
    if (!player || !zkLogin.authenticated || !zkLogin.suiAddress) return;
    setSuiActionError(null);
    setSuiTxDigest(null);
    setSuiBusyAction('link_discord');
    try {
      let profileId = onChainProfile?.profileId;
      if (!profileId) {
        const refreshed = await onRefreshOnChainProfile();
        profileId = refreshed?.profileId;
      }
      if (!profileId) {
        throw new Error(
          'Create your Sui profile first before linking your Discord handle.',
        );
      }

      const attestation = await attestDiscordLink();
      const tx = buildLinkDiscordTx({ profileId, attestation });
      const { digest } = await executeZkLoginTransaction({
        tx,
        senderAddress: zkLogin.suiAddress,
      });
      setSuiTxDigest(digest);
      await onRefreshOnChainProfile();
    } catch (err) {
      setSuiActionError(
        err instanceof Error
          ? err.message
          : 'Unable to link Discord handle to your Sui profile.',
      );
    } finally {
      setSuiBusyAction(null);
    }
  };

  const handleSyncIdentityOnChain = async () => {
    if (!onSyncProfileToSui || !zkLogin.authenticated || !zkLogin.suiAddress) return;
    setSuiActionError(null);
    setSuiTxDigest(null);
    setSuiBusyAction('sync_identity');
    try {
      const outcome = await onSyncProfileToSui();
      if (outcome.digest) {
        setSuiTxDigest(outcome.digest);
      }
      if (outcome.status === 'failed' || (outcome.status === 'skipped' && outcome.error)) {
        setSuiActionError(
          outcome.error || 'Unable to sync display name to Sui right now.',
        );
      } else if (outcome.status === 'synced') {
        setProfileSavedNote('Display name and emblem synced to Sui Testnet.');
      }
    } catch (err) {
      setSuiActionError(
        err instanceof Error
          ? err.message
          : 'Unable to sync display name to Sui right now.',
      );
    } finally {
      setSuiBusyAction(null);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!personalInviteUrl) return;
    setInviteShareNote(null);
    const copied = await copyTextWithFallback(personalInviteUrl);
    if (copied) {
      markInviteCopied('link');
    } else {
      setInviteShareNote(`Copy invite link manually: ${personalInviteUrl}`);
    }
  };

  const handleCopyDiscordInvite = async () => {
    if (!personalInviteUrl || !player) return;
    setInviteShareNote(null);
    const post = buildDiscordInviteMessage({
      inviterName: player.effectiveDisplayName,
      inviteUrl: personalInviteUrl,
    });
    const copied = await copyTextWithFallback(post);
    if (copied) {
      markInviteCopied('discord');
    } else {
      setInviteShareNote(`Copy Discord message manually:\n${post}`);
    }
  };

  const handleCopyDiscordServerEntryUrl = async () => {
    if (!discordServerEntryUrl) return;
    setInviteShareNote(null);
    const copied = await copyTextWithFallback(discordServerEntryUrl);
    if (copied) {
      markInviteCopied('discord_entry');
      setInviteShareNote(
        'Discord server entry link copied — members opening this link must connect both zkLogin and Discord.',
      );
    } else {
      setInviteShareNote(
        `Copy Discord server entry link manually: ${discordServerEntryUrl}`,
      );
    }
  };

  const handleShareInvite = async () => {
    if (!personalInviteUrl || !player) return;
    setInviteShareNote(null);
    const message = `${player.effectiveDisplayName} invited you to play SUI QUICKFIRE — 10 Sui ecosystem questions, 5 seconds each. Know Sui. Beat the clock.`;

    if (canNativeShareUrl()) {
      const outcome = await shareLinkNatively({
        title: 'Join me on SUI QUICKFIRE',
        text: message,
        url: personalInviteUrl,
      });
      if (outcome === 'shared') {
        setInviteShareNote('Invite shared.');
        return;
      }
      if (outcome === 'cancelled') {
        return;
      }
    }

    await handleCopyInviteLink();
  };

  const handleOpenEdit = () => {
    if (!player) return;
    setDraftName(player.customDisplayName ?? '');
    setDraftPreset(player.customAvatarPreset);
    setProfileError(null);
    setProfileSavedNote(null);
    setIsEditing(true);
  };

  const handleTriggerPhotoPicker = () => {
    setProfileError(null);
    setProfileSavedNote(null);
    fileInputRef.current?.click();
  };

  const handleAvatarFileSelected = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;

    const cleanType = selected.type.trim().toLowerCase();
    const isAllowedMime =
      cleanType === 'image/jpeg' ||
      cleanType === 'image/jpg' ||
      cleanType === 'image/pjpeg' ||
      cleanType === 'image/png' ||
      cleanType === 'image/webp';
    const hasAllowedExtension = /\.(jpe?g|png|webp)$/i.test(selected.name);

    if (
      !isAllowedMime &&
      !(
        (cleanType === '' || cleanType === 'application/octet-stream') &&
        hasAllowedExtension
      )
    ) {
      setProfileError(
        'Please select a JPEG, PNG, or WebP image for your profile picture.',
      );
      return;
    }

    if (selected.size > 10 * 1024 * 1024) {
      setProfileError('Selected image is too large (max 10 MB before crop).');
      return;
    }

    setProfileError(null);
    setCropCandidateFile(selected);
  };

  const handleSaveCroppedAvatar = async (
    croppedBlob: Blob,
    signal: AbortSignal,
  ) => {
    const result = await uploadPlayerAvatar(croppedBlob, signal);
    if (signal.aborted) return;
    if (result.player) {
      onPlayerProfileUpdated?.(result.player);
      setDraftPreset(result.player.customAvatarPreset);
    }
    setCropCandidateFile(null);
    setProfileSavedNote('Profile picture updated.');
  };

  const handleDeleteUploadedAvatar = async () => {
    if (!player || isDeletingAvatar) return;
    setProfileError(null);
    setProfileSavedNote(null);
    setIsDeletingAvatar(true);
    try {
      const result = await deletePlayerAvatar();
      if (result.player) {
        onPlayerProfileUpdated?.(result.player);
        setDraftPreset(result.player.customAvatarPreset);
      }
      setProfileSavedNote('Uploaded profile picture removed.');
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Unable to remove profile picture.',
      );
    } finally {
      setIsDeletingAvatar(false);
    }
  };

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!player) return;
    setProfileError(null);
    setProfileSavedNote(null);

    const trimmed = draftName.trim();
    if (trimmed.length > 0 && (trimmed.length < 2 || trimmed.length > 32)) {
      setProfileError(
        'Custom display name must be 2–32 characters (or leave blank to use your default name).',
      );
      return;
    }

    setIsSavingProfile(true);
    try {
      const result = await onUpdateProfile({
        customDisplayName: trimmed.length > 0 ? trimmed : null,
        customAvatarPreset: draftPreset,
      });
      setIsEditing(false);
      if (result && result.onChainSyncStatus === 'synced') {
        setProfileSavedNote('Profile preferences saved and synced to Sui.');
      } else if (result && result.onChainSyncStatus === 'failed') {
        setProfileSavedNote(
          `Profile preferences saved. On-chain Sui sync could not complete yet (${result.onChainError || 'retry from Sui Account below'}).`,
        );
      } else {
        setProfileSavedNote('Profile preferences updated.');
      }
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Unable to save profile changes.',
      );
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleToggleGameDetail = async (gameId: string) => {
    if (expandedGameId === gameId) {
      setExpandedGameId(null);
      return;
    }

    setExpandedGameId(gameId);
    setDetailError(null);

    if (gameDetails[gameId]) {
      return;
    }

    setLoadingDetailId(gameId);
    try {
      const { game } = await fetchPlayerGameDetail(gameId);
      setGameDetails((prev) => ({ ...prev, [gameId]: game }));
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Unable to load answer review.',
      );
    } finally {
      setLoadingDetailId(null);
    }
  };

  return (
    <main className="qf-animate-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10 space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        onClick={(e) => {
          e.currentTarget.value = '';
        }}
        onChange={handleAvatarFileSelected}
        tabIndex={-1}
        className="sr-only"
        aria-label="Upload profile picture"
      />

      {/* Unified Player Identity & Career Stats */}
      {!player && zkLogin.authenticated && zkLogin.suiAddress && (
        <SurfacePanel accent>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <PlayerAvatar
                displayName={
                  onChainProfile?.displayName ??
                  `Sui ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`
                }
                discordAvatarUrl={null}
                avatarUrl={null}
                preset={onChainProfile?.avatarPreset ?? 'sui_droplet'}
                size="lg"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#60B4FF]">
                  <SuiLogo size={13} color="#4DA2FF" />
                  <span>zkLogin Verified</span>
                </div>
                <h1 className="mt-1 font-display text-xl sm:text-3xl font-extrabold tracking-tight text-slate-50 break-words">
                  {onChainProfile?.displayName ??
                    `Sui ${shortenSuiAddress(zkLogin.suiAddress, 4, 8)}`}
                </h1>
                <div className="mt-1 font-mono text-xs text-slate-400">
                  {shortenSuiAddress(zkLogin.suiAddress, 4, 8)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onStartGame}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 shrink-0"
            >
              <span>Play New Round</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </SurfacePanel>
      )}

      {player && (
        <SurfacePanel accent>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-white/[0.08] pb-6">
            <div className="flex items-center gap-4 min-w-0">
              <div className="relative shrink-0">
                <PlayerAvatar
                  displayName={player.effectiveDisplayName}
                  discordAvatarUrl={player.discordAvatarUrl}
                  avatarUrl={player.avatarUrl}
                  preset={player.customAvatarPreset}
                  size="lg"
                />
                <button
                  type="button"
                  onClick={handleTriggerPhotoPicker}
                  aria-label={player.avatarUrl ? 'Replace profile picture' : 'Upload profile picture'}
                  title={player.avatarUrl ? 'Replace profile picture' : 'Upload profile picture'}
                  className="absolute -bottom-1 -right-1 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-[#0A1833] text-[#60B4FF] shadow-md hover:border-[#4DA2FF] hover:text-white transition-colors"
                >
                  <Camera className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  {player.zkLoginLinked && (
                    <span className="inline-flex items-center gap-1.5 text-[#60B4FF]">
                      <SuiLogo size={13} color="#4DA2FF" />
                      <span>zkLogin Verified</span>
                    </span>
                  )}
                  {player.zkLoginLinked && player.discordLinked && (
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                  )}
                  {player.discordLinked && player.discordUserId && (
                    <span className="inline-flex items-center gap-1.5 text-[#8E9BFF]">
                      <DiscordMark size={13} />
                      <span>Discord Connected</span>
                    </span>
                  )}
                </div>

                <h1 className="mt-1 font-display text-xl sm:text-3xl font-extrabold tracking-tight text-slate-50 break-words">
                  {player.effectiveDisplayName}
                </h1>

                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-400">
                  {player.discordUsername && (
                    <span>Discord: @{player.discordUsername}</span>
                  )}
                  {player.suiAddress && (
                    <button
                      type="button"
                      onClick={() => void handleCopySuiAddress()}
                      title="Copy full verified Sui address"
                      className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-slate-300 hover:text-[#60B4FF] transition-colors"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-[#4DA2FF]" />
                      <span>{shortenSuiAddress(player.suiAddress, 4, 8)}</span>
                      {addressCopied ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3 opacity-70" />
                      )}
                    </button>
                  )}
                  {player.customDisplayName && player.discordDisplayName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Discord Name: {player.discordDisplayName}</span>
                    </>
                  )}
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span>Joined {formatDate(player.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>Last sign-in {formatDate(player.lastLoginAt)}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleTriggerPhotoPicker}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25 hover:text-white transition-colors"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{player.avatarUrl ? 'Replace Photo' : 'Upload Photo'}</span>
              </button>

              <button
                type="button"
                onClick={isEditing ? () => setIsEditing(false) : handleOpenEdit}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.12] bg-[#040915] px-4 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/50 hover:text-slate-50 transition-colors"
              >
                {isEditing ? (
                  <>
                    <X className="h-3.5 w-3.5" />
                    <span>Cancel</span>
                  </>
                ) : (
                  <>
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Customize Profile</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void onLogout()}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.12] bg-[#040915] px-4 text-xs font-semibold text-slate-300 hover:border-rose-500/50 hover:text-rose-300 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{player.discordLinked ? 'Disconnect Discord' : 'Sign Out'}</span>
              </button>
            </div>
          </div>

          {profileSavedNote && (
            <AlertBanner tone="success" className="mt-4">
              {profileSavedNote}
            </AlertBanner>
          )}
          {profileError && !isEditing && (
            <AlertBanner tone="error" className="mt-4">
              {profileError}
            </AlertBanner>
          )}

          {isEditing && (
            <form
              onSubmit={handleSaveProfile}
              className="mt-6 rounded-2xl border border-white/[0.1] bg-[#040915]/90 p-5 space-y-4"
            >
              <div>
                <h2 className="text-sm font-bold text-slate-100">
                  Customize In-Game Identity
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Personalize how your name and emblem appear across history and leaderboards.
                </p>
              </div>

              <div>
                <label
                  htmlFor="custom-display-name"
                  className="block text-xs font-semibold text-slate-300 mb-1.5"
                >
                  Custom Display Name (optional, 2–32 characters)
                </label>
                <input
                  id="custom-display-name"
                  type="text"
                  maxLength={32}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder={player.discordDisplayName ?? player.effectiveDisplayName}
                  className="w-full max-w-md rounded-xl border border-white/[0.12] bg-[#081226] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-[#4DA2FF] focus:outline-none"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#081226]/70 p-4">
                <div className="flex items-center gap-3.5">
                  <PlayerAvatar
                    displayName={
                      draftName.trim() ||
                      player.discordDisplayName ||
                      player.effectiveDisplayName
                    }
                    discordAvatarUrl={player.discordAvatarUrl}
                    avatarUrl={player.avatarUrl}
                    preset={draftPreset}
                    size="md"
                  />
                  <div>
                    <div className="text-xs font-bold text-slate-100">
                      Custom Profile Picture
                    </div>
                    <p className="text-[11px] text-slate-400">
                      JPEG, PNG, or WebP · circular crop with pan &amp; zoom
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleTriggerPhotoPicker}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3.5 text-xs font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{player.avatarUrl ? 'Replace Photo' : 'Upload Photo'}</span>
                  </button>
                  {player.avatarUrl && (
                    <button
                      type="button"
                      disabled={isDeletingAvatar}
                      onClick={() => void handleDeleteUploadedAvatar()}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-60"
                    >
                      {isDeletingAvatar ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-300 mb-2">
                  Avatar Style
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  {AVATAR_PRESET_META.filter((preset) => {
                    if (preset.id === 'custom') return Boolean(player.avatarUrl);
                    return true;
                  }).map((preset) => {
                    const selected = draftPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setDraftPreset(preset.id)}
                        className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border p-3 text-center transition-colors ${
                          selected
                            ? 'border-[#4DA2FF] bg-[#4DA2FF]/15 text-slate-50'
                            : 'border-white/[0.08] bg-[#081226] text-slate-400 hover:border-white/[0.2]'
                        }`}
                      >
                        <PlayerAvatar
                          displayName={
                            draftName.trim() ||
                            player.discordDisplayName ||
                            player.effectiveDisplayName
                          }
                          discordAvatarUrl={player.discordAvatarUrl}
                          avatarUrl={player.avatarUrl}
                          preset={preset.id}
                          size="md"
                        />
                        <span className="text-[11px] font-medium leading-tight">
                          {preset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {profileError && (
                <AlertBanner tone="error">{profileError}</AlertBanner>
              )}

              <div className="flex items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-5 text-xs font-extrabold text-[#030712] hover:brightness-110 transition-all disabled:opacity-60"
                >
                  {isSavingProfile ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  <span>Save Preferences</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="inline-flex h-10 cursor-pointer items-center rounded-xl border border-white/[0.1] px-4 text-xs font-semibold text-slate-300 hover:text-slate-100"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Career StatBar */}
          <StatBar
            className="mt-6"
            items={[
              {
                label: 'Club Rank',
                value: player.stats.globalRank ? `#${player.stats.globalRank}` : 'Unranked',
                sublabel:
                  player.stats.globalTotalPlayers > 0
                    ? `of ${player.stats.globalTotalPlayers} ranked`
                    : 'No verified rounds',
                valueClassName: 'text-[#60B4FF]',
              },
              {
                label: 'Weekly Rank',
                value: player.stats.weeklyRank ? `#${player.stats.weeklyRank}` : 'Unranked',
                sublabel:
                  player.stats.weeklyGamesPlayed > 0
                    ? `${player.stats.weeklyPoints.toLocaleString()} pts this week`
                    : '0 games this week',
                valueClassName: 'text-sky-300',
              },
              {
                label: 'Total Points',
                value: player.stats.totalPoints.toLocaleString(),
                sublabel:
                  player.stats.migratedGamesPlayed > 0
                    ? `${player.stats.verifiedTotalPoints.toLocaleString()} verified`
                    : `${player.stats.overallAccuracy}% accuracy`,
              },
              {
                label: 'Games Played',
                value: player.stats.totalGamesPlayed,
                sublabel: `${player.stats.verifiedGamesPlayed} verified`,
              },
              {
                label: 'Average Score',
                value: player.stats.averageScore,
                sublabel: `${player.stats.totalCorrectAnswers} correct answers`,
              },
              {
                label: 'Highest Score',
                value: `${player.stats.highestScore}/1,000`,
                valueClassName: 'text-emerald-400',
              },
            ]}
          />

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onStartGame}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110"
            >
              <span>Play New Round</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onOpenLeaderboard}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#040915] px-3.5 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 hover:text-slate-50"
            >
              <Trophy className="h-3.5 w-3.5 text-amber-300" />
              <span>View Leaderboard</span>
            </button>
            <button
              type="button"
              onClick={onOpenChallenges}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#040915] px-3.5 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 hover:text-slate-50"
            >
              <Swords className="h-3.5 w-3.5 text-[#4DA2FF]" />
              <span>1v1 Challenges</span>
            </button>
          </div>
        </SurfacePanel>
      )}

      {/* Sui Testnet zkLogin Identity + Optional Discord Callout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <SurfacePanel
          className={player && !player.discordLinked ? 'lg:col-span-7 space-y-5' : 'lg:col-span-12 space-y-5'}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#60B4FF]">
                <SuiLogo size={14} color="#4DA2FF" />
                <span>Sui Account</span>
              </div>
              {verifiedSuiAddress ? (
                <div className="mt-1.5 space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-mono text-xl sm:text-2xl font-extrabold text-slate-50">
                      {shortenSuiAddress(verifiedSuiAddress, 4, 8)}
                    </h2>
                    <button
                      type="button"
                      onClick={() => void handleCopySuiAddress()}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-white/[0.12] bg-[#040915] px-2.5 text-xs text-slate-300 hover:border-[#4DA2FF]/50"
                    >
                      {addressCopied ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                    <a
                      href={getSuiTestnetAccountUrl(verifiedSuiAddress)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#60B4FF] hover:underline"
                    >
                      <span>Suiscan</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <input
                    type="text"
                    readOnly
                    aria-label="Full Sui address"
                    value={verifiedSuiAddress}
                    onFocus={(e) => e.currentTarget.select()}
                    onClick={(e) => e.currentTarget.select()}
                    className="w-full max-w-xl rounded-lg border border-white/[0.08] bg-[#040915]/90 px-2.5 py-1.5 font-mono text-[11px] text-slate-300 select-all focus:border-[#4DA2FF]/50 focus:outline-none"
                  />
                  {addressCopyNote && (
                    <div className="text-[11px] text-amber-300">
                      {addressCopyNote}
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-1.5 text-sm text-slate-300 leading-relaxed">
                  No Sui address is linked to this profile yet. Sign in with zkLogin to derive a verified Sui address for automatic on-chain recording and duels.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {zkLogin.authenticated ? (
                <button
                  type="button"
                  onClick={onLogoutZkLogin}
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.12] bg-[#040915] px-4 text-xs font-semibold text-slate-300 hover:border-rose-500/50 hover:text-rose-300 transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isConnectingZkLogin}
                  onClick={onConnectZkLogin}
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60"
                >
                  {isConnectingZkLogin ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <SuiLogo size={14} color="#030712" />
                  )}
                  <span>Sign in with zkLogin</span>
                </button>
              )}
            </div>
          </div>

          {zkLogin.authenticated && zkLogin.suiAddress && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    Gas Balance:{' '}
                    <strong className="font-mono text-slate-100">
                      {isRefreshingBalance
                        ? 'Checking...'
                        : suiBalanceMist !== null
                          ? `${(Number(suiBalanceMist) / 1_000_000_000).toFixed(4)} SUI`
                          : 'Checking...'}
                    </strong>
                    {gasSponsorshipEnabled ? (
                      <span className="text-emerald-300">
                        {' '}
                        (Sponsored Gas active — 0 SUI needed)
                      </span>
                    ) : (
                      suiBalanceMist === 0n &&
                      ' (0 SUI — get SUI gas to submit transactions)'
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => void refreshSuiBalance(zkLogin.suiAddress!)}
                    className="cursor-pointer font-semibold text-[#60B4FF] hover:underline"
                  >
                    Refresh
                  </button>
                  {!gasSponsorshipEnabled &&
                    suiBalanceMist !== null &&
                    suiBalanceMist < 20_000_000n && (
                      <a
                        href={`https://faucet.sui.io/?address=${encodeURIComponent(zkLogin.suiAddress)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#60B4FF] hover:underline"
                      >
                        <span>Get SUI Gas</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                </div>
                {!proverConfigured && (
                  <span className="text-amber-300">
                    On-chain signing unavailable
                  </span>
                )}
              </div>

              {suiActionError && (
                <AlertBanner tone="error">{suiActionError}</AlertBanner>
              )}

              {suiTxDigest && (
                <AlertBanner
                  tone="success"
                  action={
                    <a
                      href={getSuiTestnetTxUrl(suiTxDigest)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-xs text-emerald-300 hover:underline"
                    >
                      <span>View TX</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  }
                >
                  Confirmed on Sui!
                </AlertBanner>
              )}

              {onChainProfile ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span>
                      Profile Object:{' '}
                      <a
                        href={getSuiTestnetObjectUrl(onChainProfile.profileId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-[#60B4FF] hover:underline"
                      >
                        {shortenSuiAddress(onChainProfile.profileId, 8, 6)}
                      </a>
                      {onChainProfile.discordHandle
                        ? ` · Linked Discord: @${onChainProfile.discordHandle}`
                        : ''}
                    </span>
                    {player && (
                      <div className="flex items-center gap-2">
                        <span>
                          On-chain name:{' '}
                          <strong className="text-slate-200">
                            {onChainProfile.displayName}
                          </strong>
                        </span>
                        {(onChainProfile.displayName !== player.effectiveDisplayName ||
                          onChainProfile.avatarPreset !== player.customAvatarPreset) &&
                          onSyncProfileToSui && (
                            <button
                              type="button"
                              disabled={suiBusyAction !== null}
                              onClick={() => void handleSyncIdentityOnChain()}
                              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-2.5 text-[11px] font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25 disabled:opacity-60"
                            >
                              {suiBusyAction === 'sync_identity' ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RotateCcw className="h-3 w-3" />
                              )}
                              <span>Sync Name &amp; Style to Sui</span>
                            </button>
                          )}
                      </div>
                    )}
                  </div>

                  <StatBar
                    columnsClassName="grid-cols-2 sm:grid-cols-5"
                    items={[
                      {
                        label: 'On-Chain Points',
                        value: onChainProfile.totalPoints.toLocaleString(),
                        valueClassName: 'text-[#60B4FF]',
                      },
                      {
                        label: 'Ranked Games',
                        value: onChainProfile.gamesPlayed,
                      },
                      {
                        label: 'Best Score',
                        value: onChainProfile.bestScore,
                        valueClassName: 'text-emerald-400',
                      },
                      {
                        label: 'Avg Score',
                        value: onChainProfile.averageScore,
                      },
                      {
                        label: 'Accuracy',
                        value: `${onChainProfile.overallAccuracy}%`,
                      },
                    ]}
                  />

                  {onChainProfile.unlockedAchievements.length > 0 && (
                    <div className="space-y-2.5 pt-1">
                      <div className="text-xs font-semibold text-slate-300">
                        Unlocked On-Chain Achievements
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                        {onChainProfile.unlockedAchievements.map((label) => (
                          <div
                            key={label}
                            className="flex items-center gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5"
                          >
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/35 bg-amber-500/15 text-amber-300">
                              <Award className="h-4 w-4" />
                            </span>
                            <span className="text-xs font-bold text-amber-100">
                              {label}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {player && player.discordLinked && player.discordUsername && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[#5865F2]/35 bg-[#5865F2]/12 px-4 py-3.5">
                      <div className="text-xs text-slate-200">
                        <strong className="block text-slate-50">
                          {onChainProfile.discordHandle
                            ? `Linked to Discord @${onChainProfile.discordHandle}`
                            : `Link Discord (@${player.discordUsername}) to this Sui Profile`}
                        </strong>
                        <span className="text-slate-400">
                          Links your Discord handle securely to your on-chain profile.
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={suiBusyAction !== null}
                        onClick={() => void handleLinkDiscordOnChain()}
                        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#5865F2] px-3.5 text-xs font-bold text-white hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
                      >
                        {suiBusyAction === 'link_discord' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Link2 className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {onChainProfile.discordHandle
                            ? 'Refresh Discord Link'
                            : 'Link Discord On-Chain'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <AlertBanner
                  tone="info"
                  title="Ready for automatic on-chain recording"
                >
                  Your on-chain profile is created automatically on your first recorded round.
                </AlertBanner>
              )}
            </div>
          )}
        </SurfacePanel>

        {zkLogin.authenticated && player && !player.discordLinked && (
          <SurfacePanel className="lg:col-span-5 space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#8E9BFF]">
              <DiscordMark size={14} />
              <span>Optional Discord Connection</span>
            </div>
            <h2 className="font-display text-xl font-bold text-slate-50">
              Link Discord to Your Profile
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Connect Discord to sync your handle, avatar, and club history into one unified profile.
            </p>
            <button
              type="button"
              disabled={isConnectingDiscord}
              onClick={onConnectDiscord}
              className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-5 text-xs font-bold text-white hover:brightness-110 disabled:opacity-60 whitespace-nowrap"
            >
              {isConnectingDiscord ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <DiscordMark size={16} />
              )}
              <span>Connect Discord</span>
            </button>
          </SurfacePanel>
        )}
      </div>

      {/* Personal Invite Hub & Verified History */}
      {player && (
        <>
          {playerInvite && personalInviteUrl && (
            <SurfacePanel className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold text-[#60B4FF]">
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Invite Friends to SUI QUICKFIRE</span>
                  </div>
                  <h2 className="mt-1 font-display text-xl font-bold text-slate-50">
                    Personal Invite Link
                  </h2>
                  <p className="mt-1 text-xs sm:text-sm text-slate-400">
                    Share your invite link with friends or Discord. Joins count new players who connect through your link.
                  </p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <div className="text-xs font-medium text-slate-400">
                    Attributed Joins
                  </div>
                  <div className="font-mono text-2xl font-extrabold text-[#60B4FF] tabular-nums">
                    {playerInvite.joinedPlayersCount}
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  readOnly
                  value={personalInviteUrl}
                  aria-label="Personal invite URL"
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-xl border border-white/[0.12] bg-[#040915] px-3.5 py-2.5 font-mono text-xs text-slate-200 focus:border-[#4DA2FF] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyInviteLink()}
                  className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25 whitespace-nowrap"
                >
                  {inviteCopied === 'link' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Copied Link</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Invite Link</span>
                    </>
                  )}
                </button>
                {canNativeShareUrl() && (
                  <button
                    type="button"
                    onClick={() => void handleShareInvite()}
                    className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 whitespace-nowrap"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>Share Invite</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopyDiscordInvite()}
                  className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/18 px-4 text-xs font-bold text-[#C7D2FE] hover:bg-[#5865F2]/28 whitespace-nowrap"
                >
                  {inviteCopied === 'discord' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Copied Discord Post</span>
                    </>
                  ) : (
                    <>
                      <DiscordMark size={14} />
                      <span>Copy for Discord</span>
                    </>
                  )}
                </button>
                {discordServerEntryUrl && (
                  <button
                    type="button"
                    onClick={() => void handleCopyDiscordServerEntryUrl()}
                    title="Members opening this link from Discord must connect both zkLogin and Discord"
                    className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/35 bg-[#081020] px-4 text-xs font-bold text-slate-200 hover:border-[#4DA2FF] whitespace-nowrap"
                  >
                    {inviteCopied === 'discord_entry' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Copied Server Link</span>
                      </>
                    ) : (
                      <>
                        <DiscordMark size={14} />
                        <span>Discord Server Link</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {inviteShareNote && (
                <p className="text-xs text-[#60B4FF]">{inviteShareNote}</p>
              )}

              {playerInvite.recentJoined.length > 0 && (
                <div className="pt-1">
                  <div className="text-xs font-semibold text-slate-400 mb-2">
                    Recently Joined via Your Link
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {playerInvite.recentJoined.map((friend) => (
                      <div
                        key={friend.playerId}
                        className="inline-flex items-center gap-2 text-xs text-slate-200"
                      >
                        <PlayerAvatar
                          displayName={friend.effectiveDisplayName}
                          discordAvatarUrl={friend.discordAvatarUrl}
                          avatarUrl={friend.avatarUrl}
                          preset={friend.customAvatarPreset}
                          size="sm"
                        />
                        <span className="font-medium truncate max-w-[140px]">
                          {friend.effectiveDisplayName}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </SurfacePanel>
          )}

          <SurfacePanel className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
              <div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-50">
                  Verified Game History
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-slate-400">
                  Your saved rounds and on-chain status. Select any round to review answers.
                </p>
              </div>
              <button
                type="button"
                onClick={onStartGame}
                className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-4 text-xs font-extrabold text-[#030712] hover:brightness-110 transition-all whitespace-nowrap shrink-0"
              >
                <span>NEW ROUND</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {isLoadingHistory ? (
              <div className="py-12 flex items-center justify-center gap-2.5 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
                <span>Loading saved rounds...</span>
              </div>
            ) : games.length === 0 ? (
              <EmptyState
                icon={<History className="h-6 w-6 text-[#4DA2FF]" />}
                title="No saved rounds yet"
                description="Play a round while signed in to save your results."
                action={
                  <button
                    type="button"
                    onClick={onStartGame}
                    className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-5 text-xs font-extrabold text-[#030712] hover:brightness-110"
                  >
                    <span>Start First Round</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                }
              />
            ) : (
              <div className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-[#040915]/85">
                {games.map((game) => {
                  const isExpanded = expandedGameId === game.id;
                  const detail = gameDetails[game.id];
                  const isVerified =
                    game.verificationStatus === 'verified_server';
                  const canRetryOnChain =
                    Boolean(game.onChainRoundId) &&
                    (game.onChainStatus === 'pending' ||
                      game.onChainStatus === 'delayed' ||
                      game.onChainStatus === 'failed');
                  const isRetryingThis =
                    Boolean(game.onChainRoundId) &&
                    retryingRoundId === game.onChainRoundId;

                  return (
                    <div key={game.id} className="p-4 sm:p-5">
                      <button
                        type="button"
                        onClick={() => void handleToggleGameDetail(game.id)}
                        aria-expanded={isExpanded}
                        className="w-full cursor-pointer text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="font-mono text-xl font-extrabold text-slate-50 tabular-nums">
                              {game.finalScore} / 1,000
                            </span>
                            <span className="text-xs font-semibold text-[#60B4FF]">
                              {game.performanceLabel}
                            </span>
                            <span className="text-slate-600" aria-hidden="true">
                              ·
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-medium ${
                                isVerified ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              {isVerified
                                ? 'Server Verified'
                                : 'Historical Guest Migration'}
                            </span>
                            {game.onChainStatus === 'confirmed' && (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300">
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                                <span>Recorded on Sui</span>
                              </span>
                            )}
                            {game.onChainStatus === 'delayed' && (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-300">
                                <Clock className="h-3.5 w-3.5" />
                                <span>Recording delayed</span>
                              </span>
                            )}
                            {game.onChainStatus === 'failed' && (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-300">
                                <AlertCircle className="h-3.5 w-3.5" />
                                <span>Recording failed</span>
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                            <span>{formatDate(game.completedAt)}</span>
                            <span aria-hidden="true">·</span>
                            <span>Bank {game.questionBankVersion}</span>
                            {isVerified && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-[11px] text-slate-500">
                                  ID {game.id}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-4">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
                            <span className="text-emerald-400">
                              {game.correctAnswers} correct
                            </span>
                            <span className="text-rose-400">
                              {game.incorrectAnswers} wrong
                            </span>
                            <span className="text-amber-400">
                              {game.unansweredQuestions} timeout
                            </span>
                            <span className="text-slate-400">
                              {game.accuracyPercent}%
                            </span>
                          </div>

                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
                          ) : (
                            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                          )}
                        </div>
                      </button>

                      {(game.onChainTxDigest || canRetryOnChain) && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs">
                          {game.onChainTxDigest && (
                            <a
                              href={getSuiTestnetTxUrl(game.onChainTxDigest)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[#60B4FF] hover:underline"
                            >
                              <span>View Sui TX</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {game.onChainError &&
                            game.onChainStatus !== 'confirmed' && (
                              <span className="text-slate-400">
                                {game.onChainError}
                              </span>
                            )}
                          {canRetryOnChain &&
                            onRetryRecordRound &&
                            game.onChainRoundId && (
                              <button
                                type="button"
                                disabled={isRetryingThis}
                                onClick={() =>
                                  onRetryRecordRound(game.onChainRoundId!)
                                }
                                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-3 font-bold text-[#88C7FF] hover:bg-[#4DA2FF]/25 disabled:opacity-60"
                              >
                                {isRetryingThis ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="h-3 w-3" />
                                )}
                                <span>Retry Recording on Sui</span>
                              </button>
                            )}
                        </div>
                      )}

                      {isExpanded && (
                        <div className="mt-4 border-t border-white/[0.08] pt-4">
                          {loadingDetailId === game.id ? (
                            <div className="py-4 flex items-center gap-2 text-xs text-slate-400">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4DA2FF]" />
                              <span>Loading answer breakdown...</span>
                            </div>
                          ) : detailError && !detail ? (
                            <div className="text-xs text-rose-300">
                              {detailError}
                            </div>
                          ) : detail && detail.records.length > 0 ? (
                            <div className="divide-y divide-white/[0.06]">
                              {detail.records.map((rec, idx) => (
                                <div
                                  key={`${game.id}-${rec.questionId}-${idx}`}
                                  className="py-3.5 first:pt-0 last:pb-0 text-xs sm:text-sm"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                                    <span>
                                      Q{idx + 1} · {rec.category} ·{' '}
                                      {rec.difficulty}
                                      {rec.projectName
                                        ? ` · ${rec.projectName}`
                                        : ''}
                                    </span>
                                    <span
                                      className={`inline-flex items-center gap-1 font-mono font-semibold ${
                                        rec.outcome === 'correct'
                                          ? 'text-emerald-400'
                                          : rec.outcome === 'incorrect'
                                            ? 'text-rose-400'
                                            : 'text-amber-400'
                                      }`}
                                    >
                                      {rec.outcome === 'correct' && (
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                      )}
                                      {rec.outcome === 'incorrect' && (
                                        <XCircle className="h-3.5 w-3.5" />
                                      )}
                                      {rec.outcome === 'timeout' && (
                                        <Clock className="h-3.5 w-3.5" />
                                      )}
                                      {rec.outcome === 'correct'
                                        ? '+100'
                                        : rec.outcome === 'incorrect'
                                          ? 'Wrong'
                                          : 'Timeout'}{' '}
                                      · {(rec.responseTimeMs / 1000).toFixed(2)}s
                                    </span>
                                  </div>
                                  <div className="mt-1.5 font-semibold text-slate-100">
                                    {rec.questionText}
                                  </div>
                                  <div className="mt-2 text-xs text-slate-300 space-y-1">
                                    <div>
                                      <span className="text-slate-400">
                                        Your answer:{' '}
                                      </span>
                                      <span>
                                        {rec.selectedLabel
                                          ? `${rec.selectedLabel}. ${rec.selectedText ?? ''}`
                                          : 'Unanswered (5.0s expired)'}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400">
                                        Correct answer:{' '}
                                      </span>
                                      <span className="text-emerald-300">
                                        {rec.correctLabel}. {rec.correctText}
                                      </span>
                                    </div>
                                  </div>
                                  <p className="mt-2 text-xs text-slate-400 leading-relaxed">
                                    {rec.explanation}
                                  </p>
                                  <a
                                    href={rec.sourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="mt-1.5 inline-flex items-center gap-1 text-xs text-[#60B4FF] hover:underline"
                                  >
                                    <span>Source</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400">
                              Imported from an earlier local session.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </SurfacePanel>
        </>
      )}

      {cropCandidateFile && (
        <AvatarCropModal
          file={cropCandidateFile}
          onCancel={() => setCropCandidateFile(null)}
          onSave={handleSaveCroppedAvatar}
        />
      )}
    </main>
  );
}
