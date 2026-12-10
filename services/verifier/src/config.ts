import crypto from 'node:crypto';

export interface VerifierConfig {
  port: number;
  suiNetwork: string;
  packageId: string;
  gameConfigId: string;
  leaderboardId: string;
  roundTokenTtlMs: number;
  attestationTtlMs: number;
  roundTokenHmacSecret: Buffer;
  verifierPrivateKey: crypto.KeyObject;
  verifierPublicKeyRaw: Buffer;
  verifierPublicKeyHex: string;
  ephemeralKeys: boolean;
  allowedOrigins: string[];
  trustProxy: boolean;
}

const DEFAULT_TESTNET_PACKAGE_ID =
  '0x3ba1f51930a76edad480dc0aca9b27d214240587db41369f22a1b4e9a3841088';
const DEFAULT_TESTNET_CONFIG_ID =
  '0x364956a5224a7265f4b5c00e782ec33322e6a88d46dd38abc3eddb7280d516d3';
const DEFAULT_TESTNET_LEADERBOARD_ID =
  '0x3d9f580215e1e4b9c13d4c28f35bb851dd48ebe7afaae4d27242da1295856e0f';

const PKCS8_ED25519_HEADER = Buffer.from('302e020100300506032b657004220420', 'hex');

export function normalizeSuiAddress(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(trimmed)) {
    throw new Error(`Invalid Sui address/object ID: ${input}`);
  }
  return `0x${trimmed.slice(2).padStart(64, '0')}`;
}

export function parseEd25519PrivateKey(rawInput: string): {
  privateKey: crypto.KeyObject;
  publicKeyRaw: Buffer;
} {
  const trimmed = rawInput.trim();
  const cleanHex = trimmed.startsWith('0x') ? trimmed.slice(2) : trimmed;

  let seedOrDer: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(cleanHex)) {
    seedOrDer = Buffer.from(cleanHex, 'hex');
  } else {
    const b64 = Buffer.from(trimmed, 'base64');
    if (b64.length === 32) {
      seedOrDer = b64;
    } else if (b64.length === 33 && b64[0] === 0x00) {
      // Sui keystore format: 1-byte scheme flag (0x00 = Ed25519) + 32-byte seed
      seedOrDer = b64.subarray(1);
    } else if (b64.length === 48) {
      const privateKey = crypto.createPrivateKey({
        key: b64,
        format: 'der',
        type: 'pkcs8',
      });
      const publicKeyRaw = crypto
        .createPublicKey(privateKey)
        .export({ format: 'der', type: 'spki' })
        .subarray(12);
      return { privateKey, publicKeyRaw };
    } else {
      throw new Error(
        'VERIFIER_ED25519_PRIVATE_KEY must be a 32-byte hex seed, base64 32/33-byte Sui Ed25519 key, or PKCS8 DER.',
      );
    }
  }

  const privateKey = crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_HEADER, seedOrDer]),
    format: 'der',
    type: 'pkcs8',
  });
  const publicKeyRaw = crypto
    .createPublicKey(privateKey)
    .export({ format: 'der', type: 'spki' })
    .subarray(12);
  return { privateKey, publicKeyRaw };
}

export function loadVerifierConfig(
  env: Record<string, string | undefined> = process.env,
): VerifierConfig {
  const portRaw = Number(env.PORT || 3001);
  const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 3001;

  const suiNetwork = (env.SUI_NETWORK || 'testnet').trim().toLowerCase();
  if (suiNetwork === 'mainnet') {
    throw new Error('Mainnet deployment is disabled during Phase 2.');
  }

  const packageId = normalizeSuiAddress(env.SUI_PACKAGE_ID || DEFAULT_TESTNET_PACKAGE_ID);
  const gameConfigId = normalizeSuiAddress(env.SUI_GAME_CONFIG_ID || DEFAULT_TESTNET_CONFIG_ID);
  const leaderboardId = normalizeSuiAddress(
    env.SUI_LEADERBOARD_ID || DEFAULT_TESTNET_LEADERBOARD_ID,
  );

  const ttlRaw = Number(env.ROUND_TOKEN_TTL_MS || 180_000);
  const roundTokenTtlMs =
    Number.isFinite(ttlRaw) && ttlRaw >= 30_000 && ttlRaw <= 900_000 ? Math.floor(ttlRaw) : 180_000;

  const attTtlRaw = Number(env.ATTESTATION_TTL_MS || 900_000);
  const attestationTtlMs =
    Number.isFinite(attTtlRaw) && attTtlRaw >= 60_000 && attTtlRaw <= 3_600_000
      ? Math.floor(attTtlRaw)
      : 900_000;

  const rawPrivateKey = env.VERIFIER_ED25519_PRIVATE_KEY?.trim() || '';
  const rawHmacSecret = env.ROUND_TOKEN_HMAC_SECRET?.trim() || '';

  let verifierPrivateKey: crypto.KeyObject;
  let verifierPublicKeyRaw: Buffer;
  let ephemeralKeys = false;

  if (rawPrivateKey) {
    const parsed = parseEd25519PrivateKey(rawPrivateKey);
    verifierPrivateKey = parsed.privateKey;
    verifierPublicKeyRaw = parsed.publicKeyRaw;
  } else {
    ephemeralKeys = true;
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    verifierPrivateKey = privateKey;
    verifierPublicKeyRaw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12);
  }

  let roundTokenHmacSecret: Buffer;
  if (rawHmacSecret) {
    if (rawHmacSecret.length < 32) {
      throw new Error('ROUND_TOKEN_HMAC_SECRET must be at least 32 characters.');
    }
    if (rawPrivateKey && rawHmacSecret === rawPrivateKey) {
      throw new Error(
        'ROUND_TOKEN_HMAC_SECRET must be distinct from VERIFIER_ED25519_PRIVATE_KEY.',
      );
    }
    roundTokenHmacSecret = Buffer.from(rawHmacSecret, 'utf8');
  } else {
    ephemeralKeys = true;
    roundTokenHmacSecret = crypto.randomBytes(32);
  }

  const allowedOrigins = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    port,
    suiNetwork,
    packageId,
    gameConfigId,
    leaderboardId,
    roundTokenTtlMs,
    attestationTtlMs,
    roundTokenHmacSecret,
    verifierPrivateKey,
    verifierPublicKeyRaw,
    verifierPublicKeyHex: `0x${verifierPublicKeyRaw.toString('hex')}`,
    ephemeralKeys,
    allowedOrigins,
    trustProxy: env.TRUST_PROXY !== 'false',
  };
}
