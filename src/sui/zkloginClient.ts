import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import type { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import {
  ZkLoginSigner,
  type ZkLoginSignatureInputs,
  decodeJwt,
  genAddressSeed,
  generateNonce,
  generateRandomness,
  getExtendedEphemeralPublicKey,
} from '@mysten/sui/zklogin';
import {
  ApiError,
  executeSponsoredTransaction,
  requestSponsoredTransaction,
  requestZkLoginProof,
} from '../api/client';
import { SUI_TESTNET_GRPC_URL, SUI_TESTNET_NETWORK } from './constants';

const EPHEMERAL_STATE_KEY = 'sq_zklogin_ephemeral_v1';

interface StoredEphemeralSession {
  ephemeralSecretKey: string;
  randomness: string;
  maxEpoch: number;
  nonce: string;
  jwt?: string;
  userSalt?: string;
  suiAddress?: string;
  zkProof?: ZkLoginSignatureInputs;
}

let memoryEphemeralSession: StoredEphemeralSession | null = null;
let sharedGrpcClient: SuiGrpcClient | null = null;

export function getSuiTestnetGrpcClient(): SuiGrpcClient {
  if (!sharedGrpcClient) {
    sharedGrpcClient = new SuiGrpcClient({
      network: SUI_TESTNET_NETWORK,
      baseUrl: SUI_TESTNET_GRPC_URL,
    });
  }
  return sharedGrpcClient;
}

function saveEphemeralState(state: StoredEphemeralSession | null): void {
  memoryEphemeralSession = state;
  if (typeof window === 'undefined') return;
  const serialized = state ? JSON.stringify(state) : null;
  for (const store of [window.sessionStorage, window.localStorage]) {
    try {
      if (!serialized) {
        store.removeItem(EPHEMERAL_STATE_KEY);
      } else {
        store.setItem(EPHEMERAL_STATE_KEY, serialized);
      }
    } catch {
      // Ignore storage restrictions
    }
  }
}

function isValidProofInputs(
  proof: unknown,
): proof is Partial<ZkLoginSignatureInputs> {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) {
    return false;
  }
  const p = proof as Partial<ZkLoginSignatureInputs>;
  return Boolean(
    p.proofPoints &&
      typeof p.proofPoints === 'object' &&
      p.issBase64Details &&
      typeof p.issBase64Details === 'object' &&
      typeof p.headerBase64 === 'string' &&
      p.headerBase64.trim().length > 0,
  );
}

