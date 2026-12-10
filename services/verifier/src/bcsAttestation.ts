import crypto from 'node:crypto';
import { normalizeSuiAddress } from './config.ts';

export const DOMAIN_ROUND_V1 = 'SUI_QUICKFIRE_ROUND_V1';
export const DOMAIN_DISCORD_V1 = 'SUI_QUICKFIRE_DISCORD_V1';
export const DOMAIN_CHALLENGE_V1 = 'SUI_QUICKFIRE_CHALLENGE_V1';

export function uleb128(value: number): Buffer {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid uleb128 value: ${value}`);
  }
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return Buffer.from(out);
}

export function bcsVecU8(bytes: Buffer | Uint8Array): Buffer {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return Buffer.concat([uleb128(buf.length), buf]);
}

export function bcsString(str: string): Buffer {
  return bcsVecU8(Buffer.from(str, 'utf8'));
}

export function bcsAddress(hexAddress: string): Buffer {
  const normalized = normalizeSuiAddress(hexAddress);
  return Buffer.from(normalized.slice(2), 'hex');
}

export function bcsU8(value: number): Buffer {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new Error(`Invalid u8 value: ${value}`);
  }
  return Buffer.from([value]);
}

export function bcsU64(value: number | bigint): Buffer {
  const bi = typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
  if (bi < 0n || bi > 0xffff_ffff_ffff_ffffn) {
    throw new Error(`Invalid u64 value: ${value}`);
  }
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(bi);
  return buf;
}

export function bcsVecString(items: readonly string[]): Buffer {
  return Buffer.concat([uleb128(items.length), ...items.map((s) => bcsString(s))]);
}

export function sha256(bytes: Buffer | Uint8Array): Buffer {
  return crypto.createHash('sha256').update(bytes).digest();
}

/**
 * Matches Move `hash::sha2_256(bcs::to_bytes(&question_ids))` in `challenge.move:144`.
 */
export function computeQuestionIdsDigest(questionIds: readonly string[]): Buffer {
  return sha256(bcsVecString(questionIds));
}

export interface RoundAttestationInput {
  configId: string;
  roundIdBytes: Buffer;
  player: string;
  score: number;
  correctCount: number;
  accuracyPct: number;
  totalTimeMs: number;
  bankVersionBytes: Buffer;
  answersDigest: Buffer;
  issuedAtMs: number;
}

/**
 * Matches `sui_quickfire::attestation::RoundAttestation` field-for-field in `attestation.move:26-38`.
 */
export function encodeRoundAttestation(input: RoundAttestationInput): Buffer {
  if (input.answersDigest.length !== 32) {
    throw new Error('answersDigest must be 32 bytes.');
  }
  return Buffer.concat([
    bcsString(DOMAIN_ROUND_V1),
    bcsAddress(input.configId),
    bcsVecU8(input.roundIdBytes),
    bcsAddress(input.player),
    bcsU64(input.score),
    bcsU8(input.correctCount),
    bcsU8(input.accuracyPct),
    bcsU64(input.totalTimeMs),
    bcsVecU8(input.bankVersionBytes),
    bcsVecU8(input.answersDigest),
    bcsU64(input.issuedAtMs),
  ]);
}

export interface ChallengeAttestationInput {
  configId: string;
  challengeId: string;
  roundIdBytes: Buffer;
  player: string;
  questionIdsDigest: Buffer;
  score: number;
  correctCount: number;
  accuracyPct: number;
  totalTimeMs: number;
  answersDigest: Buffer;
  issuedAtMs: number;
}

/**
 * Matches `sui_quickfire::attestation::ChallengeScoreAttestation` field-for-field in `attestation.move:50-63`.
 */
export function encodeChallengeAttestation(input: ChallengeAttestationInput): Buffer {
  if (input.questionIdsDigest.length !== 32) {
    throw new Error('questionIdsDigest must be 32 bytes.');
  }
  if (input.answersDigest.length !== 32) {
    throw new Error('answersDigest must be 32 bytes.');
  }
  return Buffer.concat([
    bcsString(DOMAIN_CHALLENGE_V1),
    bcsAddress(input.configId),
    bcsAddress(input.challengeId),
    bcsVecU8(input.roundIdBytes),
    bcsAddress(input.player),
    bcsVecU8(input.questionIdsDigest),
    bcsU64(input.score),
    bcsU8(input.correctCount),
    bcsU8(input.accuracyPct),
    bcsU64(input.totalTimeMs),
    bcsVecU8(input.answersDigest),
    bcsU64(input.issuedAtMs),
  ]);
}

export interface DiscordLinkAttestationInput {
  configId: string;
  player: string;
  discordIdHash: Buffer;
  discordHandle: string;
  discordAvatarHash: string;
  issuedAtMs: number;
}

/**
 * Matches `sui_quickfire::attestation::DiscordLinkAttestation` field-for-field in `attestation.move:40-48`.
 */
export function encodeDiscordAttestation(input: DiscordLinkAttestationInput): Buffer {
  if (input.discordIdHash.length !== 32) {
    throw new Error('discordIdHash must be 32 bytes.');
  }
  return Buffer.concat([
    bcsString(DOMAIN_DISCORD_V1),
    bcsAddress(input.configId),
    bcsAddress(input.player),
    bcsVecU8(input.discordIdHash),
    bcsString(input.discordHandle),
    bcsString(input.discordAvatarHash),
    bcsU64(input.issuedAtMs),
  ]);
}

export function signAttestationBytes(
  privateKey: crypto.KeyObject,
  messageBytes: Buffer,
): Buffer {
  return crypto.sign(null, messageBytes, privateKey);
}

const SPKI_ED25519_HEADER = Buffer.from('302a300506032b6570032100', 'hex');

export function verifyAttestationSignature(
  publicKeyRaw: Buffer,
  signatureBytes: Buffer,
  messageBytes: Buffer,
): boolean {
  if (publicKeyRaw.length !== 32 || signatureBytes.length !== 64) {
    return false;
  }
  const pubKeyObj = crypto.createPublicKey({
    key: Buffer.concat([SPKI_ED25519_HEADER, publicKeyRaw]),
    format: 'der',
    type: 'spki',
  });
  return crypto.verify(null, messageBytes, pubKeyObj, signatureBytes);
}
