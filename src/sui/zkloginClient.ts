import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import type { Transaction } from '@mysten/sui/transactions';
import {
  ZkLoginSigner,
  type ZkLoginSignatureInputs,
  decodeJwt,
  genAddressSeed,
  generateNonce,
  generateRandomness,
  getExtendedEphemeralPublicKey,
} from '@mysten/sui/zklogin';
import { requestZkLoginProof } from '../api/client';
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
  try {
    if (!state) {
      window.sessionStorage.removeItem(EPHEMERAL_STATE_KEY);
    } else {
      window.sessionStorage.setItem(EPHEMERAL_STATE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
}

function loadEphemeralState(): StoredEphemeralSession | null {
  if (memoryEphemeralSession) return memoryEphemeralSession;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(EPHEMERAL_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredEphemeralSession;
    memoryEphemeralSession = parsed;
    return parsed;
  } catch {
    return null;
  }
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
        'Signing credentials are not active in this browser tab. Sign in with zkLogin again to record on Sui.',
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
  rawProof: Partial<ZkLoginSignatureInputs>,
  jwt: string,
  userSalt: string,
): ZkLoginSignatureInputs {
  if (!rawProof.proofPoints || !rawProof.issBase64Details || !rawProof.headerBase64) {
    throw new Error('Signing proof service returned an incomplete payload.');
  }
  let addressSeed = rawProof.addressSeed;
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
    proofPoints: rawProof.proofPoints,
    issBase64Details: rawProof.issBase64Details,
    headerBase64: rawProof.headerBase64,
    addressSeed,
  };
}

export async function executeZkLoginTransaction(params: {
  tx: Transaction;
  senderAddress: string;
}): Promise<{ digest: string }> {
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
  const balanceMist = await getTestnetSuiBalanceMist(params.senderAddress);
  if (balanceMist === 0n) {
    throw new Error(
      `Your Sui address (${params.senderAddress.slice(0, 10)}...) currently holds 0 SUI for gas. Fund this address with SUI gas to submit on-chain.`,
    );
  }

  const ephemeralKeyPair = Ed25519Keypair.fromSecretKey(state.ephemeralSecretKey);
  let zkProof = state.zkProof;
  if (!zkProof || !zkProof.addressSeed) {
    const rawProof =
      zkProof ??
      ((await requestZkLoginProof({
        jwt: state.jwt,
        extendedEphemeralPublicKey: getExtendedEphemeralPublicKey(
          ephemeralKeyPair.getPublicKey(),
        ),
        maxEpoch: state.maxEpoch,
        jwtRandomness: state.randomness,
        salt: state.userSalt,
      })) as Partial<ZkLoginSignatureInputs>);

    zkProof = withComputedAddressSeed(rawProof, state.jwt, state.userSalt);

    saveEphemeralState({
      ...state,
      zkProof,
    });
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
    return { digest };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (/Groth16 proof verify failed/i.test(rawMsg)) {
      throw new Error(
        'Sui rejected the sign-in proof. Please sign out, sign in with zkLogin again, and retry.',
      );
    }
    throw err;
  }
}
