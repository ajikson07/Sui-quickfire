import crypto from 'node:crypto';
import type { Request, Response, Router } from 'express';
import express from 'express';
import { SuiGraphQLClient } from '@mysten/sui/graphql';
import { QUESTION_DURATION_MS } from '../src/engine/countdown.ts';
import { POINTS_PER_CORRECT } from '../src/engine/scoring.ts';
import type {
  AvatarPresetId,
  LeaderboardScope,
  OnChainChallengeDetail,
  OnChainLeaderboardEntry,
  OnChainLeaderboardResponse,
  OnChainParticipantResult,
  OnChainPlayerProfile,
  PlayerProfile,
  PublicPlayerIdentity,
  RoundAttestationPayload,
  SuiNetworkStatus,
  UtcWeekWindow,
} from '../src/types/game.ts';
import {
  type AuthenticatedRequest,
  extractSessionToken,
  requireAuth,
} from './auth.ts';
import {
  type OnChainChallengeScheduleRecord,
  SCHEDULED_CHALLENGE_GRACE_WINDOW_MS,
  formatShortSuiAddress,
  getOnChainChallengeSchedule,
  getOnChainChallengeSchedulesByIds,
  getPlayerBySessionToken,
  getPlayerGameDetail,
  getPlayerProfile,
  getPublicIdentitiesBySuiAddresses,
  getVerifiedRoundRecord,
  hydratePlayerFromOnChainProfile,
  isReservedGenericDisplayName,
  markGameOnChainConfirmed,
  persistVerifiedVerifierRound,
  updateGameOnChainStatus,
  upsertOnChainChallengeSchedule,
  upsertZkLoginPlayer,
} from './db.ts';
import { createRateLimiter } from './rateLimit.ts';
import {
  type ZkLoginRequest,
  getZkLoginConfigStatus,
  requireZkLogin,
  resolveOptionalZkLogin,
} from './zklogin.ts';
import {
  SponsorError,
  type SponsorServiceOptions,
  createSponsorService,
} from './suiSponsor.ts';
import { deriveChallengeRoundId } from '../services/verifier/src/app.ts';
import {
  computeQuestionIdsDigest,
  encodeDiscordAttestation,
  sha256,
  signAttestationBytes,
} from '../services/verifier/src/bcsAttestation.ts';
import {
  type VerifierConfig,
  loadVerifierConfig,
  normalizeSuiAddress,
} from '../services/verifier/src/config.ts';
import {
  containsForbiddenClientScoreFields,
  gradeAndAttestRound,
} from '../services/verifier/src/grading.ts';
import {
  VERIFIER_BANK_VERSION,
  VERIFIER_QUESTIONS_PER_ROUND,
  buildVerifierChallengeRound,
  buildVerifierSoloRound,
  getPublicBankMetadata,
  getPublicQuestionCatalog,
} from '../services/verifier/src/questionBank.ts';
import { EphemeralTokenReplayGuard } from '../services/verifier/src/rateLimit.ts';
import {
  type RoundMode,
  createRoundToken,
  verifyRoundToken,
} from '../services/verifier/src/roundToken.ts';

export const SUI_CLOCK_ID =
  '0x0000000000000000000000000000000000000000000000000000000000000006';
const DEFAULT_TESTNET_GRAPHQL_URL = 'https://graphql.testnet.sui.io/graphql';
const WEEK_MS = 604_800_000;
const THURSDAY_TO_MONDAY_OFFSET_MS = 259_200_000;

const VALID_AVATAR_PRESETS = new Set<string>([
  'discord',
  'sui_droplet',
  'mysticeti_wave',
  'move_spark',
  'validator_node',
  'deepbook_pulse',
  'custom',
]);

const ACHIEVEMENT_DEFS: Array<{ bit: number; label: string }> = [
  { bit: 1 << 0, label: 'First Verified Round' },
  { bit: 1 << 1, label: 'Sui Knowledgeable (70+)' },
  { bit: 1 << 2, label: 'Sui Expert (90+)' },
  { bit: 1 << 3, label: 'Sui Master (100)' },
  { bit: 1 << 4, label: 'Veteran (10+ Games)' },
  { bit: 1 << 5, label: 'Legend (50+ Games)' },
  { bit: 1 << 6, label: 'First 1v1 Challenge Win' },
  { bit: 1 << 7, label: 'Discord Linked' },
];

const ephemeralDiscordHashSalt = crypto.randomBytes(32).toString('hex');

export interface VerifiedRoundTxCheckResult {
  verified: boolean;
  reason?: string;
  verifiedAtIso?: string;
}

export interface SuiRouterOptions {
  verifierConfig?: VerifierConfig;
  graphqlUrl?: string;
  sponsorOptions?: SponsorServiceOptions;
  verifyRoundTransaction?: (params: {
    txDigest: string;
    expectedPlayer: string;
    expectedRoundId: string;
  }) => Promise<VerifiedRoundTxCheckResult>;
}

function getGraphqlUrl(override?: string): string {
  const raw = override || process.env.SUI_GRAPHQL_URL?.trim();
  return raw || DEFAULT_TESTNET_GRAPHQL_URL;
}

export function getUtcWeekEpoch(nowMs: number = Date.now()): number {
  return Math.floor((nowMs + THURSDAY_TO_MONDAY_OFFSET_MS) / WEEK_MS);
}

export function getCurrentUtcWeekWindow(nowMs: number = Date.now()): UtcWeekWindow {
  const weekEpoch = getUtcWeekEpoch(nowMs);
  const startMs = weekEpoch * WEEK_MS - THURSDAY_TO_MONDAY_OFFSET_MS;
  const endMs = startMs + WEEK_MS - 1;
  const startDate = new Date(startMs);
  const endDate = new Date(endMs);
  const fmt = (d: Date) =>
    d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  return {
    startIso: startDate.toISOString(),
    endIso: endDate.toISOString(),
    label: `${fmt(startDate)} – ${fmt(endDate)} UTC`,
  };
}

function toNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function base64ToHex(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) return '0x';
  if (raw.startsWith('0x')) return raw.toLowerCase();
  return `0x${Buffer.from(raw, 'base64').toString('hex')}`;
}

function decodeVectorU8ToUtf8(raw: unknown): string | null {
  if (typeof raw === 'string') {
    if (!raw) return '';
    if (raw.startsWith('0x')) {
      return Buffer.from(raw.slice(2), 'hex').toString('utf8');
    }
    return Buffer.from(raw, 'base64').toString('utf8');
  }
  if (Array.isArray(raw) && raw.every((n) => typeof n === 'number')) {
    return Buffer.from(raw).toString('utf8');
  }
  return null;
}

function normalizeAvatarPreset(raw: unknown): AvatarPresetId {
  if (typeof raw === 'string' && VALID_AVATAR_PRESETS.has(raw)) {
    return raw as AvatarPresetId;
  }
  return 'sui_droplet';
}

function decodeAchievements(mask: number): string[] {
  return ACHIEVEMENT_DEFS.filter((def) => (mask & def.bit) !== 0).map(
    (def) => def.label,
  );
}

function parseParticipantResult(raw: unknown): OnChainParticipantResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    score: Math.round(toNumber(r.score) / 10),
    correctCount: toNumber(r.correct_count),
    accuracyPct: toNumber(r.accuracy_pct),
    totalTimeMs: toNumber(r.total_time_ms),
    answersDigestHex: base64ToHex(r.answers_digest),
    completedAtMs: toNumber(r.completed_at_ms),
  };
}

interface ResolvedSuiIdentity {
  displayName: string | null;
  avatarUrl: string | null;
  discordAvatarUrl: string | null;
  avatarPreset: AvatarPresetId;
}

function resolveCombinedAvatarPreset(
  dbIdentity: PublicPlayerIdentity | undefined,
  onChainPreset: AvatarPresetId | null | undefined,
): AvatarPresetId {
  if (dbIdentity?.customAvatarPreset === 'custom' && dbIdentity.avatarUrl) {
    return 'custom';
  }
  if (
    dbIdentity?.customAvatarPreset &&
    dbIdentity.customAvatarPreset !== 'sui_droplet' &&
    dbIdentity.customAvatarPreset !== 'custom' &&
    (dbIdentity.customAvatarPreset !== 'discord' ||
      Boolean(dbIdentity.discordAvatarUrl || dbIdentity.discordUsername))
  ) {
    return dbIdentity.customAvatarPreset;
  }
  if (
    onChainPreset &&
    onChainPreset !== 'sui_droplet' &&
    onChainPreset !== 'custom' &&
    (onChainPreset !== 'discord' ||
      Boolean(dbIdentity?.discordAvatarUrl || dbIdentity?.discordUsername))
  ) {
    return onChainPreset;
  }
  return (
    dbIdentity?.customAvatarPreset ??
    (onChainPreset && onChainPreset !== 'custom' ? onChainPreset : 'sui_droplet')
  );
}