function loadEphemeralState(): StoredEphemeralSession | null {
  if (memoryEphemeralSession) return memoryEphemeralSession;
  if (typeof window === 'undefined') return null;
  for (const store of [window.sessionStorage, window.localStorage]) {
    try {
      const raw = store.getItem(EPHEMERAL_STATE_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredEphemeralSession;
      if (parsed && parsed.zkProof && !isValidProofInputs(parsed.zkProof)) {
        parsed.zkProof = undefined;
      }
      memoryEphemeralSession = parsed;
      try {
        window.sessionStorage.setItem(EPHEMERAL_STATE_KEY, JSON.stringify(parsed));
      } catch {
        // Ignore sessionStorage sync error
      }
      return parsed;
    } catch {
      // Ignore malformed storage entry
    }
  }
  return null;
}

export async function prepareEphemeralZkLoginAuth(): Promise<{
  nonce: string;
  maxEpoch: number;
}> {
  const client = getSuiTestnetGrpcClient();
  const systemState = await client.getCurrentSystemState();
  const currentEpoch = Number(systemState.systemState.epoch);
  const maxEpoch = currentEpoch + 2;
  const ephemeralKeyPair = new Ed25519Keypair();
  const randomness = generateRandomness();
  const nonce = generateNonce(
    ephemeralKeyPair.getPublicKey(),
    maxEpoch,
    randomness,
  );

  saveEphemeralState({
    ephemeralSecretKey: ephemeralKeyPair.getSecretKey(),
    randomness,
    maxEpoch,
    nonce,
  });

  return { nonce, maxEpoch };
}

export function attachVerifiedZkLoginCredentials(params: {
  jwt: string;
  userSalt: string;
  suiAddress: string;
}): void {
  const existing = loadEphemeralState();
  if (!existing) return;
  saveEphemeralState({
    ...existing,
    jwt: params.jwt,
    userSalt: params.userSalt,
    suiAddress: params.suiAddress,
    zkProof: undefined,
  });
}

export function clearZkLoginClientCredentials(): void {
  saveEphemeralState(null);
}

export function hasActiveEphemeralSigningSession(expectedAddress: string): boolean {
  const state = loadEphemeralState();
  return Boolean(
    state &&
      state.jwt &&
      state.userSalt &&
      state.suiAddress &&
      state.suiAddress.toLowerCase() === expectedAddress.toLowerCase(),
  );
}

export function getPendingZkLoginMaxEpoch(): number | undefined {
  const state = loadEphemeralState();
  return typeof state?.maxEpoch === 'number' && state.maxEpoch > 0
    ? state.maxEpoch
    : undefined;
}

export type EphemeralSigningReadiness =
  | { ready: true; maxEpoch: number }
  | {
      ready: false;
      reasonCode: 'missing_credentials' | 'epoch_expired';
      message: string;
    };

export async function checkEphemeralSigningReadiness(
  expectedAddress: string,
): Promise<EphemeralSigningReadiness> {
  const state = loadEphemeralState();
  if (
    !state ||
    !state.jwt ||
    !state.userSalt ||
    !state.suiAddress ||
    !state.ephemeralSecretKey ||
    !state.randomness ||
    typeof state.maxEpoch !== 'number' ||
    state.suiAddress.toLowerCase() !== expectedAddress.toLowerCase()
  ) {
    return {
      ready: false,
      reasonCode: 'missing_credentials',
      message:
        'Signing credentials are not active on this browser. Sign in with zkLogin again to record on Sui.',
    };
  }

  try {
    const client = getSuiTestnetGrpcClient();
    const systemState = await client.getCurrentSystemState();
    const currentEpoch = Number(systemState?.systemState?.epoch);
    if (Number.isFinite(currentEpoch) && currentEpoch > state.maxEpoch) {
      return {
        ready: false,
        reasonCode: 'epoch_expired',
        message: `Your signing session expired at Sui epoch ${state.maxEpoch} (current epoch ${currentEpoch}). Sign in with zkLogin again to continue recording.`,
      };
    }
  } catch {
    // Allow transaction attempt if epoch check hit a transient RPC glitch
  }

  return { ready: true, maxEpoch: state.maxEpoch };
}

export async function getTestnetSuiBalanceMist(address: string): Promise<bigint> {
  const client = getSuiTestnetGrpcClient();
  try {
    const bal = await client.getBalance({ owner: address });
    const raw = bal?.balance?.balance;
    if (raw !== undefined && raw !== null) {
      return BigInt(raw);
    }
    return 0n;
  } catch (grpcErr) {
    const resp = await fetch(SUI_TESTNET_GRPC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'suix_getBalance',
        params: [address],
      }),
    });
    if (!resp.ok) throw grpcErr;
    const json = (await resp.json()) as { result?: { totalBalance?: string } };
    if (json.result?.totalBalance !== undefined) {
      return BigInt(json.result.totalBalance);
    }
    throw grpcErr;
  }
}

function withComputedAddressSeed(
  rawProof: Partial<ZkLoginSignatureInputs> & {
    data?: Partial<ZkLoginSignatureInputs>;
  },
  jwt: string,
  userSalt: string,
): ZkLoginSignatureInputs {
  const unwrapped =
    rawProof &&
    !rawProof.proofPoints &&
    rawProof.data &&
    typeof rawProof.data === 'object'
      ? rawProof.data
      : rawProof;
  if (!isValidProofInputs(unwrapped)) {
    throw new Error(
      'Signing proof service returned an incomplete payload. Please sign out, sign in with zkLogin again, and retry.',
    );
  }
  let addressSeed = unwrapped.addressSeed;
  if (!addressSeed) {
    const decoded = decodeJwt(jwt);
    addressSeed = genAddressSeed(
      BigInt(userSalt),
      'sub',
      decoded.sub,
      decoded.aud,
    ).toString();
  }
  return {
    proofPoints: unwrapped.proofPoints!,
    issBase64Details: unwrapped.issBase64Details!,
    headerBase64: unwrapped.headerBase64!,
    addressSeed,
  };
}

function mapExecutionError(err: unknown): Error {
  const rawMsg = err instanceof Error ? err.message : String(err);
  if (/Groth16 proof verify failed/i.test(rawMsg)) {
    return new Error(
      'Sui rejected the sign-in proof. Please sign out, sign in with zkLogin again, and retry.',
    );
  }
  return err instanceof Error ? err : new Error(rawMsg);
}

