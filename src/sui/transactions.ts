import { Transaction } from '@mysten/sui/transactions';
import type {
  AvatarPresetId,
  ChallengeScoreAttestationPayload,
  DiscordLinkAttestationPayload,
  RoundAttestationPayload,
} from '../types/game';
import {
  SUI_CLOCK_ID,
  SUI_TESTNET_GAME_CONFIG_ID,
  SUI_TESTNET_LEADERBOARD_ID,
  SUI_TESTNET_PACKAGE_ID,
} from './constants';

export interface SuiContractIds {
  packageId: string;
  gameConfigId: string;
  leaderboardId: string;
  clockId: string;
}

export const DEFAULT_CONTRACT_IDS: SuiContractIds = {
  packageId: SUI_TESTNET_PACKAGE_ID,
  gameConfigId: SUI_TESTNET_GAME_CONFIG_ID,
  leaderboardId: SUI_TESTNET_LEADERBOARD_ID,
  clockId: SUI_CLOCK_ID,
};

export function hexToBytes(hex: string): number[] {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error(`Invalid hex string: ${hex}`);
  }
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 2) {
    out.push(Number.parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

export function buildCreateProfileTx(params: {
  displayName: string;
  avatarPreset: AvatarPresetId | string;
  invitedBy?: string | null;
  ids?: SuiContractIds;
}): Transaction {
  const ids = params.ids ?? DEFAULT_CONTRACT_IDS;
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::quickfire::create_profile`,
    arguments: [
      tx.object(ids.gameConfigId),
      tx.pure.string(params.displayName.trim().slice(0, 40) || 'Quickfire Player'),
      tx.pure.string(params.avatarPreset || 'sui_droplet'),
      tx.pure.option('address', params.invitedBy || null),
      tx.object(ids.clockId),
    ],
  });
  return tx;
}

export function buildSubmitVerifiedRoundTx(params: {
  profileId: string;
  attestation: RoundAttestationPayload;
  ids?: SuiContractIds;
}): Transaction {
  const ids = params.ids ?? DEFAULT_CONTRACT_IDS;
  const { payload, signatureHex } = params.attestation;
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::quickfire::submit_verified_round`,
    arguments: [
      tx.object(ids.gameConfigId),
      tx.object(params.profileId),
      tx.object(ids.leaderboardId),
      tx.pure.vector('u8', hexToBytes(payload.roundIdHex)),
      tx.pure.u64(payload.score),
      tx.pure.u8(payload.correctCount),
      tx.pure.u8(payload.accuracyPct),
      tx.pure.u64(payload.totalTimeMs),
      tx.pure.vector('u8', hexToBytes(payload.bankVersionHex)),
      tx.pure.vector('u8', hexToBytes(payload.answersDigestHex)),
      tx.pure.u64(payload.issuedAtMs),
      tx.pure.vector('u8', hexToBytes(signatureHex)),
      tx.object(ids.clockId),
    ],
  });
  return tx;
}

export function buildUpdateProfilePreferencesTx(params: {
  profileId: string;
  displayName: string;
  avatarPreset: AvatarPresetId | string;
  ids?: SuiContractIds;
}): Transaction {
  const ids = params.ids ?? DEFAULT_CONTRACT_IDS;
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::quickfire::update_profile_preferences`,
    arguments: [
      tx.object(params.profileId),
      tx.object(ids.leaderboardId),
      tx.pure.string(params.displayName.trim().slice(0, 40)),
      tx.pure.string(params.avatarPreset),
      tx.object(ids.clockId),
    ],
  });
  return tx;
}

export function buildLinkDiscordTx(params: {
  profileId: string;
  attestation: DiscordLinkAttestationPayload;
  ids?: SuiContractIds;
}): Transaction {
  const ids = params.ids ?? DEFAULT_CONTRACT_IDS;
  const { payload, signatureHex } = params.attestation;
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::quickfire::link_discord`,
    arguments: [
      tx.object(ids.gameConfigId),
      tx.object(params.profileId),
      tx.object(ids.leaderboardId),
      tx.pure.vector('u8', hexToBytes(payload.discordIdHashHex)),
      tx.pure.string(payload.discordHandle),
      tx.pure.string(payload.discordAvatarHash),
      tx.pure.u64(payload.issuedAtMs),
      tx.pure.vector('u8', hexToBytes(signatureHex)),
      tx.object(ids.clockId),
    ],
  });
  return tx;
}

export function buildCreateChallengeTx(params: {
  creatorProfileId: string;
  questionIds: string[];
  bankVersion: string;
  targetOpponent?: string | null;
  ids?: SuiContractIds;
}): Transaction {
  const ids = params.ids ?? DEFAULT_CONTRACT_IDS;
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::challenge::create_challenge`,
    arguments: [
      tx.object(params.creatorProfileId),
      tx.pure.vector('string', params.questionIds),
      tx.pure.string(params.bankVersion),
      tx.pure.option('address', params.targetOpponent || null),
      tx.object(ids.clockId),
    ],
  });
  return tx;
}

export function buildAcceptChallengeTx(params: {
  challengeId: string;
  opponentProfileId: string;
  ids?: SuiContractIds;
}): Transaction {
  const ids = params.ids ?? DEFAULT_CONTRACT_IDS;
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::challenge::accept_challenge`,
    arguments: [
      tx.object(params.challengeId),
      tx.object(params.opponentProfileId),
      tx.object(ids.clockId),
    ],
  });
  return tx;
}

export function buildDeclineChallengeTx(params: {
  challengeId: string;
  ids?: SuiContractIds;
}): Transaction {
  const ids = params.ids ?? DEFAULT_CONTRACT_IDS;
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::challenge::decline_challenge`,
    arguments: [tx.object(params.challengeId), tx.object(ids.clockId)],
  });
  return tx;
}

export function buildSubmitChallengeScoreTx(params: {
  challengeId: string;
  profileId: string;
  attestation: ChallengeScoreAttestationPayload;
  ids?: SuiContractIds;
}): Transaction {
  const ids = params.ids ?? DEFAULT_CONTRACT_IDS;
  const { payload, signatureHex } = params.attestation;
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::challenge::submit_challenge_score`,
    arguments: [
      tx.object(ids.gameConfigId),
      tx.object(params.challengeId),
      tx.object(params.profileId),
      tx.object(ids.leaderboardId),
      tx.pure.vector('u8', hexToBytes(payload.roundIdHex)),
      tx.pure.u64(payload.score),
      tx.pure.u8(payload.correctCount),
      tx.pure.u8(payload.accuracyPct),
      tx.pure.u64(payload.totalTimeMs),
      tx.pure.vector('u8', hexToBytes(payload.answersDigestHex)),
      tx.pure.u64(payload.issuedAtMs),
      tx.pure.vector('u8', hexToBytes(signatureHex)),
      tx.object(ids.clockId),
    ],
  });
  return tx;
}

export function buildClaimChallengeWinBadgeTx(params: {
  challengeId: string;
  profileId: string;
  ids?: SuiContractIds;
}): Transaction {
  const ids = params.ids ?? DEFAULT_CONTRACT_IDS;
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::challenge::claim_challenge_win_badge`,
    arguments: [
      tx.object(params.challengeId),
      tx.object(params.profileId),
      tx.object(ids.clockId),
    ],
  });
  return tx;
}