function mergeSuiIdentity(
  address: string,
  dbIdentity?: PublicPlayerIdentity,
  onChainProfile?: OnChainPlayerProfile | null,
): ResolvedSuiIdentity {
  const shortFallback = `Sui ${formatShortSuiAddress(address)}`;
  const rawOnChain = onChainProfile?.displayName?.trim() || '';
  const onChainName =
    rawOnChain && !isReservedGenericDisplayName(rawOnChain) ? rawOnChain : null;

  const dbName = dbIdentity?.effectiveDisplayName?.trim() || null;
  const dbIsGenericShort = Boolean(
    dbName && (dbName.startsWith('Sui 0x') || isReservedGenericDisplayName(dbName)),
  );
  const displayName =
    dbName && !dbIsGenericShort
      ? dbName
      : onChainName || dbName || shortFallback;

  const avatarUrl = dbIdentity?.avatarUrl ?? null;
  const discordAvatarUrl = dbIdentity?.discordAvatarUrl ?? null;
  const avatarPreset = resolveCombinedAvatarPreset(
    dbIdentity,
    onChainProfile?.avatarPreset,
  );

  return {
    displayName,
    avatarUrl,
    discordAvatarUrl,
    avatarPreset,
  };
}

function parseChallengeJson(
  objectId: string,
  json: Record<string, unknown>,
  viewerAddress: string | null,
  identityMap: Map<string, ResolvedSuiIdentity>,
  nowMs: number = Date.now(),
  schedule: OnChainChallengeScheduleRecord | null = null,
): OnChainChallengeDetail {
  const creator = normalizeSuiAddress(String(json.creator));
  const targetOpponent =
    typeof json.target_opponent === 'string' && json.target_opponent
      ? normalizeSuiAddress(json.target_opponent)
      : null;
  const opponent =
    typeof json.opponent === 'string' && json.opponent
      ? normalizeSuiAddress(json.opponent)
      : null;
  const createdAtMs = toNumber(json.created_at_ms);
  const expiresAtMs = toNumber(json.expires_at_ms);
  const rawStatus = toNumber(json.status);
  const rawWinner = toNumber(json.winner);
  const creatorResult = parseParticipantResult(json.creator_result);
  const opponentResult = parseParticipantResult(json.opponent_result);

  let status: OnChainChallengeDetail['status'] = 'pending';
  if (rawStatus === 3) {
    status = 'completed';
  } else if (rawStatus === 2) {
    status = 'declined';
  } else if (nowMs >= expiresAtMs) {
    status = 'expired';
  } else if (rawStatus === 1) {
    status = 'accepted';
  }

  let winner: OnChainChallengeDetail['winner'] = null;
  if (status === 'completed') {
    if (rawWinner === 1) winner = 'creator';
    else if (rawWinner === 2) winner = 'opponent';
    else if (rawWinner === 3) winner = 'tie';
  }

  const scheduledAtMs = schedule ? schedule.scheduledAtMs : null;
  const windowEndsAtMs = schedule ? schedule.windowEndsAtMs : null;
  const isBeforeSchedule = Boolean(scheduledAtMs && nowMs < scheduledAtMs);
  const isAfterScheduleWindow = Boolean(
    windowEndsAtMs && nowMs >= windowEndsAtMs,
  );
  const scheduledForfeitWinner: 'creator' | 'opponent' | null =
    status === 'accepted' &&
    isAfterScheduleWindow &&
    Boolean(creatorResult) !== Boolean(opponentResult)
      ? creatorResult
        ? 'creator'
        : 'opponent'
      : null;

  const normalizedViewer = viewerAddress ? normalizeSuiAddress(viewerAddress) : null;
  let viewerRole: OnChainChallengeDetail['viewerRole'] = 'spectator';
  if (normalizedViewer) {
    if (normalizedViewer === creator) {
      viewerRole = 'creator';
    } else if (normalizedViewer === opponent) {
      viewerRole = 'opponent';
    } else if (
      status === 'pending' &&
      (!targetOpponent || targetOpponent === normalizedViewer)
    ) {
      viewerRole = 'prospective_opponent';
    }
  }

  const canAccept =
    Boolean(normalizedViewer) &&
    status === 'pending' &&
    !isAfterScheduleWindow &&
    normalizedViewer !== creator &&
    opponent === null &&
    (!targetOpponent || targetOpponent === normalizedViewer);

  const canDecline =
    Boolean(normalizedViewer) &&
    status === 'pending' &&
    (normalizedViewer === creator || targetOpponent === normalizedViewer);

  const canPlay =
    Boolean(normalizedViewer) &&
    (status === 'pending' || status === 'accepted') &&
    !isBeforeSchedule &&
    !isAfterScheduleWindow &&
    ((normalizedViewer === creator && !creatorResult) ||
      (normalizedViewer === opponent && !opponentResult));

  const canClaimWinBadge =
    Boolean(normalizedViewer) &&
    status === 'completed' &&
    ((winner === 'creator' && normalizedViewer === creator) ||
      (winner === 'opponent' && normalizedViewer === opponent));

  const questionIds = Array.isArray(json.question_ids)
    ? json.question_ids.filter((q): q is string => typeof q === 'string')
    : [];

  const creatorMeta = identityMap.get(creator);
  const opponentMeta = opponent ? identityMap.get(opponent) : undefined;

  return {
    challengeId: normalizeSuiAddress(objectId),
    creator,
    creatorDisplayName: creatorMeta?.displayName ?? null,
    creatorAvatarUrl: creatorMeta?.avatarUrl ?? null,
    creatorDiscordAvatarUrl: creatorMeta?.discordAvatarUrl ?? null,
    creatorAvatarPreset: creatorMeta?.avatarPreset ?? 'sui_droplet',
    targetOpponent,
    opponent,
    opponentDisplayName: opponent ? opponentMeta?.displayName ?? null : null,
    opponentAvatarUrl: opponent ? opponentMeta?.avatarUrl ?? null : null,
    opponentDiscordAvatarUrl: opponent ? opponentMeta?.discordAvatarUrl ?? null : null,
    opponentAvatarPreset: opponent ? opponentMeta?.avatarPreset ?? 'sui_droplet' : undefined,
    questionIds,
    questionIdsDigestHex: base64ToHex(json.question_ids_digest),
    bankVersion: String(json.bank_version ?? VERIFIER_BANK_VERSION),
    status,
    rawStatus,
    createdAtMs,
    expiresAtMs,
    acceptedAtMs: json.accepted_at_ms ? toNumber(json.accepted_at_ms) : null,
    declinedAtMs: json.declined_at_ms ? toNumber(json.declined_at_ms) : null,
    completedAtMs: json.completed_at_ms ? toNumber(json.completed_at_ms) : null,
    scheduledAtMs,
    windowEndsAtMs,
    scheduledForfeitWinner,
    creatorResult,
    opponentResult,
    winner,
    viewerRole,
    canAccept,
    canDecline,
    canPlay,
    canClaimWinBadge,
  };
}

function parseProfileJson(
  objectId: string,
  json: Record<string, unknown>,
): OnChainPlayerProfile {
  const gamesPlayed = toNumber(json.games_played);
  const totalPoints = Math.round(toNumber(json.total_points) / 10);
  const totalCorrect = toNumber(json.total_correct);
  const weeklyGames = toNumber(json.weekly_games);
  const weeklyPoints = Math.round(toNumber(json.weekly_points) / 10);
  const achievementsMask = toNumber(json.achievements_mask);
  const owner = normalizeSuiAddress(String(json.owner));
  const rawName =
    typeof json.display_name === 'string' ? json.display_name.trim() : '';

  return {
    profileId: normalizeSuiAddress(objectId),
    owner,
    displayName:
      rawName && !isReservedGenericDisplayName(rawName)
        ? rawName
        : `Sui ${formatShortSuiAddress(owner)}`,
    avatarPreset: normalizeAvatarPreset(json.avatar_preset),
    rawAvatarPreset: String(json.avatar_preset || 'sui_droplet'),
    discordHandle:
      typeof json.discord_handle === 'string' ? json.discord_handle : null,
    totalPoints,
    gamesPlayed,
    totalCorrect,
    bestScore: Math.round(toNumber(json.best_score) / 10),
    averageScore: gamesPlayed > 0 ? Math.round(totalPoints / gamesPlayed) : 0,
    overallAccuracy:
      gamesPlayed > 0 ? Math.round((totalCorrect / (gamesPlayed * 10)) * 100) : 0,
    firstCompletedMs: toNumber(json.first_completed_ms),
    weeklyEpoch: toNumber(json.weekly_epoch),
    weeklyPoints,
    weeklyGames,
    weeklyBest: Math.round(toNumber(json.weekly_best) / 10),
    weeklyAverageScore:
      weeklyGames > 0 ? Math.round(weeklyPoints / weeklyGames) : 0,
    achievementsMask,
    unlockedAchievements: decodeAchievements(achievementsMask),
    createdAtMs: toNumber(json.created_at_ms),
  };
}