export async function executeZkLoginTransaction(params: {
  tx: Transaction;
  senderAddress: string;
  skipSponsor?: boolean;
}): Promise<{ digest: string; sponsored: boolean }> {
  const state = loadEphemeralState();
  if (
    !state ||
    !state.jwt ||
    !state.userSalt ||
    !state.suiAddress ||
    state.suiAddress.toLowerCase() !== params.senderAddress.toLowerCase()
  ) {
    throw new Error(
      'Signing credentials are missing in this browser tab. Sign in with zkLogin again to continue.',
    );
  }

  const client = getSuiTestnetGrpcClient();
  const ephemeralKeyPair = Ed25519Keypair.fromSecretKey(state.ephemeralSecretKey);
  let zkProof =
    state.zkProof &&
    isValidProofInputs(state.zkProof) &&
    typeof state.zkProof.addressSeed === 'string' &&
    state.zkProof.addressSeed.length > 0
      ? state.zkProof
      : undefined;

  if (!zkProof) {
    try {
      const rawProof = (await requestZkLoginProof({
        jwt: state.jwt,
        extendedEphemeralPublicKey: getExtendedEphemeralPublicKey(
          ephemeralKeyPair.getPublicKey(),
        ),
        maxEpoch: state.maxEpoch,
        jwtRandomness: state.randomness,
        salt: state.userSalt,
      })) as Partial<ZkLoginSignatureInputs> & {
        data?: Partial<ZkLoginSignatureInputs>;
      };

      zkProof = withComputedAddressSeed(rawProof, state.jwt, state.userSalt);

      saveEphemeralState({
        ...state,
        zkProof,
      });
    } catch (err) {
      if (state.zkProof) {
        saveEphemeralState({
          ...state,
          zkProof: undefined,
        });
      }
      throw err;
    }
  }

  const signer = new ZkLoginSigner({
    ephemeralSigner: ephemeralKeyPair,
    maxEpoch: state.maxEpoch,
    inputs: zkProof,
    legacyAddress: false,
    address: params.senderAddress,
    client,
  });

  params.tx.setSenderIfNotSet(params.senderAddress);

  let sponsorRejection: Error | null = null;
  if (!params.skipSponsor) {
    let sponsorBuilt: Awaited<ReturnType<typeof requestSponsoredTransaction>> | null =
      null;
    try {
      const kindBytes = await params.tx.build({
        client,
        onlyTransactionKind: true,
      });
      sponsorBuilt = await requestSponsoredTransaction({
        transactionKindBytes: toBase64(kindBytes),
        jwt: state.jwt,
      });
    } catch (err) {
      sponsorRejection = err instanceof Error ? err : new Error(String(err));
    }

    if (sponsorBuilt) {
      const sponsoredBytes = fromBase64(sponsorBuilt.bytes);
      const { signature: userSignature } =
        await signer.signTransaction(sponsoredBytes);

      if (sponsorBuilt.mode === 'wallet') {
        if (!sponsorBuilt.sponsorSignature) {
          throw new Error('Sponsor response missing sponsor signature.');
        }
        try {
          const executed = await client.executeTransaction({
            transaction: sponsoredBytes,
            signatures: [userSignature, sponsorBuilt.sponsorSignature],
            include: { effects: true },
          });

          if (executed.$kind === 'FailedTransaction') {
            throw new Error(
              executed.FailedTransaction.effects?.status?.error?.message ||
                'Sui transaction execution failed.',
            );
          }

          const digest = executed.Transaction.digest;
          await client.waitForTransaction({ digest });
          return { digest, sponsored: true };
        } catch (err) {
          throw mapExecutionError(err);
        }
      }

      if (sponsorBuilt.mode === 'enoki') {
        if (!sponsorBuilt.digest) {
          throw new Error('Enoki sponsor response missing transaction digest.');
        }
        try {
          const execRes = await executeSponsoredTransaction({
            digest: sponsorBuilt.digest,
            signature: userSignature,
          });
          await client.waitForTransaction({ digest: execRes.digest });
          return { digest: execRes.digest, sponsored: true };
        } catch (err) {
          // If Enoki execute fails due to sponsorship config, allow self-gas fallback if funded
          const isConfigFailure =
            err instanceof ApiError &&
            (err.code === 'SPONSOR_NOT_CONFIGURED' ||
              err.code === 'ENOKI_SPONSOR_EXECUTE_ERROR');
          if (!isConfigFailure) {
            throw mapExecutionError(err);
          }
          sponsorRejection = err;
        }
      }
    }
  }

  // Fallback to player-paid gas when sponsorship isn't configured or available
  const balanceMist = await getTestnetSuiBalanceMist(params.senderAddress);
  if (balanceMist === 0n) {
    if (
      sponsorRejection &&
      !(
        sponsorRejection instanceof ApiError &&
        sponsorRejection.code === 'SPONSOR_NOT_CONFIGURED'
      )
    ) {
      throw new Error(
        `${sponsorRejection.message} Your Sui address (${params.senderAddress.slice(0, 10)}...) also holds 0 SUI for self-paid gas.`,
      );
    }
    throw new Error(
      `Your Sui address (${params.senderAddress.slice(0, 10)}...) currently holds 0 SUI for gas. Fund this address with SUI gas to submit on-chain.`,
    );
  }

  try {
    const executed = await client.signAndExecuteTransaction({
      signer,
      transaction: params.tx,
      include: { effects: true },
    });

    if (executed.$kind === 'FailedTransaction') {
      throw new Error(
        executed.FailedTransaction.effects?.status?.error?.message ||
          'Sui transaction execution failed.',
      );
    }

    const digest = executed.Transaction.digest;
    await client.waitForTransaction({ digest });
    return { digest, sponsored: false };
  } catch (err) {
    throw mapExecutionError(err);
  }
}
