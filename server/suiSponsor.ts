import crypto from 'node:crypto';
import { decodeSuiPrivateKey } from '@mysten/sui/cryptography';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { normalizeSuiAddress } from '../services/verifier/src/config.ts';

export const SUI_TESTNET_GRPC_URL = 'https://fullnode.testnet.sui.io:443';
const ENOKI_API_BASE_URL = 'https://api.enoki.mystenlabs.com/v1';
const DEFAULT_SPONSOR_GAS_BUDGET_MIST = 20_000_000;
const MAX_KIND_BYTES_LENGTH = 16_384;
const COIN_COOLDOWN_MS = 4_000;

export const ALLOWED_SPONSORED_MOVE_TARGETS = new Set<string>([
  'quickfire::create_profile',
  'quickfire::update_profile_preferences',
  'quickfire::submit_verified_round',
  'quickfire::link_discord',
  'challenge::create_challenge',
  'challenge::accept_challenge',
  'challenge::decline_challenge',
  'challenge::submit_challenge_score',
  'challenge::claim_challenge_win_badge',
]);

export type GasSponsorMode = 'wallet' | 'enoki' | 'none';

export interface GasSponsorshipStatus {
  enabled: boolean;
  mode: GasSponsorMode;
  sponsorAddress: string | null;
}

export interface SponsoredTxBuildResult {
  mode: 'wallet' | 'enoki';
  bytes: string;
  digest: string | null;
  sponsorSignature: string | null;
  sponsorAddress: string | null;
}

export class SponsorError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface SponsorServiceOptions {
  sponsorPrivateKey?: string;
  enokiApiKey?: string;
  enokiPrivateKey?: string;
  network?: 'testnet' | 'mainnet';
  grpcUrl?: string;
  createSponsoredTx?: (params: {
    transactionKindBytes: string;
    senderAddress: string;
    jwt?: string;
    packageId: string;
  }) => Promise<SponsoredTxBuildResult>;
  executeEnokiSponsoredTx?: (params: {
    digest: string;
    signature: string;
  }) => Promise<{ digest: string }>;
}

function sanitizeEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function loadSponsorKeypair(rawKey?: string): Ed25519Keypair | null {
  const clean = sanitizeEnvValue(rawKey ?? process.env.SUI_SPONSOR_PRIVATE_KEY);
  if (!clean) return null;

  try {
    if (clean.startsWith('suiprivkey')) {
      const decoded = decodeSuiPrivateKey(clean);
      if (decoded.scheme !== 'ED25519') {
        console.warn('[SuiSponsor] SUI_SPONSOR_PRIVATE_KEY must use ED25519 scheme.');
        return null;
      }
      return Ed25519Keypair.fromSecretKey(decoded.secretKey);
    }

    const hexClean = clean.startsWith('0x') ? clean.slice(2) : clean;
    if (/^[0-9a-fA-F]{64}$/.test(hexClean)) {
      return Ed25519Keypair.fromSecretKey(Buffer.from(hexClean, 'hex'));
    }

    console.warn(
      '[SuiSponsor] Unrecognized SUI_SPONSOR_PRIVATE_KEY format (expected suiprivkey1... or 64-char hex).',
    );
    return null;
  } catch (err) {
    console.warn(
      '[SuiSponsor] Failed to parse SUI_SPONSOR_PRIVATE_KEY:',
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}

function getSponsorNetwork(override?: 'testnet' | 'mainnet'): 'testnet' | 'mainnet' {
  if (override) return override;
  const raw = sanitizeEnvValue(process.env.SUI_NETWORK || 'testnet').toLowerCase();
  return raw === 'mainnet' ? 'mainnet' : 'testnet';
}

let warnedPublicEnokiSponsorKey = false;

function resolveEnokiPrivateKey(options?: SponsorServiceOptions): string {
  const explicitPrivate = sanitizeEnvValue(
    options?.enokiPrivateKey ?? process.env.ENOKI_PRIVATE_KEY,
  );
  if (explicitPrivate) {
    if (explicitPrivate.startsWith('enoki_public_')) {
      if (!warnedPublicEnokiSponsorKey) {
        warnedPublicEnokiSponsorKey = true;
        console.warn(
          '[SuiSponsor] ENOKI_PRIVATE_KEY holds a Public key (enoki_public_...); Enoki gas sponsorship requires a Private API key (enoki_private_...).',
        );
      }
      return '';
    }
    return explicitPrivate;
  }

  const fallbackApiKey = sanitizeEnvValue(
    options?.enokiApiKey ?? process.env.ENOKI_API_KEY,
  );
  if (fallbackApiKey.startsWith('enoki_private_')) {
    return fallbackApiKey;
  }

  return '';
}

export function getSponsorConfigStatus(
  options?: SponsorServiceOptions,
): GasSponsorshipStatus {
  const keypair = loadSponsorKeypair(options?.sponsorPrivateKey);
  if (keypair) {
    return {
      enabled: true,
      mode: 'wallet',
      sponsorAddress: keypair.toSuiAddress().toLowerCase(),
    };
  }

  const enokiPrivateKey = resolveEnokiPrivateKey(options);
  if (enokiPrivateKey) {
    return {
      enabled: true,
      mode: 'enoki',
      sponsorAddress: null,
    };
  }

  if (options?.createSponsoredTx) {
    return {
      enabled: true,
      mode: 'enoki',
      sponsorAddress: null,
    };
  }

  return {
    enabled: false,
    mode: 'none',
    sponsorAddress: null,
  };
}

export function validateQuickfireSponsoredTxKind(
  transactionKindBytesB64: string,
  expectedPackageId: string,
): {
  kindBytes: Uint8Array;
  moveTargets: string[];
} {
  const cleanB64 = transactionKindBytesB64.trim();
  if (!cleanB64) {
    throw new SponsorError(
      'INVALID_TRANSACTION_KIND',
      'Missing transactionKindBytes payload.',
      400,
    );
  }

  let kindBytes: Uint8Array;
  try {
    kindBytes = fromBase64(cleanB64);
  } catch {
    throw new SponsorError(
      'INVALID_TRANSACTION_KIND',
      'Invalid base64 transactionKindBytes.',
      400,
    );
  }

  if (kindBytes.byteLength === 0 || kindBytes.byteLength > MAX_KIND_BYTES_LENGTH) {
    throw new SponsorError(
      'INVALID_TRANSACTION_KIND',
      'Transaction kind payload size is out of allowed bounds.',
      400,
    );
  }

  let parsed: Transaction;
  try {
    parsed = Transaction.fromKind(kindBytes);
  } catch {
    throw new SponsorError(
      'INVALID_TRANSACTION_KIND',
      'Malformed Sui transaction kind bytes.',
      400,
    );
  }

  const data = parsed.getData();
  if (!Array.isArray(data.commands) || data.commands.length === 0 || data.commands.length > 2) {
    throw new SponsorError(
      'DISALLOWED_TRANSACTION',
      'Sponsored transactions may only execute 1 to 2 Quickfire Move calls.',
      403,
    );
  }

  for (const input of data.inputs ?? []) {
    if (input && typeof input === 'object' && 'FundsWithdrawal' in input) {
      throw new SponsorError(
        'DISALLOWED_TRANSACTION',
        'FundsWithdrawal inputs are not permitted in sponsored transactions.',
        403,
      );
    }
  }

  const normalizedExpectedPkg = normalizeSuiAddress(expectedPackageId);
  const moveTargets: string[] = [];

  for (const cmd of data.commands) {
    if (!cmd || cmd.$kind !== 'MoveCall' || !cmd.MoveCall) {
      throw new SponsorError(
        'DISALLOWED_TRANSACTION',
        'Only Quickfire MoveCall commands are eligible for gas sponsorship.',
        403,
      );
    }

    let pkgNorm: string;
    try {
      pkgNorm = normalizeSuiAddress(cmd.MoveCall.package);
    } catch {
      throw new SponsorError(
        'DISALLOWED_TRANSACTION',
        'Invalid Move package ID in transaction.',
        403,
      );
    }

    if (pkgNorm !== normalizedExpectedPkg) {
      throw new SponsorError(
        'DISALLOWED_TRANSACTION',
        'Gas sponsorship only covers the Sui Quickfire Move package.',
        403,
      );
    }

    const shortTarget = `${cmd.MoveCall.module}::${cmd.MoveCall.function}`;
    if (!ALLOWED_SPONSORED_MOVE_TARGETS.has(shortTarget)) {
      throw new SponsorError(
        'DISALLOWED_TRANSACTION',
        `Move call "${shortTarget}" is not eligible for gas sponsorship.`,
        403,
      );
    }

    for (const arg of cmd.MoveCall.arguments ?? []) {
      if (arg && typeof arg === 'object' && '$kind' in arg && arg.$kind === 'GasCoin') {
        throw new SponsorError(
          'DISALLOWED_TRANSACTION',
          'Sponsored transactions cannot reference the sponsor GasCoin directly.',
          403,
        );
      }
    }

    moveTargets.push(`${normalizedExpectedPkg}::${shortTarget}`);
  }

  return { kindBytes, moveTargets };
}

function extractEnokiErrorMessage(
  data: Record<string, unknown>,
  fallback: string,
): string {
  const errors = data.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const first = errors[0] as Record<string, unknown> | undefined;
    if (first && typeof first.message === 'string' && first.message.trim()) {
      return first.message;
    }
  }
  if (typeof data.message === 'string' && data.message.trim()) {
    return data.message;
  }
  if (typeof data.error === 'string' && data.error.trim()) {
    return data.error;
  }
  return fallback;
}

export function createSponsorService(
  packageId: string,
  options: SponsorServiceOptions = {},
) {
  let sharedClient: SuiGrpcClient | null = null;
  const recentCoinLocks = new Map<string, number>();

  function getClient(): SuiGrpcClient {
    if (!sharedClient) {
      sharedClient = new SuiGrpcClient({
        network: getSponsorNetwork(options.network),
        baseUrl: options.grpcUrl || SUI_TESTNET_GRPC_URL,
      });
    }
    return sharedClient;
  }

  async function sponsorWithLocalWallet(params: {
    kindBytes: Uint8Array;
    senderAddress: string;
    keypair: Ed25519Keypair;
  }): Promise<SponsoredTxBuildResult> {
    const client = getClient();
    const sponsorAddress = params.keypair.toSuiAddress();
    const coinsRes = await client.listCoins({ owner: sponsorAddress });

    const nowMs = Date.now();
    for (const [coinId, untilMs] of recentCoinLocks.entries()) {
      if (untilMs <= nowMs) {
        recentCoinLocks.delete(coinId);
      }
    }

    const availableCoins = (coinsRes.objects ?? [])
      .map((c) => ({
        objectId: c.objectId,
        version: String(c.version),
        digest: c.digest,
        balance: BigInt(c.balance || '0'),
      }))
      .filter((c) => c.balance > 0n)
      .sort((a, b) => (a.balance > b.balance ? -1 : a.balance < b.balance ? 1 : 0));

    const unlockedCoins = availableCoins.filter(
      (c) => (recentCoinLocks.get(c.objectId) ?? 0) <= nowMs,
    );
    const candidatePool = unlockedCoins.length > 0 ? unlockedCoins : availableCoins;

    const minBudget = BigInt(DEFAULT_SPONSOR_GAS_BUDGET_MIST);
    const picked: typeof candidatePool = [];
    let accumulated = 0n;
    for (const coin of candidatePool) {
      picked.push(coin);
      accumulated += coin.balance;
      if (accumulated >= minBudget || picked.length >= 3) break;
    }

    if (accumulated < minBudget || picked.length === 0) {
      throw new SponsorError(
        'SPONSOR_INSUFFICIENT_FUNDS',
        'Testnet gas sponsor wallet does not currently hold enough SUI.',
        503,
      );
    }

    for (const coin of picked) {
      recentCoinLocks.set(coin.objectId, nowMs + COIN_COOLDOWN_MS);
    }

    let refGasPrice = 1000n;
    try {
      const gpRes = await client.getReferenceGasPrice();
      if (gpRes?.referenceGasPrice) {
        refGasPrice = BigInt(gpRes.referenceGasPrice);
      }
    } catch {
      // Fallback to baseline 1000 MIST
    }

    const tx = Transaction.fromKind(params.kindBytes);
    tx.setSender(params.senderAddress);
    tx.setGasOwner(sponsorAddress);
    tx.setGasBudget(DEFAULT_SPONSOR_GAS_BUDGET_MIST);
    tx.setGasPrice(refGasPrice);
    tx.setGasPayment(
      picked.map((c) => ({
        objectId: c.objectId,
        version: c.version,
        digest: c.digest,
      })),
    );

    const fullBytes = await tx.build({ client });
    const { signature: sponsorSignature } =
      await params.keypair.signTransaction(fullBytes);

    return {
      mode: 'wallet',
      bytes: toBase64(fullBytes),
      digest: null,
      sponsorSignature,
      sponsorAddress: sponsorAddress.toLowerCase(),
    };
  }

  async function sponsorWithEnoki(params: {
    kindBytesB64: string;
    senderAddress: string;
    moveTargets: string[];
    enokiKey: string;
  }): Promise<SponsoredTxBuildResult> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${params.enokiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Request-Id': crypto.randomUUID(),
    };

    const payload: Record<string, unknown> = {
      network: getSponsorNetwork(options.network),
      transactionBlockKindBytes: params.kindBytesB64,
      sender: params.senderAddress,
      allowedMoveCallTargets: Array.from(new Set(params.moveTargets)),
    };

    const resp = await fetch(`${ENOKI_API_BASE_URL}/transaction-blocks/sponsor`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
      const msg = extractEnokiErrorMessage(
        json,
        `Enoki gas sponsorship failed (${resp.status}).`,
      );
      throw new SponsorError('ENOKI_SPONSOR_ERROR', msg, resp.status >= 500 ? 502 : 400);
    }

    const data = (json.data ?? json) as Record<string, unknown>;
    if (typeof data.bytes !== 'string' || typeof data.digest !== 'string') {
      throw new SponsorError(
        'ENOKI_SPONSOR_ERROR',
        'Enoki sponsorship response was missing bytes or digest.',
        502,
      );
    }

    return {
      mode: 'enoki',
      bytes: data.bytes,
      digest: data.digest,
      sponsorSignature: null,
      sponsorAddress: null,
    };
  }

  return {
    getStatus(): GasSponsorshipStatus {
      return getSponsorConfigStatus(options);
    },

    async sponsorTransaction(params: {
      transactionKindBytes: string;
      senderAddress: string;
      jwt?: string;
    }): Promise<SponsoredTxBuildResult> {
      const { kindBytes, moveTargets } = validateQuickfireSponsoredTxKind(
        params.transactionKindBytes,
        packageId,
      );

      if (options.createSponsoredTx) {
        return options.createSponsoredTx({
          transactionKindBytes: toBase64(kindBytes),
          senderAddress: params.senderAddress,
          jwt: params.jwt,
          packageId,
        });
      }

      const keypair = loadSponsorKeypair(options.sponsorPrivateKey);
      if (keypair) {
        return sponsorWithLocalWallet({
          kindBytes,
          senderAddress: params.senderAddress,
          keypair,
        });
      }

      const enokiKey = resolveEnokiPrivateKey(options);
      if (enokiKey) {
        return sponsorWithEnoki({
          kindBytesB64: toBase64(kindBytes),
          senderAddress: params.senderAddress,
          moveTargets,
          enokiKey,
        });
      }

      throw new SponsorError(
        'SPONSOR_NOT_CONFIGURED',
        'Gas sponsorship is not configured on this server (set ENOKI_PRIVATE_KEY or SUI_SPONSOR_PRIVATE_KEY).',
        503,
      );
    },

    async executeEnokiSponsored(params: {
      digest: string;
      signature: string;
    }): Promise<{ digest: string }> {
      if (options.executeEnokiSponsoredTx) {
        return options.executeEnokiSponsoredTx(params);
      }

      const enokiKey = resolveEnokiPrivateKey(options);
      if (!enokiKey) {
        throw new SponsorError(
          'SPONSOR_NOT_CONFIGURED',
          'Enoki Private API key (ENOKI_PRIVATE_KEY) is not configured for sponsored execution.',
          503,
        );
      }

      const resp = await fetch(
        `${ENOKI_API_BASE_URL}/transaction-blocks/sponsor/${encodeURIComponent(params.digest)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${enokiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Request-Id': crypto.randomUUID(),
          },
          body: JSON.stringify({ signature: params.signature }),
        },
      );

      const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok) {
        const msg = extractEnokiErrorMessage(
          json,
          `Enoki sponsored execution failed (${resp.status}).`,
        );
        throw new SponsorError(
          'ENOKI_SPONSOR_EXECUTE_ERROR',
          msg,
          resp.status >= 500 ? 502 : 400,
        );
      }

      const data = (json.data ?? json) as Record<string, unknown>;
      const finalDigest =
        typeof data.digest === 'string' && data.digest.trim()
          ? data.digest.trim()
          : params.digest;
      return { digest: finalDigest };
    },
  };
}