export function createSuiRouter(options: SuiRouterOptions = {}): Router {
  const router = express.Router();
  const config = options.verifierConfig ?? loadVerifierConfig(process.env);
  const graphqlUrl = getGraphqlUrl(options.graphqlUrl);
  const gql = new SuiGraphQLClient({
    url: graphqlUrl,
    network: 'testnet',
  });
  const replayGuard = new EphemeralTokenReplayGuard();
  const ownedProfileCache = new Map<
    string,
    { fetchedAtMs: number; profile: OnChainPlayerProfile | null }
  >();
  const PROFILE_CACHE_TTL_MS = 15_000;
  const discordHashSalt =
    process.env.DISCORD_LINK_HASH_SALT?.trim() || ephemeralDiscordHashSalt;

  const issueLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    keyPrefix: 'app_verifier_issue',
    message: 'Too many round requests. Please wait a few seconds.',
  });

  const verifyLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    keyPrefix: 'app_verifier_verify',
    message: 'Too many score verification requests. Please wait a few seconds.',
  });

  const readLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 90,
    keyPrefix: 'sui_read',
  });

  const sponsorLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 25,
    keyPrefix: 'sui_sponsor',
    message: 'Too many gas sponsorship requests. Please wait a few seconds.',
  });

  const sponsorService = createSponsorService(
    config.packageId,
    options.sponsorOptions,
  );

  async function fetchGameConfigOnChain(): Promise<{
    onChainVerifierPubkeyHex: string | null;
    attestationTtlMs: number;
    registeredPlayersCount: number;
    usedRoundsCount: number;
    epochId: number | null;
    referenceGasPrice: string | null;
    chainIdentifier: string | null;
  }> {
    const query = `query {
      epoch { epochId referenceGasPrice }
      chainIdentifier
      cfg: object(address: "${config.gameConfigId}") {
        asMoveObject { contents { json } }
      }
    }`;
    const res = await gql.query<{
      epoch?: { epochId?: number; referenceGasPrice?: string };
      chainIdentifier?: string;
      cfg?: { asMoveObject?: { contents?: { json?: Record<string, unknown> } } };
    }>({ query });

    const cfgJson = res.data?.cfg?.asMoveObject?.contents?.json;
    const onChainPubkey = cfgJson?.verifier_pubkey
      ? base64ToHex(cfgJson.verifier_pubkey)
      : null;

    const regPlayers = cfgJson?.registered_players as
      | { size?: string | number }
      | undefined;
    const usedRounds = cfgJson?.used_rounds as
      | { size?: string | number }
      | undefined;

    return {
      onChainVerifierPubkeyHex: onChainPubkey,
      attestationTtlMs: toNumber(cfgJson?.attestation_ttl_ms, 900_000),
      registeredPlayersCount: toNumber(regPlayers?.size, 0),
      usedRoundsCount: toNumber(usedRounds?.size, 0),
      epochId: res.data?.epoch?.epochId ?? null,
      referenceGasPrice: res.data?.epoch?.referenceGasPrice ?? null,
      chainIdentifier: res.data?.chainIdentifier ?? null,
    };
  }

  function resolveZkLoginAppPlayer(
    req: Request,
    zkSession: { suiAddress: string; subHash: string },
  ): PlayerProfile {
    const { token } = extractSessionToken(req);
    const appPlayer = token ? getPlayerBySessionToken(token) : null;
    if (appPlayer && appPlayer.suiAddress === zkSession.suiAddress) {
      return appPlayer;
    }
    try {
      return upsertZkLoginPlayer({
        suiAddress: zkSession.suiAddress,
        subHash: zkSession.subHash,
        currentPlayerId:
          appPlayer && !appPlayer.suiAddress ? appPlayer.id : null,
      });
    } catch {
      return upsertZkLoginPlayer({
        suiAddress: zkSession.suiAddress,
        subHash: zkSession.subHash,
      });
    }
  }

  async function defaultVerifyRoundTransaction(params: {
    txDigest: string;
    expectedPlayer: string;
    expectedRoundId: string;
  }): Promise<VerifiedRoundTxCheckResult> {
    const expectedPlayer = normalizeSuiAddress(params.expectedPlayer);
    const expectedEventType = `${config.packageId}::quickfire::RoundCompletedEvent`;
    const query = `query VerifyRecordedRound($digest: String!) {
      transaction(digest: $digest) {
        digest
        sender { address }
        effects {
          status
          timestamp
          events {
            nodes {
              contents {
                type { repr }
                json
              }
            }
          }
        }
      }
    }`;

    let lastReason = 'Transaction not yet indexed on Sui.';
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 900 * attempt));
      }

      const res = await gql.query<{
        transaction?: {
          digest?: string;
          sender?: { address?: string };
          effects?: {
            status?: string;
            timestamp?: string;
            events?: {
              nodes?: Array<{
                contents?: {
                  type?: { repr?: string };
                  json?: Record<string, unknown>;
                };
              }>;
            };
          };
        } | null;
      }>({
        query,
        variables: { digest: params.txDigest },
      });

      const tx = res.data?.transaction;
      if (!tx || !tx.effects) {
        lastReason = 'Transaction digest was not found on Sui.';
        continue;
      }

      if (tx.effects.status !== 'SUCCESS') {
        return {
          verified: false,
          reason: `Sui transaction did not succeed (status: ${tx.effects.status || 'UNKNOWN'}).`,
        };
      }

      if (tx.sender?.address) {
        const senderNorm = normalizeSuiAddress(tx.sender.address);
        if (senderNorm !== expectedPlayer) {
          return {
            verified: false,
            reason: 'Transaction sender does not match your zkLogin Sui address.',
          };
        }
      }

      const eventNodes = tx.effects.events?.nodes ?? [];
      const matched = eventNodes.find((node) => {
        const typeRepr = node.contents?.type?.repr;
        const json = node.contents?.json;
        if (!typeRepr || !json) return false;
        if (typeRepr !== expectedEventType) return false;
        const evPlayerRaw = typeof json.player === 'string' ? json.player : '';
        let evPlayer = '';
        try {
          evPlayer = normalizeSuiAddress(evPlayerRaw);
        } catch {
          return false;
        }
        if (evPlayer !== expectedPlayer) return false;
        const evRoundId = decodeVectorU8ToUtf8(json.round_id);
        return evRoundId === params.expectedRoundId;
      });

      if (!matched) {
        return {
          verified: false,
          reason:
            'Transaction succeeded, but no matching RoundCompletedEvent was emitted for this round and player.',
        };
      }

      return {
        verified: true,
        verifiedAtIso: tx.effects.timestamp
          ? new Date(tx.effects.timestamp).toISOString()
          : new Date().toISOString(),
      };
    }

    return {
      verified: false,
      reason: lastReason,
    };
  }

  const verifyRoundTx = options.verifyRoundTransaction ?? defaultVerifyRoundTransaction;

  async function fetchOwnedProfile(
    ownerAddress: string,
  ): Promise<OnChainPlayerProfile | null> {
    const normalized = normalizeSuiAddress(ownerAddress);
    const owned = await gql.listOwnedObjects({
      owner: normalized,
      type: `${config.packageId}::quickfire::PlayerProfile`,
      limit: 1,
      include: { json: true },
    });
    const first = owned.objects[0];
    if (!first || !first.json) return null;
    return parseProfileJson(first.objectId, first.json as Record<string, unknown>);
  }

  async function fetchLiveChallenge(
    challengeId: string,
    viewerAddress: string | null,
  ): Promise<OnChainChallengeDetail | null> {
    const normalizedId = normalizeSuiAddress(challengeId);
    const objRes = await gql.getObject({
      objectId: normalizedId,
      include: { json: true },
    });
    const obj = objRes.object;
    if (
      !obj ||
      !obj.json ||
      !obj.type ||
      !obj.type.endsWith('::challenge::Challenge')
    ) {
      return null;
    }

    const raw = obj.json as Record<string, unknown>;
    const addressesToResolve: string[] = [];
    if (typeof raw.creator === 'string') addressesToResolve.push(normalizeSuiAddress(raw.creator));
    if (typeof raw.opponent === 'string') addressesToResolve.push(normalizeSuiAddress(raw.opponent));

    const uniqueAddrs = Array.from(new Set(addressesToResolve));
    const dbIdentities = getPublicIdentitiesBySuiAddresses(uniqueAddrs);
    const identityMap = new Map<string, ResolvedSuiIdentity>();

    await Promise.all(
      uniqueAddrs.map(async (addr) => {
        const dbId = dbIdentities.get(addr.toLowerCase());
        const onChain = await fetchOwnedProfile(addr).catch(() => null);
        identityMap.set(addr, mergeSuiIdentity(addr, dbId, onChain));
      }),
    );

    const schedule = getOnChainChallengeSchedule(normalizedId);
    return parseChallengeJson(
      normalizedId,
      raw,
      viewerAddress,
      identityMap,
      Date.now(),
      schedule,
    );
  }

  // ---------------------------------------------------------------------------
  // Mounted Phase 2 Verifier Routes (/api/verifier/*) with zkLogin Gate
  // ---------------------------------------------------------------------------

  router.get('/api/verifier/health', (_req, res) => {
    const meta = getPublicBankMetadata();
    res.json({
      ok: true,
      service: 'sui-quickfire-verifier',
      suiNetwork: config.suiNetwork,
      packageId: config.packageId,
      gameConfigId: config.gameConfigId,
      leaderboardId: config.leaderboardId,
      bankVersion: meta.bankVersion,
      totalQuestionsCount: meta.totalQuestionsCount,
      activeApprovedCount: meta.activeApprovedCount,
      verifierPubkeyHex: config.verifierPublicKeyHex,
      ephemeralKeys: config.ephemeralKeys,
      roundTokenTtlMs: config.roundTokenTtlMs,
    });
  });

  router.get('/api/verifier/v1/questions/public', readLimiter, (req, res) => {
    const includeRetired = req.query.includeRetired === 'true';
    const meta = getPublicBankMetadata();
    const questions = getPublicQuestionCatalog({ includeRetired });
    res.json({
      bankVersion: meta.bankVersion,
      totalQuestionsCount: meta.totalQuestionsCount,
      activeApprovedCount: meta.activeApprovedCount,
      returnedCount: questions.length,
      categories: meta.categories,
      questions,
    });
  });

  router.post(
    '/api/verifier/v1/rounds/issue',
    issueLimiter,
    async (req: ZkLoginRequest, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawMode = body.mode === undefined ? 'solo_practice' : body.mode;

      if (
        rawMode !== 'solo_practice' &&
        rawMode !== 'solo_ranked' &&
        rawMode !== 'challenge'
      ) {
        res.status(400).json({
          error: 'INVALID_MODE',
          message: 'mode must be "solo_practice", "solo_ranked", or "challenge".',
        });
        return;
      }
      const mode: RoundMode = rawMode;

      let playerAddress: string | null = null;
      let challengeId: string | null = null;
      let questionIds: string[];
      let publicQuestions;
      let optionOrders;
      let questionIdsDigestHex: string | null = null;

      if (mode === 'solo_ranked' || mode === 'challenge') {
        const zkSession = resolveOptionalZkLogin(req);
        if (!zkSession) {
          res.status(401).json({
            error: 'ZKLOGIN_REQUIRED',
            message: `Google zkLogin sign-in is required for "${mode}" rounds.`,
          });
          return;
        }

        if (body.playerAddress !== undefined && body.playerAddress !== null) {
          if (typeof body.playerAddress !== 'string') {
            res.status(400).json({
              error: 'INVALID_PLAYER_ADDRESS',
              message: 'playerAddress must be a hex Sui address string.',
            });
            return;
          }
          let normalizedBodyAddr: string;
          try {
            normalizedBodyAddr = normalizeSuiAddress(body.playerAddress);
          } catch {
            res.status(400).json({
              error: 'INVALID_PLAYER_ADDRESS',
              message: 'Invalid Sui playerAddress format.',
            });
            return;
          }
          if (normalizedBodyAddr !== zkSession.suiAddress) {
            res.status(403).json({
              error: 'PLAYER_IDENTITY_MISMATCH',
              message:
                'Authenticated zkLogin address does not match the requested playerAddress.',
            });
            return;
          }
        }
        // Authoritatively bind server-verified zkLogin Sui address
        playerAddress = zkSession.suiAddress;
      }

      if (mode === 'challenge') {
        if (typeof body.challengeId !== 'string' || !body.challengeId.trim()) {
          res.status(400).json({
            error: 'CHALLENGE_ID_REQUIRED',
            message: 'Challenge mode requires an on-chain challengeId.',
          });
          return;
        }
        try {
          challengeId = normalizeSuiAddress(body.challengeId);
        } catch {
          res.status(400).json({
            error: 'INVALID_CHALLENGE_ID',
            message: 'Invalid Sui challengeId format.',
          });
          return;
        }

        let liveChallenge: OnChainChallengeDetail | null = null;
        try {
          liveChallenge = await fetchLiveChallenge(challengeId, playerAddress);
        } catch (err) {
          res.status(502).json({
            error: 'SUI_TESTNET_UNAVAILABLE',
            message:
              err instanceof Error
                ? `Unable to verify challenge on Sui: ${err.message}`
                : 'Unable to verify challenge on Sui.',
          });
          return;
        }

        if (!liveChallenge) {
          res.status(404).json({
            error: 'CHALLENGE_NOT_FOUND',
            message: 'On-chain challenge object was not found on Sui.',
          });
          return;
        }

        if (liveChallenge.status !== 'pending' && liveChallenge.status !== 'accepted') {
          res.status(409).json({
            error: 'CHALLENGE_NOT_PLAYABLE',
            message: `This challenge is ${liveChallenge.status} and cannot be played.`,
          });
          return;
        }

        const isCreator = playerAddress === liveChallenge.creator;
        const isOpponent = playerAddress === liveChallenge.opponent;
        if (!isCreator && !isOpponent) {
          res.status(403).json({
            error: 'NOT_CHALLENGE_PARTICIPANT',
            message:
              'Accept the challenge on-chain before starting your challenge round.',
          });
          return;
        }

        if (
          (isCreator && liveChallenge.creatorResult) ||
          (isOpponent && liveChallenge.opponentResult)
        ) {
          res.status(409).json({
            error: 'ALREADY_SUBMITTED',
            message: 'You have already submitted an on-chain score for this challenge.',
          });
          return;
        }

        const nowScheduleMs = Date.now();
        if (
          liveChallenge.scheduledAtMs &&
          nowScheduleMs < liveChallenge.scheduledAtMs
        ) {
          res.status(409).json({
            error: 'CHALLENGE_NOT_STARTED_YET',
            message: `This scheduled duel opens at ${new Date(liveChallenge.scheduledAtMs).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`,
          });
          return;
        }
        if (
          liveChallenge.windowEndsAtMs &&
          nowScheduleMs >= liveChallenge.windowEndsAtMs
        ) {
          res.status(410).json({
            error: 'CHALLENGE_WINDOW_CLOSED',
            message: 'The 1-hour scheduled match window has closed.',
          });
          return;
        }

        const built = buildVerifierChallengeRound(liveChallenge.questionIds);
        if (!built.ok) {
          res.status(400).json({ error: 'INVALID_QUESTION_IDS', message: built.error });
          return;
        }
        publicQuestions = built.publicQuestions;
        questionIds = built.questionIds;
        optionOrders = built.optionOrders;
        questionIdsDigestHex = `0x${computeQuestionIdsDigest(questionIds).toString('hex')}`;
      } else {
        const seenIds = Array.isArray(body.seenIds)
          ? body.seenIds.filter((x): x is string => typeof x === 'string').slice(0, 500)
          : [];
        const built = buildVerifierSoloRound(seenIds);
        publicQuestions = built.publicQuestions;
        questionIds = built.questionIds;
        optionOrders = built.optionOrders;
      }

      const iat = Date.now();
      const exp = iat + config.roundTokenTtlMs;
      const roundId =
        mode === 'challenge'
          ? deriveChallengeRoundId(challengeId!, playerAddress!)
          : `rnd_${crypto.randomBytes(12).toString('hex')}`;

      const roundConfig = {
        questionsCount: VERIFIER_QUESTIONS_PER_ROUND,
        questionDurationMs: QUESTION_DURATION_MS,
        pointsPerCorrect: POINTS_PER_CORRECT,
      };

      const roundToken = createRoundToken(
        {
          v: 1,
          jti: crypto.randomUUID(),
          roundId,
          mode,
          bankVersion: VERIFIER_BANK_VERSION,
          questionIds,
          optionOrders,
          roundConfig,
          playerAddress,
          challengeId,
          questionIdsDigestHex,
          iat,
          exp,
        },
        config.roundTokenHmacSecret,
      );

      res.status(201).json({
        roundToken,
        roundId,
        mode,
        bankVersion: VERIFIER_BANK_VERSION,
        issuedAtMs: iat,
        expiresAtMs: exp,
        roundConfig,
        playerAddress,
        challengeId,
        questionIdsDigestHex,
        questions: publicQuestions,
      });
    },
  );

  router.post(
    '/api/verifier/v1/rounds/verify',
    verifyLimiter,
    (req: ZkLoginRequest, res: Response) => {
      const rawBody = req.body;
      if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
        res.status(400).json({ error: 'INVALID_BODY', message: 'JSON object body required.' });
        return;
      }

      const bodyObj = rawBody as Record<string, unknown>;
      const forbiddenTopLevel = containsForbiddenClientScoreFields(bodyObj);
      if (forbiddenTopLevel) {
        res.status(400).json({
          error: 'CLIENT_SCORE_REJECTED',
          message: `Client-calculated field "${forbiddenTopLevel}" is not accepted. Scores are computed server-side.`,
        });
        return;
      }

      const tokenCheck = verifyRoundToken(
        bodyObj.roundToken,
        config.roundTokenHmacSecret,
      );
      if (!tokenCheck.ok) {
        res.status(tokenCheck.code === 'ROUND_TOKEN_EXPIRED' ? 410 : 401).json({
          error: tokenCheck.code,
          message: tokenCheck.error,
        });
        return;
      }

      let activeZkSession: { suiAddress: string; subHash: string } | null = null;
      // Enforce zkLogin authentication for any ranked or challenge attestation
      if (
        tokenCheck.claims.mode === 'solo_ranked' ||
        tokenCheck.claims.mode === 'challenge'
      ) {
        const zkSession = resolveOptionalZkLogin(req);
        if (!zkSession) {
          res.status(401).json({
            error: 'ZKLOGIN_REQUIRED',
            message:
              'Authenticated Google zkLogin session is required to obtain a signed Sui attestation.',
          });
          return;
        }
        if (zkSession.suiAddress !== tokenCheck.claims.playerAddress) {
          res.status(403).json({
            error: 'PLAYER_IDENTITY_MISMATCH',
            message:
              'Authenticated zkLogin address does not match this round token.',
          });
          return;
        }
        activeZkSession = zkSession;
      }

      const sanitizedBody: Record<string, unknown> = {
        ...bodyObj,
        ...(tokenCheck.claims.playerAddress
          ? { playerAddress: tokenCheck.claims.playerAddress }
          : {}),
      };

      const outcome = gradeAndAttestRound({
        rawBody: sanitizedBody,
        config,
        replayGuard,
      });

      if (!outcome.ok) {
        res.status(outcome.status).json({
          error: outcome.code,
          message: outcome.error,
        });
        return;
      }

      let savedGame = null;
      let player: PlayerProfile | null = null;

      if (outcome.mode === 'solo_ranked' && activeZkSession) {
        const resolvedPlayer = resolveZkLoginAppPlayer(req, activeZkSession);
        const completedMs = Date.parse(outcome.result.completedAt);
        const totalMs = Math.max(0, outcome.result.totalTimeMs);
        const startedAt = new Date(
          Math.max(0, (Number.isFinite(completedMs) ? completedMs : Date.now()) - totalMs),
        ).toISOString();

        persistVerifiedVerifierRound({
          roundId: outcome.roundId,
          playerId: resolvedPlayer.id,
          suiAddress: activeZkSession.suiAddress,
          startedAt,
          roundResult: outcome.result,
          questionBankVersion: outcome.bankVersion,
          attestationJson: outcome.attestation
            ? JSON.stringify(outcome.attestation)
            : null,
        });

        savedGame = getPlayerGameDetail(outcome.roundId, resolvedPlayer.id);
        player = getPlayerProfile(resolvedPlayer.id);
      }

      res.status(200).json({
        roundId: outcome.roundId,
        mode: outcome.mode,
        bankVersion: outcome.bankVersion,
        result: outcome.result,
        answersDigestHex: outcome.answersDigestHex,
        attestation: outcome.attestation,
        savedGame,
        player,
      });
    },
  );

  router.get(
    '/api/sui/rounds/:roundId/attestation',
    readLimiter,
    requireZkLogin,
    (req: ZkLoginRequest, res: Response) => {
      const zkSession = req.zkLogin!;
      const roundId = String(req.params.roundId || '').trim();
      if (!roundId || roundId.length > 64) {
        res.status(400).json({
          error: 'INVALID_ROUND_ID',
          message: 'Valid roundId is required.',
        });
        return;
      }

      const player = resolveZkLoginAppPlayer(req, zkSession);
      const record = getVerifiedRoundRecord(roundId, player.id);
      if (!record) {
        res.status(404).json({
          error: 'ROUND_NOT_FOUND',
          message: 'Verified round record was not found for this player.',
        });
        return;
      }

      if (record.onChainStatus === 'confirmed') {
        res.status(409).json({
          error: 'ROUND_ALREADY_CONFIRMED',
          message: 'This round is already confirmed on Sui.',
          txDigest: record.onChainTxDigest,
        });
        return;
      }

      if (!record.onChainAttestationJson) {
        res.status(404).json({
          error: 'ATTESTATION_UNAVAILABLE',
          message: 'No on-chain attestation is available for this round.',
        });
        return;
      }

      let attestation: RoundAttestationPayload;
      try {
        attestation = JSON.parse(
          record.onChainAttestationJson,
        ) as RoundAttestationPayload;
      } catch {
        res.status(500).json({
          error: 'INVALID_STORED_ATTESTATION',
          message: 'Stored attestation payload could not be parsed.',
        });
        return;
      }

      if (
        Date.now() - attestation.payload.issuedAtMs >
        config.attestationTtlMs
      ) {
        res.status(410).json({
          error: 'ATTESTATION_EXPIRED',
          message:
            'The 15-minute on-chain attestation window for this round expired. Your verified score remains saved in your profile and off-chain standings.',
        });
        return;
      }

      res.json({
        roundId: record.id,
        onChainStatus: record.onChainStatus,
        attestation,
      });
    },
  );

  router.post(
    '/api/sui/rounds/:roundId/status',
    verifyLimiter,
    requireZkLogin,
    (req: ZkLoginRequest, res: Response) => {
      const zkSession = req.zkLogin!;
      const roundId = String(req.params.roundId || '').trim();
      if (!roundId || roundId.length > 64) {
        res.status(400).json({
          error: 'INVALID_ROUND_ID',
          message: 'Valid roundId is required.',
        });
        return;
      }

      const rawStatus = req.body?.status;
      if (
        rawStatus !== 'pending' &&
        rawStatus !== 'recording' &&
        rawStatus !== 'delayed' &&
        rawStatus !== 'failed'
      ) {
        res.status(400).json({
          error: 'INVALID_STATUS',
          message:
            'status must be "pending", "recording", "delayed", or "failed". Confirmation requires /confirm.',
        });
        return;
      }

      const player = resolveZkLoginAppPlayer(req, zkSession);
      const record = getVerifiedRoundRecord(roundId, player.id);
      if (!record) {
        res.status(404).json({
          error: 'ROUND_NOT_FOUND',
          message: 'Verified round record was not found.',
        });
        return;
      }

      if (record.onChainStatus === 'confirmed') {
        res.json({
          game: getPlayerGameDetail(record.id, player.id),
          player: getPlayerProfile(player.id),
        });
        return;
      }

      const errorText =
        typeof req.body?.error === 'string' && req.body.error.trim()
          ? req.body.error.trim()
          : null;

      const game = updateGameOnChainStatus({
        gameId: record.id,
        playerId: player.id,
        status: rawStatus,
        error: errorText,
      });

      res.json({
        game,
        player: getPlayerProfile(player.id),
      });
    },
  );

  router.post(
    '/api/sui/rounds/:roundId/confirm',
    verifyLimiter,
    requireZkLogin,
    async (req: ZkLoginRequest, res: Response) => {
      const zkSession = req.zkLogin!;
      const roundId = String(req.params.roundId || '').trim();
      const txDigest =
        typeof req.body?.txDigest === 'string' ? req.body.txDigest.trim() : '';

      if (!roundId || roundId.length > 64) {
        res.status(400).json({
          error: 'INVALID_ROUND_ID',
          message: 'Valid roundId is required.',
        });
        return;
      }

      if (!/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(txDigest)) {
        res.status(400).json({
          error: 'INVALID_TX_DIGEST',
          message: 'A valid Base58 Sui transaction digest is required.',
        });
        return;
      }

      const player = resolveZkLoginAppPlayer(req, zkSession);
      const record = getVerifiedRoundRecord(roundId, player.id);
      if (!record) {
        res.status(404).json({
          error: 'ROUND_NOT_FOUND',
          message: 'Verified round record was not found.',
        });
        return;
      }

      if (record.onChainStatus === 'confirmed') {
        if (record.onChainTxDigest === txDigest) {
          res.json({
            confirmed: true,
            game: getPlayerGameDetail(record.id, player.id),
            player: getPlayerProfile(player.id),
          });
          return;
        }
        res.status(409).json({
          error: 'ROUND_ALREADY_CONFIRMED',
          message: 'This round has already been confirmed with another transaction digest.',
        });
        return;
      }

      let check: VerifiedRoundTxCheckResult;
      try {
        check = await verifyRoundTx({
          txDigest,
          expectedPlayer: zkSession.suiAddress,
          expectedRoundId: record.onChainRoundId || record.id,
        });
      } catch (err) {
        res.status(502).json({
          error: 'SUI_TESTNET_UNAVAILABLE',
          message:
            err instanceof Error
              ? `Unable to verify transaction on Sui: ${err.message}`
              : 'Unable to verify transaction on Sui.',
        });
        return;
      }

      if (!check.verified) {
        updateGameOnChainStatus({
          gameId: record.id,
          playerId: player.id,
          status: 'failed',
          error: check.reason || 'On-chain transaction verification failed.',
        });
        res.status(400).json({
          error: 'TX_VERIFICATION_FAILED',
          message:
            check.reason ||
            'The Sui transaction did not emit a matching confirmed RoundCompletedEvent.',
        });
        return;
      }

      const confirmedGame = markGameOnChainConfirmed({
        gameId: record.id,
        playerId: player.id,
        suiAddress: zkSession.suiAddress,
        txDigest,
        verifiedAt: check.verifiedAtIso,
      });

      res.json({
        confirmed: true,
        game: confirmedGame,
        player: getPlayerProfile(player.id),
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Sui Testnet Read & Prepare API (/api/sui/*)
  // ---------------------------------------------------------------------------

  router.get('/api/sui/status', readLimiter, async (_req, res) => {
    const meta = getPublicBankMetadata();
    const zkStatus = getZkLoginConfigStatus();
    try {
      const chainInfo = await fetchGameConfigOnChain();
      const verifierKeyMatchesOnChain =
        Boolean(chainInfo.onChainVerifierPubkeyHex) &&
        chainInfo.onChainVerifierPubkeyHex === config.verifierPublicKeyHex.toLowerCase();

      const payload: SuiNetworkStatus = {
        network: 'testnet',
        packageId: config.packageId,
        gameConfigId: config.gameConfigId,
        leaderboardId: config.leaderboardId,
        clockId: SUI_CLOCK_ID,
        chainIdentifier: chainInfo.chainIdentifier,
        epochId: chainInfo.epochId,
        referenceGasPrice: chainInfo.referenceGasPrice,
        verifierPubkeyHex: config.verifierPublicKeyHex,
        onChainVerifierPubkeyHex: chainInfo.onChainVerifierPubkeyHex,
        verifierKeyMatchesOnChain,
        ephemeralVerifierKeys: config.ephemeralKeys,
        attestationTtlMs: chainInfo.attestationTtlMs,
        registeredPlayersCount: chainInfo.registeredPlayersCount,
        usedRoundsCount: chainInfo.usedRoundsCount,
        bankVersion: meta.bankVersion,
        totalQuestionsCount: meta.totalQuestionsCount,
        activeApprovedCount: meta.activeApprovedCount,
        zkLogin: {
          googleConfigured: zkStatus.googleConfigured,
          proverConfigured: zkStatus.proverConfigured,
          hasPersistentSaltSecret: zkStatus.hasPersistentSaltSecret,
        },
        gasSponsorship: sponsorService.getStatus(),
      };
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: 'SUI_TESTNET_UNAVAILABLE',
        message:
          err instanceof Error
            ? `Failed to read Sui state: ${err.message}`
            : 'Failed to read Sui state.',
      });
    }
  });

  router.get('/api/sui/leaderboard', readLimiter, async (req: ZkLoginRequest, res) => {
    const scopeParam = req.query.scope === 'weekly' ? 'weekly' : 'all_time';
    const scope: LeaderboardScope = scopeParam;
    const zkSession = resolveOptionalZkLogin(req);

    let currentAddress: string | null = zkSession?.suiAddress ?? null;
    if (!currentAddress && typeof req.query.player === 'string' && req.query.player.trim()) {
      try {
        currentAddress = normalizeSuiAddress(req.query.player);
      } catch {
        currentAddress = null;
      }
    }

    try {
      const objRes = await gql.getObject({
        objectId: config.leaderboardId,
        include: { json: true },
      });

      const json = objRes.object?.json as Record<string, unknown> | undefined;
      if (!json) {
        res.status(404).json({
          error: 'LEADERBOARD_NOT_FOUND',
          message: 'LeaderboardRegistry object not found on Sui.',
        });
        return;
      }

      const nowMs = Date.now();
      const currentWeekEpoch = getUtcWeekEpoch(nowMs);
      const onChainWeeklyEpoch = toNumber(json.weekly_epoch, 0);

      const rawList =
        scope === 'weekly'
          ? onChainWeeklyEpoch === currentWeekEpoch && Array.isArray(json.weekly_top)
            ? json.weekly_top
            : []
          : Array.isArray(json.all_time_top)
            ? json.all_time_top
            : [];

      const rankedAddresses = rawList
        .map((rawItem) => {
          const item = (rawItem ?? {}) as Record<string, unknown>;
          return item.player ? normalizeSuiAddress(String(item.player)) : '';
        })
        .filter(Boolean);
      const dbIdentityByAddr = getPublicIdentitiesBySuiAddresses(rankedAddresses);

      const entries: OnChainLeaderboardEntry[] = rawList.map((rawItem, idx) => {
        const item = (rawItem ?? {}) as Record<string, unknown>;
        const playerAddr = normalizeSuiAddress(String(item.player));
        const dbIdentity = dbIdentityByAddr.get(playerAddr.toLowerCase());
        const onChainRawName =
          typeof item.display_name === 'string' ? item.display_name.trim() : '';
        const cleanOnChainName =
          onChainRawName && !isReservedGenericDisplayName(onChainRawName)
            ? onChainRawName
            : null;
        const onChainPreset = normalizeAvatarPreset(item.avatar_preset);

        if (dbIdentity && (cleanOnChainName || onChainPreset !== 'sui_droplet')) {
          try {
            hydratePlayerFromOnChainProfile(playerAddr, {
              displayName: cleanOnChainName,
              avatarPreset: onChainPreset,
            });
          } catch {
            // Best-effort DB hydration during read
          }
        }

        const dbName = dbIdentity?.effectiveDisplayName?.trim() || null;
        const dbIsGenericShort = Boolean(
          dbName &&
            (dbName.startsWith('Sui 0x') || isReservedGenericDisplayName(dbName)),
        );
        const resolvedDisplayName =
          dbName && !dbIsGenericShort
            ? dbName
            : cleanOnChainName || dbName || `Sui ${formatShortSuiAddress(playerAddr)}`;

        const totalPoints = Math.round(toNumber(item.total_points) / 10);
        const gamesPlayed = toNumber(item.games_played);
        const totalCorrect = toNumber(item.total_correct);
        return {
          rank: idx + 1,
          player: playerAddr,
          displayName: resolvedDisplayName,
          avatarPreset: resolveCombinedAvatarPreset(dbIdentity, onChainPreset),
          rawAvatarPreset: String(item.avatar_preset || 'sui_droplet'),
          avatarUrl: dbIdentity?.avatarUrl ?? null,
          discordAvatarUrl: dbIdentity?.discordAvatarUrl ?? null,
          discordHandle:
            typeof item.discord_handle === 'string'
              ? item.discord_handle
              : dbIdentity?.discordUsername ?? null,
          totalPoints,
          gamesPlayed,
          totalCorrect,
          averageScore: gamesPlayed > 0 ? Math.round(totalPoints / gamesPlayed) : 0,
          bestScore: Math.round(toNumber(item.best_score) / 10),
          overallAccuracy:
            gamesPlayed > 0
              ? Math.round((totalCorrect / (gamesPlayed * 10)) * 100)
              : 0,
          firstCompletedMs: toNumber(item.first_completed_ms),
          isCurrentPlayer: Boolean(currentAddress && currentAddress === playerAddr),
        };
      });

      const myEntry = entries.find((e) => e.isCurrentPlayer) ?? null;

      const response: OnChainLeaderboardResponse = {
        scope,
        network: 'testnet',
        leaderboardId: config.leaderboardId,
        weeklyEpoch: onChainWeeklyEpoch,
        currentUtcWeekEpoch: currentWeekEpoch,
        weekWindow: getCurrentUtcWeekWindow(nowMs),
        tieBreakRule:
          'Ranked on-chain by Total Points, then Average Score, then Best Score, then earliest first completion.',
        totalRankedPlayers: entries.length,
        entries,
        myEntry,
      };
      res.json(response);
    } catch (err) {
      res.status(502).json({
        error: 'SUI_TESTNET_UNAVAILABLE',
        message:
          err instanceof Error
            ? `Unable to read on-chain leaderboard: ${err.message}`
            : 'Unable to read on-chain leaderboard.',
      });
    }
  });

  router.get('/api/sui/profile/:address?', readLimiter, async (req: ZkLoginRequest, res) => {
    const zkSession = resolveOptionalZkLogin(req);
    const rawAddr = req.params.address || zkSession?.suiAddress || '';
    if (!rawAddr) {
      res.status(400).json({
        error: 'ADDRESS_REQUIRED',
        message: 'Provide a Sui address or sign in with Google zkLogin.',
      });
      return;
    }

    let normalizedAddr: string;
    try {
      normalizedAddr = normalizeSuiAddress(rawAddr);
    } catch {
      res.status(400).json({
        error: 'INVALID_ADDRESS',
        message: 'Invalid Sui address format.',
      });
      return;
    }

    try {
      const profile = await fetchOwnedProfile(normalizedAddr);
      ownedProfileCache.set(normalizedAddr.toLowerCase(), {
        fetchedAtMs: Date.now(),
        profile,
      });
      if (profile) {
        try {
          hydratePlayerFromOnChainProfile(normalizedAddr, {
            displayName: profile.displayName,
            avatarPreset: profile.avatarPreset,
          });
        } catch {
          // Best-effort hydration if player row exists
        }
      }
      res.json({
        address: normalizedAddr,
        exists: Boolean(profile),
        profile,
      });
    } catch (err) {
      res.status(502).json({
        error: 'SUI_TESTNET_UNAVAILABLE',
        message:
          err instanceof Error
            ? `Unable to fetch on-chain profile: ${err.message}`
            : 'Unable to fetch on-chain profile.',
      });
    }
  });

  router.get('/api/sui/challenges', readLimiter, async (req: ZkLoginRequest, res) => {
    const zkSession = resolveOptionalZkLogin(req);
    let filterAddress: string | null = zkSession?.suiAddress ?? null;
    if (!filterAddress && typeof req.query.player === 'string' && req.query.player.trim()) {
      try {
        filterAddress = normalizeSuiAddress(req.query.player);
      } catch {
        filterAddress = null;
      }
    }

    try {
      const evQuery = `query {
        events(
          filter: { type: "${config.packageId}::challenge::ChallengeCreatedEvent" }
          last: 25
        ) {
          nodes {
            contents { json }
          }
        }
      }`;
      const evRes = await gql.query<{
        events?: {
          nodes?: Array<{ contents?: { json?: Record<string, unknown> } }>;
        };
      }>({ query: evQuery });

      const ids = Array.from(
        new Set(
          (evRes.data?.events?.nodes ?? [])
            .map((node) => node.contents?.json?.challenge_id)
            .filter((id): id is string => typeof id === 'string')
            .map((id) => normalizeSuiAddress(id)),
        ),
      ).reverse();

      if (ids.length === 0) {
        res.json({ challenges: [] });
        return;
      }

      const objectsRes = await gql.getObjects({
        objectIds: ids,
        include: { json: true },
      });

      const validRaws = objectsRes.objects
        .filter(
          (o): o is Exclude<typeof o, Error> =>
            Boolean(o) &&
            !(o instanceof Error) &&
            Boolean(o.json) &&
            Boolean(o.type?.endsWith('::challenge::Challenge')),
        )
        .map((o) => ({
          id: o.objectId,
          json: o.json as Record<string, unknown>,
        }));

      const participantAddresses: string[] = [];
      for (const item of validRaws) {
        if (typeof item.json.creator === 'string') {
          participantAddresses.push(normalizeSuiAddress(item.json.creator));
        }
        if (typeof item.json.opponent === 'string') {
          participantAddresses.push(normalizeSuiAddress(item.json.opponent));
        }
      }

      const uniqueParticipantAddrs = Array.from(new Set(participantAddresses));
      const dbIdentities = getPublicIdentitiesBySuiAddresses(uniqueParticipantAddrs);
      const identityMap = new Map<string, ResolvedSuiIdentity>();
      const nowCacheMs = Date.now();
      await Promise.all(
        uniqueParticipantAddrs.map(async (addr) => {
          const lower = addr.toLowerCase();
          const dbId = dbIdentities.get(lower);
          const dbNeedsOnChainFallback =
            !dbId ||
            dbId.effectiveDisplayName.startsWith('Sui 0x') ||
            isReservedGenericDisplayName(dbId.effectiveDisplayName) ||
            dbId.customAvatarPreset === 'sui_droplet';

          let onChainProfile: OnChainPlayerProfile | null = null;
          if (dbNeedsOnChainFallback) {
            const cached = ownedProfileCache.get(lower);
            if (cached && nowCacheMs - cached.fetchedAtMs < PROFILE_CACHE_TTL_MS) {
              onChainProfile = cached.profile;
            } else {
              onChainProfile = await fetchOwnedProfile(addr).catch(() => null);
              ownedProfileCache.set(lower, {
                fetchedAtMs: nowCacheMs,
                profile: onChainProfile,
              });
              if (onChainProfile && dbId) {
                try {
                  hydratePlayerFromOnChainProfile(addr, {
                    displayName: onChainProfile.displayName,
                    avatarPreset: onChainProfile.avatarPreset,
                  });
                } catch {
                  // Best-effort hydration
                }
              }
            }
          }
          identityMap.set(addr, mergeSuiIdentity(addr, dbId, onChainProfile));
        }),
      );

      const scheduleById = getOnChainChallengeSchedulesByIds(
        validRaws.map((r) => r.id),
      );
      const parsed = validRaws.map(({ id, json }) =>
        parseChallengeJson(
          id,
          json,
          filterAddress,
          identityMap,
          Date.now(),
          scheduleById.get(id.trim().toLowerCase()) ?? null,
        ),
      );

      const visible = filterAddress
        ? parsed.filter(
            (c) =>
              c.creator === filterAddress ||
              c.opponent === filterAddress ||
              c.targetOpponent === filterAddress ||
              (c.status === 'pending' && c.targetOpponent === null),
          )
        : parsed;

      visible.sort((a, b) => b.createdAtMs - a.createdAtMs);
      res.json({ challenges: visible });
    } catch (err) {
      res.status(502).json({
        error: 'SUI_TESTNET_UNAVAILABLE',
        message:
          err instanceof Error
            ? `Unable to fetch on-chain challenges: ${err.message}`
            : 'Unable to fetch on-chain challenges.',
      });
    }
  });

  router.get('/api/sui/challenges/:challengeId', readLimiter, async (req: ZkLoginRequest, res) => {
    let challengeId: string;
    try {
      challengeId = normalizeSuiAddress(req.params.challengeId);
    } catch {
      res.status(400).json({
        error: 'INVALID_CHALLENGE_ID',
        message: 'Invalid Sui challenge object ID.',
      });
      return;
    }

    const zkSession = resolveOptionalZkLogin(req);
    try {
      const challenge = await fetchLiveChallenge(
        challengeId,
        zkSession?.suiAddress ?? null,
      );
      if (!challenge) {
        res.status(404).json({
          error: 'CHALLENGE_NOT_FOUND',
          message: 'On-chain challenge was not found on Sui.',
        });
        return;
      }
      res.json({ challenge });
    } catch (err) {
      res.status(502).json({
        error: 'SUI_TESTNET_UNAVAILABLE',
        message:
          err instanceof Error
            ? `Unable to load on-chain challenge: ${err.message}`
            : 'Unable to load on-chain challenge.',
      });
    }
  });

  router.post(
    '/api/sui/challenges/prepare',
    issueLimiter,
    requireZkLogin,
    (_req: Request, res: Response) => {
      // Selects 10 balanced approved question IDs server-side without revealing answer keys
      const built = buildVerifierSoloRound([]);
      const questionIdsDigestHex = `0x${computeQuestionIdsDigest(built.questionIds).toString('hex')}`;
      res.json({
        questionIds: built.questionIds,
        bankVersion: VERIFIER_BANK_VERSION,
        questionIdsDigestHex,
      });
    },
  );

  router.post(
    '/api/sui/challenges/:challengeId/schedule',
    verifyLimiter,
    requireZkLogin,
    async (req: ZkLoginRequest, res: Response) => {
      const zkSession = req.zkLogin!;
      let challengeId: string;
      try {
        challengeId = normalizeSuiAddress(req.params.challengeId);
      } catch {
        res.status(400).json({
          error: 'INVALID_CHALLENGE_ID',
          message: 'Invalid Sui challenge object ID.',
        });
        return;
      }

      const rawScheduledAt = req.body?.scheduledAt;
      if (typeof rawScheduledAt !== 'string' || !rawScheduledAt.trim()) {
        res.status(400).json({
          error: 'INVALID_SCHEDULE',
          message: 'scheduledAt ISO timestamp is required.',
        });
        return;
      }
      const scheduledAtMs = Date.parse(rawScheduledAt);
      const nowMs = Date.now();
      if (!Number.isFinite(scheduledAtMs)) {
        res.status(400).json({
          error: 'INVALID_SCHEDULE',
          message: 'Invalid scheduled match date/time.',
        });
        return;
      }
      if (scheduledAtMs < nowMs - 1000 * 60 * 5) {
        res.status(400).json({
          error: 'INVALID_SCHEDULE',
          message: 'Scheduled match time cannot be in the past.',
        });
        return;
      }
      if (scheduledAtMs > nowMs + 1000 * 60 * 60 * 24 * 14) {
        res.status(400).json({
          error: 'INVALID_SCHEDULE',
          message: 'Scheduled match time must be within the next 14 days.',
        });
        return;
      }

      let liveChallenge: OnChainChallengeDetail | null = null;
      try {
        liveChallenge = await fetchLiveChallenge(challengeId, zkSession.suiAddress);
      } catch (err) {
        res.status(502).json({
          error: 'SUI_TESTNET_UNAVAILABLE',
          message:
            err instanceof Error
              ? `Unable to verify challenge on Sui: ${err.message}`
              : 'Unable to verify challenge on Sui.',
        });
        return;
      }

      if (!liveChallenge) {
        res.status(404).json({
          error: 'CHALLENGE_NOT_FOUND',
          message: 'On-chain challenge was not found on Sui.',
        });
        return;
      }
      if (liveChallenge.creator !== zkSession.suiAddress) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only the duel creator can set the scheduled match time.',
        });
        return;
      }
      if (
        (liveChallenge.status !== 'pending' &&
          liveChallenge.status !== 'accepted') ||
        liveChallenge.creatorResult ||
        liveChallenge.opponentResult
      ) {
        res.status(409).json({
          error: 'SCHEDULE_LOCKED',
          message:
            'Schedule can only be set before either player submits a score.',
        });
        return;
      }

      upsertOnChainChallengeSchedule({
        challengeId,
        creatorAddress: zkSession.suiAddress,
        scheduledAtMs,
        windowEndsAtMs: scheduledAtMs + SCHEDULED_CHALLENGE_GRACE_WINDOW_MS,
      });

      const updated = await fetchLiveChallenge(challengeId, zkSession.suiAddress);
      res.json({ challenge: updated ?? liveChallenge });
    },
  );

  router.post(
    '/api/sui/discord-link/attest',
    verifyLimiter,
    requireAuth,
    requireZkLogin,
    (req: AuthenticatedRequest & ZkLoginRequest, res: Response) => {
      const discordPlayer = req.player!;
      if (!discordPlayer.discordUserId || !discordPlayer.discordUsername) {
        res.status(400).json({
          error: 'DISCORD_REQUIRED',
          message:
            'Connect your Discord account before generating an on-chain Discord link attestation.',
        });
        return;
      }
      const zkSession = req.zkLogin!;
      const nowMs = Date.now();

      // Hash discordUserId server-side with salt so raw Discord IDs never appear on-chain
      const discordIdHash = sha256(
        Buffer.from(`${discordHashSalt}:${discordPlayer.discordUserId}`, 'utf8'),
      );
      const discordHandle = discordPlayer.discordUsername.slice(0, 64);

      let discordAvatarHash = '';
      if (discordPlayer.discordAvatarUrl) {
        const seg = discordPlayer.discordAvatarUrl.split('/').pop() || '';
        discordAvatarHash = seg.split('?')[0].slice(0, 128);
      }

      const bcsBytes = encodeDiscordAttestation({
        configId: config.gameConfigId,
        player: zkSession.suiAddress,
        discordIdHash,
        discordHandle,
        discordAvatarHash,
        issuedAtMs: nowMs,
      });
      const sigBytes = signAttestationBytes(config.verifierPrivateKey, bcsBytes);

      res.json({
        kind: 'DiscordLinkAttestation',
        configId: config.gameConfigId,
        verifierPubkeyHex: config.verifierPublicKeyHex,
        bcsHex: `0x${bcsBytes.toString('hex')}`,
        signatureHex: `0x${sigBytes.toString('hex')}`,
        payload: {
          player: zkSession.suiAddress,
          discordIdHashHex: `0x${discordIdHash.toString('hex')}`,
          discordHandle,
          discordAvatarHash,
          issuedAtMs: nowMs,
        },
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Sui Testnet Sponsored Gas Endpoints (/api/sui/sponsor*)
  // ---------------------------------------------------------------------------

  router.post(
    '/api/sui/sponsor',
    sponsorLimiter,
    requireZkLogin,
    async (req: ZkLoginRequest, res: Response) => {
      const zkSession = req.zkLogin!;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const transactionKindBytes =
        typeof body.transactionKindBytes === 'string'
          ? body.transactionKindBytes
          : '';
      const jwt = typeof body.jwt === 'string' ? body.jwt : undefined;

      try {
        const result = await sponsorService.sponsorTransaction({
          transactionKindBytes,
          senderAddress: zkSession.suiAddress,
          jwt,
        });
        res.json(result);
      } catch (err) {
        if (err instanceof SponsorError) {
          res.status(err.status).json({
            error: err.code,
            message: err.message,
          });
          return;
        }
        res.status(502).json({
          error: 'SPONSOR_FAILED',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to sponsor Sui transaction.',
        });
      }
    },
  );

  router.post(
    '/api/sui/sponsor/execute',
    sponsorLimiter,
    requireZkLogin,
    async (req: ZkLoginRequest, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const digest = typeof body.digest === 'string' ? body.digest.trim() : '';
      const signature =
        typeof body.signature === 'string' ? body.signature.trim() : '';

      if (!digest || !signature) {
        res.status(400).json({
          error: 'INVALID_SPONSOR_EXECUTION_INPUT',
          message: 'Expected digest and user signature.',
        });
        return;
      }

      try {
        const executed = await sponsorService.executeEnokiSponsored({
          digest,
          signature,
        });
        res.json(executed);
      } catch (err) {
        if (err instanceof SponsorError) {
          res.status(err.status).json({
            error: err.code,
            message: err.message,
          });
          return;
        }
        res.status(502).json({
          error: 'SPONSOR_EXECUTE_FAILED',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to execute sponsored Sui transaction.',
        });
      }
    },
  );

  return router;
}
