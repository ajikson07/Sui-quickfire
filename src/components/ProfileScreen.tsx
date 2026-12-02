import { useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  History,
  Loader2,
  LogOut,
  Share2,
  ShieldCheck,
  Swords,
  Trophy,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { fetchPlayerGameDetail } from '../api/client';
import type {
  AvatarPresetId,
  PersistedGameDetail,
  PersistedGameSummary,
  PlayerInviteSummary,
  PlayerProfile,
} from '../types/game';
import {
  buildDiscordInviteMessage,
  buildInviteUrl,
  canNativeShareUrl,
  shareLinkNatively,
} from '../utils/share';
import { DiscordMark } from './DiscordMark';
import { AVATAR_PRESET_META, PlayerAvatar } from './PlayerAvatar';

interface ProfileScreenProps {
  player: PlayerProfile;
  games: PersistedGameSummary[];
  playerInvite: PlayerInviteSummary | null;
  isLoadingHistory: boolean;
  pendingGuestCount: number;
  onUpdateProfile: (payload: {
    customDisplayName: string | null;
    customAvatarPreset: AvatarPresetId;
  }) => Promise<void>;
  onOpenMigration: () => void;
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

export function ProfileScreen({
  player,
  games,
  playerInvite,
  isLoadingHistory,
  pendingGuestCount,
  onUpdateProfile,
  onOpenMigration,
  onLogout,
  onStartGame,
  onOpenLeaderboard,
  onOpenChallenges,
}: ProfileScreenProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftName, setDraftName] = useState(player.customDisplayName ?? '');
  const [draftPreset, setDraftPreset] = useState<AvatarPresetId>(
    player.customAvatarPreset,
  );
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSavedNote, setProfileSavedNote] = useState<string | null>(null);

  const [inviteCopied, setInviteCopied] = useState<'link' | 'discord' | null>(
    null,
  );
  const [inviteShareNote, setInviteShareNote] = useState<string | null>(null);

  const [expandedGameId, setExpandedGameId] = useState<string | null>(null);
  const [gameDetails, setGameDetails] = useState<
    Record<string, PersistedGameDetail>
  >({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const personalInviteUrl = playerInvite
    ? buildInviteUrl(playerInvite.inviteCode)
    : null;

  const markInviteCopied = (kind: 'link' | 'discord') => {
    setInviteCopied(kind);
    window.setTimeout(() => {
      setInviteCopied((prev) => (prev === kind ? null : prev));
    }, 2200);
  };

  const handleCopyInviteLink = async () => {
    if (!personalInviteUrl) return;
    setInviteShareNote(null);
    try {
      await navigator.clipboard.writeText(personalInviteUrl);
      markInviteCopied('link');
    } catch {
      setInviteShareNote(`Copy invite link manually: ${personalInviteUrl}`);
    }
  };

  const handleCopyDiscordInvite = async () => {
    if (!personalInviteUrl) return;
    setInviteShareNote(null);
    const post = buildDiscordInviteMessage({
      inviterName: player.effectiveDisplayName,
      inviteUrl: personalInviteUrl,
    });
    try {
      await navigator.clipboard.writeText(post);
      markInviteCopied('discord');
    } catch {
      setInviteShareNote(`Copy Discord message manually:\n${post}`);
    }
  };

  const handleShareInvite = async () => {
    if (!personalInviteUrl) return;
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
    setDraftName(player.customDisplayName ?? '');
    setDraftPreset(player.customAvatarPreset);
    setProfileError(null);
    setProfileSavedNote(null);
    setIsEditing(true);
  };

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setProfileError(null);
    setProfileSavedNote(null);

    const trimmed = draftName.trim();
    if (trimmed.length > 0 && (trimmed.length < 2 || trimmed.length > 32)) {
      setProfileError(
        'Custom display name must be 2–32 characters (or leave blank to use your Discord name).',
      );
      return;
    }

    setIsSavingProfile(true);
    try {
      await onUpdateProfile({
        customDisplayName: trimmed.length > 0 ? trimmed : null,
        customAvatarPreset: draftPreset,
      });
      setIsEditing(false);
      setProfileSavedNote('Profile preferences updated.');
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
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 sm:py-12 space-y-6">
      {/* Player Identity Header */}
      <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 shadow-[0_20px_56px_rgba(0,0,0,0.45)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-white/[0.08] pb-6">
          <div className="flex items-center gap-4 min-w-0">
            <PlayerAvatar
              displayName={player.effectiveDisplayName}
              discordAvatarUrl={player.discordAvatarUrl}
              preset={player.customAvatarPreset}
              size="lg"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#7C8CFF]">
                <DiscordMark size={14} />
                <span>DISCORD CONNECTED</span>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-slate-400">
                  ID {player.discordUserId}
                </span>
              </div>

              <h1 className="mt-1 font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-50 truncate">
                {player.effectiveDisplayName}
              </h1>

              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-400">
                <span>Discord: @{player.discordUsername}</span>
                {player.customDisplayName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Discord Name: {player.discordDisplayName}</span>
                  </>
                )}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                <span>Joined {formatDate(player.createdAt)}</span>
                <span aria-hidden="true">·</span>
                <span>Last sign-in {formatDate(player.lastLoginAt)}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={isEditing ? () => setIsEditing(false) : handleOpenEdit}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.1] bg-[#040812] px-4 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/50 hover:text-slate-50 transition-colors"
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
              onClick={onLogout}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.1] bg-[#040812] px-4 text-xs font-semibold text-slate-300 hover:border-rose-500/50 hover:text-rose-300 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Disconnect</span>
            </button>
          </div>
        </div>

        {profileSavedNote && (
          <div className="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300">
            {profileSavedNote}
          </div>
        )}

        {/* Profile Customization Panel */}
        {isEditing && (
          <form
            onSubmit={handleSaveProfile}
            className="mt-6 rounded-2xl border border-white/[0.08] bg-[#040812]/90 p-5 space-y-4"
          >
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                Customize In-Game Identity
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Personalize how your SUI QUICKFIRE name and emblem appear without altering your underlying Discord identity.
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
                placeholder={player.discordDisplayName}
                className="w-full max-w-md rounded-xl border border-white/[0.12] bg-[#081020] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-[#4DA2FF] focus:outline-none"
              />
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-300 mb-2">
                Avatar Style
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {AVATAR_PRESET_META.map((preset) => {
                  const selected = draftPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setDraftPreset(preset.id)}
                      className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border p-3 text-center transition-colors ${
                        selected
                          ? 'border-[#4DA2FF] bg-[#4DA2FF]/15 text-slate-50'
                          : 'border-white/[0.08] bg-[#081020] text-slate-400 hover:border-white/[0.2]'
                      }`}
                    >
                      <PlayerAvatar
                        displayName={draftName.trim() || player.discordDisplayName}
                        discordAvatarUrl={player.discordAvatarUrl}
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
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
                {profileError}
              </div>
            )}

            <div className="flex items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={isSavingProfile}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-5 text-xs font-extrabold text-[#040812] hover:brightness-110 transition-all disabled:opacity-60"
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
                className="inline-flex h-10 cursor-pointer items-center rounded-xl border border-white/[0.08] px-4 text-xs font-semibold text-slate-300 hover:text-slate-100"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Competitive Standing & Career Stats */}
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-2xl border border-[#4DA2FF]/30 bg-[#040812]/90 px-4 py-3.5">
            <div className="text-xs text-slate-400">Global Rank</div>
            <div className="mt-1 font-mono text-2xl font-extrabold text-[#4DA2FF] tabular-nums">
              {player.stats.globalRank ? `#${player.stats.globalRank}` : 'Unranked'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {player.stats.globalTotalPlayers > 0
                ? `of ${player.stats.globalTotalPlayers} ranked`
                : 'No verified rounds'}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#040812]/80 px-4 py-3.5">
            <div className="text-xs text-slate-400">Weekly Rank</div>
            <div className="mt-1 font-mono text-2xl font-extrabold text-sky-300 tabular-nums">
              {player.stats.weeklyRank ? `#${player.stats.weeklyRank}` : 'Unranked'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {player.stats.weeklyGamesPlayed > 0
                ? `${player.stats.weeklyPoints.toLocaleString()} pts this week`
                : '0 games this week'}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-3.5">
            <div className="text-xs text-slate-400">Total Points</div>
            <div className="mt-1 font-mono text-2xl font-extrabold text-slate-100 tabular-nums">
              {player.stats.totalPoints.toLocaleString()}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {player.stats.migratedGamesPlayed > 0
                ? `${player.stats.verifiedTotalPoints.toLocaleString()} verified`
                : `${player.stats.overallAccuracy}% accuracy`}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-3.5">
            <div className="text-xs text-slate-400">Games Played</div>
            <div className="mt-1 font-mono text-2xl font-extrabold text-slate-100 tabular-nums">
              {player.stats.totalGamesPlayed}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {player.stats.verifiedGamesPlayed} verified
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-3.5">
            <div className="text-xs text-slate-400">Average Score</div>
            <div className="mt-1 font-mono text-2xl font-extrabold text-slate-100 tabular-nums">
              {player.stats.averageScore}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {player.stats.totalCorrectAnswers} correct answers
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-4 py-3.5">
            <div className="text-xs text-slate-400">Highest Score</div>
            <div className="mt-1 font-mono text-2xl font-extrabold text-emerald-400 tabular-nums">
              {player.stats.highestScore}
              <span className="ml-1 text-xs font-medium text-slate-500">
                / 1,000
              </span>
            </div>
          </div>
        </div>

        {/* Competitive Shortcuts */}
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenLeaderboard}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#040812] px-3.5 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 hover:text-slate-50"
          >
            <Trophy className="h-3.5 w-3.5 text-[#4DA2FF]" />
            <span>View Leaderboard</span>
          </button>
          <button
            type="button"
            onClick={onOpenChallenges}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#040812] px-3.5 text-xs font-semibold text-slate-200 hover:border-[#4DA2FF]/45 hover:text-slate-50"
          >
            <Swords className="h-3.5 w-3.5 text-[#4DA2FF]" />
            <span>Challenge a Friend</span>
          </button>
        </div>

        {/* Pending Guest Migration Callout */}
        {pendingGuestCount > 0 && (
          <div className="mt-5 rounded-2xl border border-[#4DA2FF]/35 bg-[#4DA2FF]/10 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-200">
              <History className="h-4 w-4 shrink-0 text-[#4DA2FF] mt-0.5" />
              <span>
                You have {pendingGuestCount} unmigrated guest{' '}
                {pendingGuestCount === 1 ? 'round' : 'rounds'} stored locally on this device.
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenMigration}
              className="cursor-pointer text-xs font-bold text-[#4DA2FF] hover:text-sky-300 hover:underline whitespace-nowrap text-left sm:text-right"
            >
              Review &amp; Migrate
            </button>
          </div>
        )}
      </section>

      {/* Personal Invite & Sui Community Sharing */}
      {playerInvite && personalInviteUrl && (
        <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 shadow-[0_20px_56px_rgba(0,0,0,0.45)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#4DA2FF]">
                <UserPlus className="h-3.5 w-3.5" />
                <span>INVITE FRIENDS TO SUI QUICKFIRE</span>
              </div>
              <h2 className="mt-1 font-display text-xl font-bold text-slate-50">
                Personal Invite Link
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-400">
                Share your invite link with friends or the Sui Discord community. Attributed joins count distinct new Discord players who connect through your link.
              </p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-[#040812]/85 px-4 py-2.5 text-left sm:text-right shrink-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Attributed Joins
              </div>
              <div className="font-mono text-2xl font-extrabold text-[#4DA2FF] tabular-nums">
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
              className="min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-[#040812] px-3.5 py-2.5 font-mono text-xs text-slate-200 focus:border-[#4DA2FF] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleCopyInviteLink()}
              className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#4DA2FF]/45 bg-[#4DA2FF]/15 px-4 text-xs font-bold text-[#7CC0FF] hover:bg-[#4DA2FF]/25 whitespace-nowrap"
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
                className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#040812] hover:brightness-110 whitespace-nowrap"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>Share Invite</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleCopyDiscordInvite()}
              className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/15 px-4 text-xs font-bold text-[#C7D2FE] hover:bg-[#5865F2]/25 whitespace-nowrap"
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
          </div>

          {inviteShareNote && (
            <p className="text-xs text-[#4DA2FF]">{inviteShareNote}</p>
          )}

          {playerInvite.recentJoined.length > 0 && (
            <div className="pt-1">
              <div className="text-xs font-semibold text-slate-400 mb-2">
                Recently Joined via Your Link
              </div>
              <div className="flex flex-wrap gap-2">
                {playerInvite.recentJoined.map((friend) => (
                  <div
                    key={friend.playerId}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#040812]/80 px-3 py-1.5 text-xs text-slate-200"
                  >
                    <PlayerAvatar
                      displayName={friend.effectiveDisplayName}
                      discordAvatarUrl={friend.discordAvatarUrl}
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
        </section>
      )}

      {/* Persistent Personal Game History with Answer Review */}
      <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 shadow-[0_20px_56px_rgba(0,0,0,0.45)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-50">
              Persistent Game History
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-400">
              Synced across sessions and devices. Select any round to inspect question-by-question answer reviews.
            </p>
          </div>
          <button
            type="button"
            onClick={onStartGame}
            className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-4 text-xs font-extrabold text-[#040812] hover:brightness-110 transition-all whitespace-nowrap shrink-0"
          >
            <span>NEW ROUND</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {isLoadingHistory ? (
          <div className="py-12 flex items-center justify-center gap-2.5 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-[#4DA2FF]" />
            <span>Loading persistent records...</span>
          </div>
        ) : games.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-6 py-10 text-center">
            <p className="text-base font-semibold text-slate-200">
              No saved rounds in your account yet
            </p>
            <p className="mt-1.5 text-sm text-slate-400">
              Play a round while connected to Discord to store server-verified results permanently.
            </p>
          </div>
        ) : (
          <div className="mt-6 divide-y divide-white/[0.07] rounded-2xl border border-white/[0.07] bg-[#040812]/80">
            {games.map((game) => {
              const isExpanded = expandedGameId === game.id;
              const detail = gameDetails[game.id];
              const isVerified = game.verificationStatus === 'verified_server';

              return (
                <div key={game.id} className="p-4 sm:p-5">
                  <button
                    type="button"
                    onClick={() => handleToggleGameDetail(game.id)}
                    aria-expanded={isExpanded}
                    className="w-full cursor-pointer text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-xl font-extrabold text-slate-50 tabular-nums">
                          {game.finalScore} / 1,000
                        </span>
                        <span className="text-xs font-semibold text-[#4DA2FF]">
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

                  {isExpanded && (
                    <div className="mt-4 border-t border-white/[0.07] pt-4">
                      {loadingDetailId === game.id ? (
                        <div className="py-4 flex items-center gap-2 text-xs text-slate-400">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4DA2FF]" />
                          <span>Loading answer breakdown...</span>
                        </div>
                      ) : detailError && !detail ? (
                        <div className="text-xs text-rose-300">{detailError}</div>
                      ) : detail && detail.records.length > 0 ? (
                        <div className="space-y-3">
                          {detail.records.map((rec, idx) => (
                            <div
                              key={`${game.id}-${rec.questionId}-${idx}`}
                              className="rounded-xl border border-white/[0.06] bg-[#070E1D] p-3.5 text-xs sm:text-sm"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                                <span>
                                  Q{idx + 1} · {rec.category} · {rec.difficulty}
                                  {rec.projectName ? ` · ${rec.projectName}` : ''}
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
                                  <span className="text-slate-400">Your answer: </span>
                                  <span>
                                    {rec.selectedLabel
                                      ? `${rec.selectedLabel}. ${rec.selectedText ?? ''}`
                                      : 'Unanswered (5.0s expired)'}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-400">Correct answer: </span>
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
                                className="mt-1.5 inline-flex items-center gap-1 text-xs text-[#4DA2FF] hover:underline"
                              >
                                <span>Source</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400">
                          This historical migrated summary was imported from an earlier local session before per-question logs were stored.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
