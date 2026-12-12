import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  FaucetRateLimitError,
  getFaucetHost,
  requestSuiFromFaucetV2,
  requestSuiFromFaucetV3,
} from '@mysten/sui/faucet';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { toBase64 } from '@mysten/sui/utils';
import { generateNonce, generateRandomness, jwtToAddress } from '@mysten/sui/zklogin';
import { createApp } from '../server.ts';
import {
  createAuthSession,
  createOAuthExchangeCode,
  getDb,
  resetDbForTests,
  upsertDiscordPlayer,
} from '../server/db.ts';
import {
  deriveStatelessUserSalt,
  issueZkLoginSessionToken,
  type VerifiedGoogleIdClaims,
} from '../server/zklogin.ts';
import {
  SponsorError,
  createSponsorService,
  getSponsorConfigStatus,
  validateQuickfireSponsoredTxKind,
} from '../server/suiSponsor.ts';
import {
  encodeDiscordAttestation,
  encodeRoundAttestation,
  verifyAttestationSignature,
} from '../services/verifier/src/bcsAttestation.ts';
import { loadVerifierConfig } from '../services/verifier/src/config.ts';
import { getPrivateQuestionById } from '../services/verifier/src/questionBank.ts';
import {
  buildAcceptChallengeTx,
  buildClaimChallengeWinBadgeTx,
  buildCreateChallengeTx,
  buildCreateProfileTx,
  buildSubmitChallengeScoreTx,
  buildSubmitVerifiedRoundTx,
  hexToBytes,
} from '../src/sui/transactions.ts';
import type {
  AnyRoundAttestation,
  ChallengeScoreAttestationPayload,
  DiscordLinkAttestationPayload,
  IssuedVerifierRound,
  LeaderboardResponse,
  OnChainChallengeDetail,
  OnChainLeaderboardResponse,
  OnChainPlayerProfile,
  PersistedGameSummary,
  PlayerProfile,
  RoundAttestationPayload,
  RoundMode,
  RoundResult,
  SuiNetworkStatus,
  VerifierRoundQuestion,
} from '../src/types/game.ts';

interface VerifierRoundVerifyResponse {
  roundId: string;
  mode: RoundMode;
  bankVersion: string;
  result: RoundResult;
  answersDigestHex: string;
  attestation: AnyRoundAttestation | null;
  savedGame?: PersistedGameSummary | null;
  player?: PlayerProfile | null;
}

const EXPECTED_ONCHAIN_VERIFIER_PUBKEY =
  '0x3d64ad6eae62c085d08903afb9494a01691ed302b6515df28027697c61f45537';
const SUI_TESTNET_GRPC_URL = 'https://fullnode.testnet.sui.io:443';

interface ApiResponse<T> {
  status: number;
  data: T;
  headers: Headers;
}

async function apiJson<T>(
  baseUrl: string,
  route: string,
  options: {
    method?: string;
    discordToken?: string;
    zkToken?: string;
    origin?: string;
    body?: unknown;
  } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (options.origin) {
    headers.Origin = options.origin;
  }
  if (options.discordToken) {
    headers.Authorization = `Bearer ${options.discordToken}`;
  }
  if (options.zkToken) {
    headers['X-ZkLogin-Token'] = options.zkToken;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const resp = await fetch(`${baseUrl}${route}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await resp.json()) as T;
  return { status: resp.status, data, headers: resp.headers };
}

function makeFakeGoogleJwt(claims: {
  iss: string;
  aud: string;
  sub: string;
  nonce: string;
  exp: number;
}): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' }),
    'utf8',
  ).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto.randomBytes(32).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function buildAnswersFromBank(
  questions: VerifierRoundQuestion[],
  mode: 'perfect' | 'mixed_with_timeout',
) {
  return questions.map((pq, idx) => {
    const priv = getPrivateQuestionById(pq.id);
    assert.ok(priv, `Question ${pq.id} must exist in server bank`);
    const correctText = priv.options[priv.correctIndex];
    const correctOpt = pq.options.find((o) => o.text === correctText);
    const wrongOpt = pq.options.find((o) => o.text !== correctText);
    assert.ok(correctOpt && wrongOpt);

    if (mode === 'perfect') {
      return {
        questionId: pq.id,
        selectedLabel: correctOpt.label,
        elapsedMs: 1100,
      };
    }
    if (idx < 7) {
      return {
        questionId: pq.id,
        selectedLabel: correctOpt.label,
        elapsedMs: 1200,
      };
    }
    if (idx < 9) {
      return {
        questionId: pq.id,
        selectedLabel: wrongOpt.label,
        elapsedMs: 1400,
      };
    }
    return {
      questionId: pq.id,
      selectedLabel: null,
      elapsedMs: 5000,
    };
  });
}

async function pollUntil<T>(
  fn: () => Promise<T | null>,
  timeoutMs = 15_000,
  intervalMs = 900,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val !== null) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition.`);
}

async function fundTestnetWallet(
  client: SuiGrpcClient,
  address: string,
): Promise<boolean> {
  const host = getFaucetHost('testnet');
  try {
    await requestSuiFromFaucetV3({ host, recipient: address });
  } catch (err) {
    if (err instanceof FaucetRateLimitError) {
      return false;
    }
    try {
      await requestSuiFromFaucetV2({ host, recipient: address });
    } catch (err2) {
      if (err2 instanceof FaucetRateLimitError) {
        return false;
      }
      throw err2;
    }
  }

  await pollUntil(async () => {
    const bal = await client.getBalance({ owner: address });
    return BigInt(bal.balance.balance) > 0n ? true : null;
  }, 20_000, 1_000);
  return true;
}

interface ExecutedTxInfo {
  digest: string;
  computationCost: string;
  storageCost: string;
  storageRebate: string;
  netGasMist: bigint;
  createdObjectIdsByType: Array<{ objectId: string; objectType?: string }>;
}

async function execTx(
  client: SuiGrpcClient,
  signer: Ed25519Keypair,
  tx: Transaction,
): Promise<ExecutedTxInfo> {
  tx.setSenderIfNotSet(signer.toSuiAddress());
  const res = await client.signAndExecuteTransaction({
    signer,
    transaction: tx,
    include: { effects: true, objectTypes: true },
  });

  if (res.$kind === 'FailedTransaction') {
    throw new Error(
      res.FailedTransaction.effects?.status?.error?.message ||
        'Sui Testnet transaction failed.',
    );
  }

  const txData = res.Transaction;
  await client.waitForTransaction({ digest: txData.digest });
  const gas = txData.effects?.gasUsed;
  const comp = BigInt(gas?.computationCost ?? '0');
  const stor = BigInt(gas?.storageCost ?? '0');
  const rebate = BigInt(gas?.storageRebate ?? '0');
  const createdObjectIdsByType = (txData.effects?.changedObjects ?? [])
    .filter((o) => o.idOperation === 'Created')
    .map((o) => ({
      objectId: o.objectId,
      objectType: txData.objectTypes?.[o.objectId],
    }));

  return {
    digest: txData.digest,
    computationCost: comp.toString(),
    storageCost: stor.toString(),
    storageRebate: rebate.toString(),
    netGasMist: comp + stor - rebate,
    createdObjectIdsByType,
  };
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-phase3-test-'));
  const testDbPath = path.join(tempDir, 'phase3-test.db');

  // Preserve original env vars and isolate secrets in-memory for this test run
  const prevEnv = {
    DATABASE_PATH: process.env.DATABASE_PATH,
    SKIP_SERVER_LISTEN: process.env.SKIP_SERVER_LISTEN,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    ENOKI_API_KEY: process.env.ENOKI_API_KEY,
    ENOKI_PRIVATE_KEY: process.env.ENOKI_PRIVATE_KEY,
    ZKLOGIN_PROVER_URL: process.env.ZKLOGIN_PROVER_URL,
    ZKLOGIN_SALT_SECRET: process.env.ZKLOGIN_SALT_SECRET,
    ZKLOGIN_SESSION_SECRET: process.env.ZKLOGIN_SESSION_SECRET,
    DISCORD_LINK_HASH_SALT: process.env.DISCORD_LINK_HASH_SALT,
    VERIFIER_ED25519_PRIVATE_KEY: process.env.VERIFIER_ED25519_PRIVATE_KEY,
    ROUND_TOKEN_HMAC_SECRET: process.env.ROUND_TOKEN_HMAC_SECRET,
  };

  const testGoogleClientId = 'test-google-client-id.apps.googleusercontent.com';
  const testSessionSecret = crypto.randomBytes(32).toString('hex');
  const testSaltSecret = crypto.randomBytes(32).toString('hex');
  const testHmacSecret = crypto.randomBytes(32).toString('hex');

  process.env.DATABASE_PATH = testDbPath;
  process.env.SKIP_SERVER_LISTEN = 'true';
  process.env.GOOGLE_CLIENT_ID = testGoogleClientId;
  delete process.env.ENOKI_API_KEY;
  delete process.env.ENOKI_PRIVATE_KEY;
  delete process.env.ZKLOGIN_PROVER_URL;
  process.env.ZKLOGIN_SALT_SECRET = testSaltSecret;
  process.env.ZKLOGIN_SESSION_SECRET = testSessionSecret;
  process.env.DISCORD_LINK_HASH_SALT = crypto.randomBytes(32).toString('hex');
  process.env.ROUND_TOKEN_HMAC_SECRET = testHmacSecret;

  resetDbForTests();

  const verifierConfig = loadVerifierConfig(process.env);
  const claimsStore = new Map<string, VerifiedGoogleIdClaims>();

  const app = await createApp({
    enableVite: false,
    zkLoginOptions: {
      verifyIdToken: async (idToken, expectedClientId) => {
        const stored = claimsStore.get(idToken);
        if (!stored || stored.aud !== expectedClientId) {
          throw new Error('Mock Google ID token rejected.');
        }
        return stored;
      },
    },
    suiOptions: { verifierConfig },
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    console.log('1. Checking /api/health and /api/verifier/health...');
    const healthRes = await apiJson<{ ok: boolean; service: string }>(
      baseUrl,
      '/api/health',
    );
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.data.ok, true);

    const vHealth = await apiJson<{
      ok: boolean;
      totalQuestionsCount: number;
      activeApprovedCount: number;
      verifierPubkeyHex: string;
    }>(baseUrl, '/api/verifier/health');
    assert.equal(vHealth.status, 200);
    assert.equal(vHealth.data.ok, true);
    assert.equal(vHealth.data.totalQuestionsCount, 340);
    assert.equal(vHealth.data.activeApprovedCount, 300);
    assert.equal(vHealth.data.verifierPubkeyHex, verifierConfig.verifierPublicKeyHex);

    console.log('2. Testing zero-friction Guest solo_practice via Verifier (no answer leaks, replay protection)...');
    const guestIssue = await apiJson<IssuedVerifierRound>(
      baseUrl,
      '/api/verifier/v1/rounds/issue',
      {
        method: 'POST',
        body: {
          mode: 'solo_practice',
          seenIds: [],
          // Should be ignored/never promoted to ranked in solo_practice
          playerAddress: '0x000000000000000000000000000000000000000000000000000000000000b0b1',
        },
      },
    );
    assert.equal(guestIssue.status, 201);
    assert.equal(guestIssue.data.mode, 'solo_practice');
    assert.equal(guestIssue.data.playerAddress, null);
    assert.equal(guestIssue.data.questions.length, 10);

    const issuedJson = JSON.stringify(guestIssue.data);
    assert.equal(issuedJson.includes('correctIndex'), false);
    assert.equal(issuedJson.includes('originalIndex'), false);
    assert.equal(issuedJson.includes('explanation'), false);
    assert.equal(issuedJson.includes('sourceUrl'), false);
    assert.equal(issuedJson.includes('verifiedDate'), false);

    // Reject client-supplied score tampering
    const tampered = await apiJson<{ error: string }>(
      baseUrl,
      '/api/verifier/v1/rounds/verify',
      {
        method: 'POST',
        body: {
          roundToken: guestIssue.data.roundToken,
          score: 1000,
          answers: buildAnswersFromBank(guestIssue.data.questions, 'perfect'),
        },
      },
    );
    assert.equal(tampered.status, 400);
    assert.equal(tampered.data.error, 'CLIENT_SCORE_REJECTED');

    // Legitimate guest verification (7 right, 2 wrong, 1 timeout = 700 pts)
    const guestAnswers = buildAnswersFromBank(
      guestIssue.data.questions,
      'mixed_with_timeout',
    );
    const guestVerify = await apiJson<VerifierRoundVerifyResponse>(
      baseUrl,
      '/api/verifier/v1/rounds/verify',
      {
        method: 'POST',
        body: {
          roundToken: guestIssue.data.roundToken,
          answers: guestAnswers,
        },
      },
    );
    assert.equal(guestVerify.status, 200);
    assert.equal(guestVerify.data.result.score, 700);
    assert.equal(guestVerify.data.result.correctCount, 7);
    assert.equal(guestVerify.data.result.incorrectCount, 2);
    assert.equal(guestVerify.data.result.unansweredCount, 1);
    assert.equal(guestVerify.data.attestation, null);
    assert.ok(guestVerify.data.result.records[0].explanation.length > 0);

    // Replay must be rejected
    const guestReplay = await apiJson<{ error: string }>(
      baseUrl,
      '/api/verifier/v1/rounds/verify',
      {
        method: 'POST',
        body: {
          roundToken: guestIssue.data.roundToken,
          answers: guestAnswers,
        },
      },
    );
    assert.equal(guestReplay.status, 409);
    assert.equal(guestReplay.data.error, 'ROUND_TOKEN_ALREADY_SUBMITTED');

    console.log('3. Enforcing Google zkLogin gate (unauthenticated and Discord-only must fail ranked/challenge)...');
    const discordPlayer = upsertDiscordPlayer({
      discordUserId: '700000000000000001',
      username: 'phase3_discord_user',
      globalName: 'Phase 3 Tester',
      avatarHash: 'avatar_p3',
    });
    const discordSession = createAuthSession(discordPlayer.id);

    for (const mode of ['solo_ranked', 'challenge'] as const) {
      const unauthRes = await apiJson<{ error: string }>(
        baseUrl,
        '/api/verifier/v1/rounds/issue',
        {
          method: 'POST',
          body: { mode, challengeId: '0x1' },
        },
      );
      assert.equal(unauthRes.status, 401);
      assert.equal(unauthRes.data.error, 'ZKLOGIN_REQUIRED');

      const discordOnlyRes = await apiJson<{ error: string }>(
        baseUrl,
        '/api/verifier/v1/rounds/issue',
        {
          method: 'POST',
          discordToken: discordSession.token,
          body: { mode, challengeId: '0x1' },
        },
      );
      assert.equal(discordOnlyRes.status, 401);
      assert.equal(discordOnlyRes.data.error, 'ZKLOGIN_REQUIRED');
    }

    console.log('4. Testing mocked Google OIDC -> zkLogin session, HKDF salt, prover missing honesty, & RoundAttestation signature...');
    const ephKp = new Ed25519Keypair();
    const randomness = generateRandomness();
    const maxEpoch = 9999;
    const nonce = generateNonce(ephKp.getPublicKey(), maxEpoch, randomness);

    const urlRes = await apiJson<{ url: string; state: string; redirectUri: string }>(
      baseUrl,
      `/api/zklogin/url?nonce=${encodeURIComponent(nonce)}&redirectOrigin=${encodeURIComponent(baseUrl)}`,
    );
    assert.equal(urlRes.status, 200);
    assert.ok(urlRes.data.url.includes('accounts.google.com'));

    const publishedOriginRes = await apiJson<{ url: string; redirectUri: string }>(
      baseUrl,
      `/api/zklogin/url?nonce=${encodeURIComponent(nonce)}&redirectOrigin=${encodeURIComponent('https://suiquickfire.ai.studio')}`,
    );
    assert.equal(publishedOriginRes.status, 200);
    assert.equal(
      publishedOriginRes.data.redirectUri,
      'https://suiquickfire.ai.studio/auth/google/callback',
    );

    const untrustedOriginRes = await apiJson<{ error: string }>(
      baseUrl,
      `/api/zklogin/url?nonce=${encodeURIComponent(nonce)}&redirectOrigin=${encodeURIComponent('https://evil.example.com')}`,
    );
    assert.equal(untrustedOriginRes.status, 400);
    assert.equal(untrustedOriginRes.data.error, 'INVALID_REDIRECT_ORIGIN');

    const callbackPageRes = await fetch(`${baseUrl}/auth/google/callback`);
    assert.equal(callbackPageRes.status, 200);
    const callbackHtml = await callbackPageRes.text();
    assert.ok(callbackHtml.includes('/#zklogin_id_token='));
    assert.ok(callbackHtml.includes('BroadcastChannel'));

    const sub = 'google-oidc-sub-phase3-001';
    const idToken = makeFakeGoogleJwt({
      iss: 'https://accounts.google.com',
      aud: testGoogleClientId,
      sub,
      nonce,
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    claimsStore.set(idToken, {
      iss: 'https://accounts.google.com',
      aud: testGoogleClientId,
      sub,
      nonce,
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const zkSessionRes = await apiJson<{
      authenticated: boolean;
      sessionToken: string;
      appSessionToken: string;
      player: PlayerProfile;
      suiAddress: string;
      userSalt: string;
      hasPersistentSaltSecret: boolean;
    }>(baseUrl, '/api/zklogin/session', {
      method: 'POST',
      origin: baseUrl,
      body: {
        idToken,
        state: urlRes.data.state,
        maxEpoch,
      },
    });
    assert.equal(zkSessionRes.status, 200);
    assert.equal(zkSessionRes.data.authenticated, true);
    assert.equal(zkSessionRes.data.hasPersistentSaltSecret, true);
    assert.ok(zkSessionRes.data.appSessionToken, 'zkLogin must auto-issue unified sq_session app token');
    assert.equal(zkSessionRes.data.player.zkLoginLinked, true);
    assert.equal(zkSessionRes.data.player.discordLinked, false);
    assert.equal(zkSessionRes.data.player.discordUserId, null);
    assert.equal(zkSessionRes.data.player.suiAddress, zkSessionRes.data.suiAddress);

    const expectedSalt = deriveStatelessUserSalt({
      iss: 'https://accounts.google.com',
      aud: testGoogleClientId,
      sub,
    });
    assert.equal(zkSessionRes.data.userSalt, expectedSalt);
    assert.equal(
      zkSessionRes.data.suiAddress,
      jwtToAddress(idToken, expectedSalt, false).toLowerCase(),
    );

    const zkToken = zkSessionRes.data.sessionToken;
    const zkAppToken = zkSessionRes.data.appSessionToken;
    const zkMe = await apiJson<{
      authenticated: boolean;
      suiAddress: string;
      appSessionToken: string | null;
      player: PlayerProfile | null;
    }>(baseUrl, '/api/zklogin/me', {
      zkToken,
      discordToken: zkAppToken,
    });
    assert.equal(zkMe.status, 200);
    assert.equal(zkMe.data.authenticated, true);
    assert.equal(zkMe.data.suiAddress, zkSessionRes.data.suiAddress);
    assert.equal(zkMe.data.player?.id, zkSessionRes.data.player.id);

    // Returning zkLogin login retrieves the exact same player & suiAddress
    const returnUrlRes = await apiJson<{ url: string; state: string }>(
      baseUrl,
      `/api/zklogin/url?nonce=${encodeURIComponent(nonce)}&redirectOrigin=${encodeURIComponent(baseUrl)}`,
    );
    const returnZkRes = await apiJson<{
      player: PlayerProfile;
      suiAddress: string;
    }>(baseUrl, '/api/zklogin/session', {
      method: 'POST',
      origin: baseUrl,
      body: { idToken, state: returnUrlRes.data.state, maxEpoch },
    });
    assert.equal(returnZkRes.status, 200);
    assert.equal(returnZkRes.data.player.id, zkSessionRes.data.player.id);
    assert.equal(returnZkRes.data.suiAddress, zkSessionRes.data.suiAddress);

    // Profile customization works immediately for zkLogin-only accounts without Discord
    const customizeRes = await apiJson<{ player: PlayerProfile }>(
      baseUrl,
      '/api/player/profile',
      {
        method: 'PATCH',
        discordToken: zkAppToken,
        body: {
          customDisplayName: 'ZkQuickPilot',
          customAvatarPreset: 'sui_droplet',
        },
      },
    );
    assert.equal(customizeRes.status, 200);
    assert.equal(customizeRes.data.player.effectiveDisplayName, 'ZkQuickPilot');
    assert.equal(customizeRes.data.player.discordLinked, false);

    // Discord-link attestation with zkLogin-only app token (no Discord linked) must fail cleanly 400
    const missingDiscordLinkRes = await apiJson<{ error: string }>(
      baseUrl,
      '/api/sui/discord-link/attest',
      {
        method: 'POST',
        discordToken: zkAppToken,
        zkToken,
        body: {},
      },
    );
    assert.equal(missingDiscordLinkRes.status, 400);
    assert.equal(missingDiscordLinkRes.data.error, 'DISCORD_REQUIRED');

    // Without ZKLOGIN_PROVER_URL, /api/sui/zklogin/prove fails honestly with 503
    const proverRes = await apiJson<{ error: string }>(
      baseUrl,
      '/api/sui/zklogin/prove',
      {
        method: 'POST',
        zkToken,
        body: {
          jwt: idToken,
          extendedEphemeralPublicKey: '123456',
          maxEpoch,
          jwtRandomness: randomness,
          salt: expectedSalt,
        },
      },
    );
    assert.equal(proverRes.status, 503);
    assert.equal(proverRes.data.error, 'PROVER_NOT_CONFIGURED');

    // Prover returning 200 with incomplete payload must be rejected 502 (never forwarded as 200 {});
    // valid wrapped { data: { ... } } payload must unwrap and pass through cleanly
    let proverMode: 'incomplete' | 'valid' = 'incomplete';
    const mockProverServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (proverMode === 'incomplete') {
        res.end(JSON.stringify({ data: { unexpected: true } }));
      } else {
        res.end(
          JSON.stringify({
            data: {
              proofPoints: { a: ['1'], b: [['2']], c: ['3'] },
              issBase64Details: { value: 'aHR0cHM6Ly9hY2NvdW50cy5nb29nbGUuY29t', indexMod4: 2 },
              headerBase64: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9',
            },
          }),
        );
      }
    });
    await new Promise<void>((resolve) => {
      mockProverServer.listen(0, '127.0.0.1', () => resolve());
    });
    const mockProverUrl = `http://127.0.0.1:${(mockProverServer.address() as AddressInfo).port}/v1`;
    process.env.ZKLOGIN_PROVER_URL = mockProverUrl;
    try {
      const incompleteProofRes = await apiJson<{ error: string }>(
        baseUrl,
        '/api/sui/zklogin/prove',
        {
          method: 'POST',
          zkToken,
          body: {
            jwt: idToken,
            extendedEphemeralPublicKey: '123456',
            maxEpoch,
            jwtRandomness: randomness,
            salt: expectedSalt,
          },
        },
      );
      assert.equal(incompleteProofRes.status, 502);
      assert.equal(incompleteProofRes.data.error, 'ZKLOGIN_PROVER_INCOMPLETE');

      proverMode = 'valid';
      const validProofRes = await apiJson<{
        proofPoints?: unknown;
        issBase64Details?: unknown;
        headerBase64?: string;
      }>(baseUrl, '/api/sui/zklogin/prove', {
        method: 'POST',
        zkToken,
        body: {
          jwt: idToken,
          extendedEphemeralPublicKey: '123456',
          maxEpoch,
          jwtRandomness: randomness,
          salt: expectedSalt,
        },
      });
      assert.equal(validProofRes.status, 200);
      assert.ok(validProofRes.data.proofPoints);
      assert.ok(validProofRes.data.issBase64Details);
      assert.equal(
        validProofRes.data.headerBase64,
        'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9',
      );
    } finally {
      delete process.env.ZKLOGIN_PROVER_URL;
      await new Promise<void>((resolve, reject) =>
        mockProverServer.close((err) => (err ? reject(err) : resolve())),
      );
    }

    // Mismatched playerAddress must fail 403
    const mismatchRes = await apiJson<{ error: string }>(
      baseUrl,
      '/api/verifier/v1/rounds/issue',
      {
        method: 'POST',
        zkToken,
        body: {
          mode: 'solo_ranked',
          playerAddress: '0x000000000000000000000000000000000000000000000000000000000000dead',
        },
      },
    );
    assert.equal(mismatchRes.status, 403);
    assert.equal(mismatchRes.data.error, 'PLAYER_IDENTITY_MISMATCH');

    // Ranked solo issue + verify -> valid Ed25519 RoundAttestation
    const rankedIssue = await apiJson<IssuedVerifierRound>(
      baseUrl,
      '/api/verifier/v1/rounds/issue',
      {
        method: 'POST',
        zkToken,
        body: { mode: 'solo_ranked', seenIds: [] },
      },
    );
    assert.equal(rankedIssue.status, 201);
    assert.equal(rankedIssue.data.mode, 'solo_ranked');
    assert.equal(rankedIssue.data.playerAddress, zkSessionRes.data.suiAddress);

    const rankedVerify = await apiJson<VerifierRoundVerifyResponse>(
      baseUrl,
      '/api/verifier/v1/rounds/verify',
      {
        method: 'POST',
        zkToken,
        discordToken: zkAppToken,
        body: {
          roundToken: rankedIssue.data.roundToken,
          answers: buildAnswersFromBank(rankedIssue.data.questions, 'perfect'),
        },
      },
    );
    assert.equal(rankedVerify.status, 200);
    assert.equal(rankedVerify.data.result.score, 1000);
    assert.ok(rankedVerify.data.attestation);
    assert.equal(rankedVerify.data.attestation.kind, 'RoundAttestation');
    assert.equal(rankedVerify.data.savedGame?.id, rankedVerify.data.roundId);
    assert.equal(rankedVerify.data.savedGame?.onChainStatus, 'pending');
    assert.equal(rankedVerify.data.player?.stats.verifiedGamesPlayed, 1);
    assert.equal(rankedVerify.data.player?.stats.offChainVerifiedGames, 1);
    assert.equal(rankedVerify.data.player?.stats.onChainConfirmedGames, 0);

    // Immediate off-chain history & unified leaderboard inclusion without on-chain PlayerProfile
    const zkHistoryRes = await apiJson<{ games: PersistedGameSummary[] }>(
      baseUrl,
      '/api/player/history',
      { discordToken: zkAppToken },
    );
    assert.equal(zkHistoryRes.status, 200);
    assert.equal(zkHistoryRes.data.games.length, 1);
    assert.equal(zkHistoryRes.data.games[0].id, rankedVerify.data.roundId);
    assert.equal(zkHistoryRes.data.games[0].onChainStatus, 'pending');

    const unifiedLbPreConfirm = await apiJson<LeaderboardResponse>(
      baseUrl,
      '/api/leaderboard?scope=all_time',
      { discordToken: zkAppToken },
    );
    assert.equal(unifiedLbPreConfirm.status, 200);
    assert.equal(unifiedLbPreConfirm.data.totalRankedPlayers, 1);
    assert.equal(unifiedLbPreConfirm.data.entries[0].playerId, zkSessionRes.data.player.id);
    assert.equal(unifiedLbPreConfirm.data.entries[0].onChainGames, 0);
    assert.equal(unifiedLbPreConfirm.data.entries[0].offChainGames, 1);

    const roundAtt = rankedVerify.data.attestation as RoundAttestationPayload;
    const expectedRoundBcs = encodeRoundAttestation({
      configId: verifierConfig.gameConfigId,
      roundIdBytes: Buffer.from(hexToBytes(roundAtt.payload.roundIdHex)),
      player: roundAtt.payload.player,
      score: roundAtt.payload.score,
      correctCount: roundAtt.payload.correctCount,
      accuracyPct: roundAtt.payload.accuracyPct,
      totalTimeMs: roundAtt.payload.totalTimeMs,
      bankVersionBytes: Buffer.from(hexToBytes(roundAtt.payload.bankVersionHex)),
      answersDigest: Buffer.from(hexToBytes(roundAtt.payload.answersDigestHex)),
      issuedAtMs: roundAtt.payload.issuedAtMs,
    });
    assert.equal(`0x${expectedRoundBcs.toString('hex')}`, roundAtt.bcsHex);
    assert.equal(
      verifyAttestationSignature(
        verifierConfig.verifierPublicKeyRaw,
        Buffer.from(hexToBytes(roundAtt.signatureHex)),
        expectedRoundBcs,
      ),
      true,
    );

    console.log('4b. Testing GraphQL confirmation, forged TX rejection, delayed/expired recovery, cross-player isolation, & bidirectional linking...');
    // Spin up a local mock Sui GraphQL server to exercise the REAL defaultVerifyRoundTransaction flow
    const mockTxMap = new Map<string, Record<string, unknown> | null>();
    const mockGraphqlServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
      });
      req.on('end', () => {
        const parsed = JSON.parse(raw || '{}') as { variables?: { digest?: string } };
        const digest = parsed.variables?.digest ?? '';
        const txPayload = mockTxMap.get(digest) ?? null;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: { transaction: txPayload } }));
      });
    });
    await new Promise<void>((resolve) => {
      mockGraphqlServer.listen(0, '127.0.0.1', () => resolve());
    });
    const mockGqlPort = (mockGraphqlServer.address() as AddressInfo).port;
    const mockGqlUrl = `http://127.0.0.1:${mockGqlPort}/graphql`;
    const gqlVerifyApp = await createApp({
      enableVite: false,
      zkLoginOptions: {
        verifyIdToken: async (tok, expectedClientId) => {
          const stored = claimsStore.get(tok);
          if (!stored || stored.aud !== expectedClientId) {
            throw new Error('Mock Google ID token rejected.');
          }
          return stored;
        },
      },
      suiOptions: {
        verifierConfig,
        graphqlUrl: mockGqlUrl,
      },
    });
    const gqlServer = await new Promise<ReturnType<typeof gqlVerifyApp.listen>>((resolve) => {
      const s = gqlVerifyApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const gqlBaseUrl = `http://127.0.0.1:${(gqlServer.address() as AddressInfo).port}`;

    try {
      const roundId1 = rankedVerify.data.roundId;
      const validDigest = '5xW9hQ2pL4mN8vR3tY7zB1cD6fG2jK9mP4qS8uW2xZ5a';
      const failedDigest = '6yX1iR3qM5nP9wS4uZ8aC2dE7gH3kM1nQ5rT9vX3yA6b';
      const wrongSenderDigest = '7zY1jS4rN6pQ1xT5vA9bD3eF8hJ4mM1nR6sU2wY4zB7c';
      const wrongEventDigest = '8aZ2kT5sP7qQ1yU6wB2cE4fG9iJ5mN2pS7tV1xZ5aC8d';
      const otherDigest = '9bA3mU6tP8qR2zV7xC1dF5gH2jK6nP3qT8uW2yA6bD9e';

      // Status endpoint MUST refuse client-supplied 'confirmed'
      const fakeStatusRes = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId1}/status`,
        {
          method: 'POST',
          zkToken,
          discordToken: zkAppToken,
          body: { status: 'confirmed' },
        },
      );
      assert.equal(fakeStatusRes.status, 400);
      assert.equal(fakeStatusRes.data.error, 'INVALID_STATUS');

      // Malformed TX digest rejected
      const badDigestRes = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId1}/confirm`,
        {
          method: 'POST',
          zkToken,
          discordToken: zkAppToken,
          body: { txDigest: 'not-a-valid-base58-digest!' },
        },
      );
      assert.equal(badDigestRes.status, 400);
      assert.equal(badDigestRes.data.error, 'INVALID_TX_DIGEST');

      // Failed transaction rejected without marking confirmed
      mockTxMap.set(failedDigest, {
        digest: failedDigest,
        sender: { address: zkSessionRes.data.suiAddress },
        effects: { status: 'FAILURE', timestamp: new Date().toISOString(), events: { nodes: [] } },
      });
      const failedTxRes = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId1}/confirm`,
        {
          method: 'POST',
          zkToken,
          discordToken: zkAppToken,
          body: { txDigest: failedDigest },
        },
      );
      assert.equal(failedTxRes.status, 400);
      assert.equal(failedTxRes.data.error, 'TX_VERIFICATION_FAILED');

      // Wrong sender rejected
      mockTxMap.set(wrongSenderDigest, {
        digest: wrongSenderDigest,
        sender: { address: '0x000000000000000000000000000000000000000000000000000000000000dead' },
        effects: { status: 'SUCCESS', timestamp: new Date().toISOString(), events: { nodes: [] } },
      });
      const wrongSenderRes = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId1}/confirm`,
        {
          method: 'POST',
          zkToken,
          discordToken: zkAppToken,
          body: { txDigest: wrongSenderDigest },
        },
      );
      assert.equal(wrongSenderRes.status, 400);
      assert.equal(wrongSenderRes.data.error, 'TX_VERIFICATION_FAILED');

      // Wrong RoundCompletedEvent round_id rejected
      mockTxMap.set(wrongEventDigest, {
        digest: wrongEventDigest,
        sender: { address: zkSessionRes.data.suiAddress },
        effects: {
          status: 'SUCCESS',
          timestamp: new Date().toISOString(),
          events: {
            nodes: [
              {
                contents: {
                  type: { repr: `${verifierConfig.packageId}::quickfire::RoundCompletedEvent` },
                  json: {
                    player: zkSessionRes.data.suiAddress,
                    round_id: Buffer.from('rnd_wrong_round_id', 'utf8').toString('base64'),
                  },
                },
              },
            ],
          },
        },
      });
      const wrongEventRes = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId1}/confirm`,
        {
          method: 'POST',
          zkToken,
          discordToken: zkAppToken,
          body: { txDigest: wrongEventDigest },
        },
      );
      assert.equal(wrongEventRes.status, 400);
      assert.equal(wrongEventRes.data.error, 'TX_VERIFICATION_FAILED');

      // Valid RoundCompletedEvent + SUCCESS transaction confirms round & increments stats
      mockTxMap.set(validDigest, {
        digest: validDigest,
        sender: { address: zkSessionRes.data.suiAddress },
        effects: {
          status: 'SUCCESS',
          timestamp: new Date().toISOString(),
          events: {
            nodes: [
              {
                contents: {
                  type: { repr: `${verifierConfig.packageId}::quickfire::RoundCompletedEvent` },
                  json: {
                    player: zkSessionRes.data.suiAddress,
                    round_id: Buffer.from(roundId1, 'utf8').toString('base64'),
                  },
                },
              },
            ],
          },
        },
      });
      const confirmRes = await apiJson<{
        confirmed: boolean;
        game: PersistedGameSummary;
        player: PlayerProfile;
      }>(gqlBaseUrl, `/api/sui/rounds/${roundId1}/confirm`, {
        method: 'POST',
        zkToken,
        discordToken: zkAppToken,
        body: { txDigest: validDigest },
      });
      assert.equal(confirmRes.status, 200);
      assert.equal(confirmRes.data.confirmed, true);
      assert.equal(confirmRes.data.game.onChainStatus, 'confirmed');
      assert.equal(confirmRes.data.game.onChainTxDigest, validDigest);
      assert.equal(confirmRes.data.player.stats.onChainConfirmedGames, 1);
      assert.equal(confirmRes.data.player.stats.offChainVerifiedGames, 0);

      // Idempotent repeat /confirm with same digest succeeds without double-counting
      const idempotentConfirm = await apiJson<{
        confirmed: boolean;
        player: PlayerProfile;
      }>(gqlBaseUrl, `/api/sui/rounds/${roundId1}/confirm`, {
        method: 'POST',
        zkToken,
        discordToken: zkAppToken,
        body: { txDigest: validDigest },
      });
      assert.equal(idempotentConfirm.status, 200);
      assert.equal(idempotentConfirm.data.player.stats.onChainConfirmedGames, 1);

      // Confirm with another digest returns 409; fetching attestation after confirm returns 409
      const diffDigestConfirm = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId1}/confirm`,
        {
          method: 'POST',
          zkToken,
          discordToken: zkAppToken,
          body: { txDigest: otherDigest },
        },
      );
      assert.equal(diffDigestConfirm.status, 409);
      assert.equal(diffDigestConfirm.data.error, 'ROUND_ALREADY_CONFIRMED');

      const postConfirmAttRes = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId1}/attestation`,
        { zkToken, discordToken: zkAppToken },
      );
      assert.equal(postConfirmAttRes.status, 409);

      // Second solo_ranked round: test delayed recovery, attestation retrieval, TTL 410, and cross-player 404 isolation
      const issue2 = await apiJson<IssuedVerifierRound>(
        gqlBaseUrl,
        '/api/verifier/v1/rounds/issue',
        { method: 'POST', zkToken, body: { mode: 'solo_ranked', seenIds: [] } },
      );
      const verify2 = await apiJson<VerifierRoundVerifyResponse>(
        gqlBaseUrl,
        '/api/verifier/v1/rounds/verify',
        {
          method: 'POST',
          zkToken,
          discordToken: zkAppToken,
          body: {
            roundToken: issue2.data.roundToken,
            answers: buildAnswersFromBank(issue2.data.questions, 'mixed_with_timeout'),
          },
        },
      );
      assert.equal(verify2.status, 200);
      const roundId2 = verify2.data.roundId;

      const delayRes = await apiJson<{ game: PersistedGameSummary; player: PlayerProfile }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId2}/status`,
        {
          method: 'POST',
          zkToken,
          discordToken: zkAppToken,
          body: { status: 'delayed', error: '0 SUI Testnet gas balance.' },
        },
      );
      assert.equal(delayRes.status, 200);
      assert.equal(delayRes.data.game.onChainStatus, 'delayed');
      assert.equal(delayRes.data.game.onChainError, '0 SUI Testnet gas balance.');
      assert.equal(delayRes.data.player.stats.verifiedTotalPoints, 1700);

      const refetchAttRes = await apiJson<{
        roundId: string;
        onChainStatus: string;
        attestation: RoundAttestationPayload;
      }>(gqlBaseUrl, `/api/sui/rounds/${roundId2}/attestation`, {
        zkToken,
        discordToken: zkAppToken,
      });
      assert.equal(refetchAttRes.status, 200);
      assert.equal(refetchAttRes.data.roundId, roundId2);
      assert.equal(refetchAttRes.data.attestation.payload.score, 700);

      // Cross-player isolation: Player 2 cannot read/mutate/confirm Player 1's round
      const p2Kp = new Ed25519Keypair();
      const p2Nonce = generateNonce(p2Kp.getPublicKey(), maxEpoch, generateRandomness());
      const p2Url = await apiJson<{ state: string }>(
        gqlBaseUrl,
        `/api/zklogin/url?nonce=${encodeURIComponent(p2Nonce)}&redirectOrigin=${encodeURIComponent(gqlBaseUrl)}`,
      );
      const p2Sub = 'google-oidc-sub-phase3-002';
      const p2Jwt = makeFakeGoogleJwt({
        iss: 'https://accounts.google.com',
        aud: testGoogleClientId,
        sub: p2Sub,
        nonce: p2Nonce,
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      claimsStore.set(p2Jwt, {
        iss: 'https://accounts.google.com',
        aud: testGoogleClientId,
        sub: p2Sub,
        nonce: p2Nonce,
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      const p2ZkSession = await apiJson<{
        sessionToken: string;
        appSessionToken: string;
      }>(gqlBaseUrl, '/api/zklogin/session', {
        method: 'POST',
        origin: gqlBaseUrl,
        body: { idToken: p2Jwt, state: p2Url.data.state, maxEpoch },
      });
      assert.equal(p2ZkSession.status, 200);

      const crossAtt = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId2}/attestation`,
        {
          zkToken: p2ZkSession.data.sessionToken,
          discordToken: p2ZkSession.data.appSessionToken,
        },
      );
      assert.equal(crossAtt.status, 404);
      const crossStatus = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId2}/status`,
        {
          method: 'POST',
          zkToken: p2ZkSession.data.sessionToken,
          discordToken: p2ZkSession.data.appSessionToken,
          body: { status: 'failed' },
        },
      );
      assert.equal(crossStatus.status, 404);
      const crossConfirm = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId2}/confirm`,
        {
          method: 'POST',
          zkToken: p2ZkSession.data.sessionToken,
          discordToken: p2ZkSession.data.appSessionToken,
          body: { txDigest: validDigest },
        },
      );
      assert.equal(crossConfirm.status, 404);

      // Expired stored attestation returns 410 ATTESTATION_EXPIRED while preserving DB score
      const expiredAttPayload: RoundAttestationPayload = {
        ...refetchAttRes.data.attestation,
        payload: {
          ...refetchAttRes.data.attestation.payload,
          issuedAtMs: Date.now() - verifierConfig.attestationTtlMs - 60_000,
        },
      };
      getDb()
        .prepare('UPDATE game_sessions SET on_chain_attestation_json = ? WHERE id = ?')
        .run(JSON.stringify(expiredAttPayload), roundId2);
      const expiredAttRes = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/sui/rounds/${roundId2}/attestation`,
        { zkToken, discordToken: zkAppToken },
      );
      assert.equal(expiredAttRes.status, 410);
      assert.equal(expiredAttRes.data.error, 'ATTESTATION_EXPIRED');

      // Bidirectional linking:
      // (a) zkLogin -> Discord via /api/auth/session/exchange merges cleanly into 1 row without duplicate leaderboard entries
      const freshDiscordForZk = upsertDiscordPlayer({
        discordUserId: '700000000000000099',
        username: 'zk_merged_discord',
        globalName: 'ZK Merged Discord',
        avatarHash: null,
      });
      const exchangeToken = createAuthSession(freshDiscordForZk.id).token;
      const exchangeCode = createOAuthExchangeCode(exchangeToken);
      const mergeZkToDiscord = await apiJson<{
        authenticated: boolean;
        player: PlayerProfile;
      }>(gqlBaseUrl, '/api/auth/session/exchange', {
        method: 'POST',
        origin: gqlBaseUrl,
        zkToken,
        body: { authCode: exchangeCode },
      });
      assert.equal(mergeZkToDiscord.status, 200);
      assert.equal(mergeZkToDiscord.data.player.id, zkSessionRes.data.player.id);
      assert.equal(mergeZkToDiscord.data.player.zkLoginLinked, true);
      assert.equal(mergeZkToDiscord.data.player.discordLinked, true);
      assert.equal(mergeZkToDiscord.data.player.discordUsername, 'zk_merged_discord');
      assert.equal(mergeZkToDiscord.data.player.stats.verifiedTotalPoints, 1700);

      // (b) Discord -> zkLogin via /api/zklogin/session merges Player 2's zkLogin into discordSession cleanly
      const mergeDiscordToZk = await apiJson<{
        authenticated: boolean;
        player: PlayerProfile;
      }>(gqlBaseUrl, '/api/zklogin/session', {
        method: 'POST',
        origin: gqlBaseUrl,
        discordToken: discordSession.token,
        body: { idToken: p2Jwt, state: p2Url.data.state, maxEpoch },
      });
      assert.equal(mergeDiscordToZk.status, 200);
      assert.equal(mergeDiscordToZk.data.player.id, discordPlayer.id);
      assert.equal(mergeDiscordToZk.data.player.discordLinked, true);
      assert.equal(mergeDiscordToZk.data.player.zkLoginLinked, true);

      // (c) Account conflict rejection (409 ACCOUNT_LINK_CONFLICT) when Discord already linked to a different Sui address
      const conflictDiscord = upsertDiscordPlayer({
        discordUserId: '700000000000000088',
        username: 'conflict_discord',
        globalName: 'Conflict Discord',
        avatarHash: null,
      });
      const conflictSession = createAuthSession(conflictDiscord.id);
      // Link conflictDiscord to a third address, then try exchanging it while signed in with zkToken (Player 1)
      const conflictCode = createOAuthExchangeCode(
        createAuthSession(zkSessionRes.data.player.id).token,
      );
      void conflictCode;
      const p3Kp = new Ed25519Keypair();
      const p3Nonce = generateNonce(p3Kp.getPublicKey(), maxEpoch, generateRandomness());
      const p3Url = await apiJson<{ state: string }>(
        gqlBaseUrl,
        `/api/zklogin/url?nonce=${encodeURIComponent(p3Nonce)}&redirectOrigin=${encodeURIComponent(gqlBaseUrl)}`,
      );
      const p3Sub = 'google-oidc-sub-phase3-003';
      const p3Jwt = makeFakeGoogleJwt({
        iss: 'https://accounts.google.com',
        aud: testGoogleClientId,
        sub: p3Sub,
        nonce: p3Nonce,
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      claimsStore.set(p3Jwt, {
        iss: 'https://accounts.google.com',
        aud: testGoogleClientId,
        sub: p3Sub,
        nonce: p3Nonce,
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      const linkConflictSeed = await apiJson<{ authenticated: boolean }>(
        gqlBaseUrl,
        '/api/zklogin/session',
        {
          method: 'POST',
          origin: gqlBaseUrl,
          discordToken: conflictSession.token,
          body: { idToken: p3Jwt, state: p3Url.data.state, maxEpoch },
        },
      );
      assert.equal(linkConflictSeed.status, 200);

      // Now try linking Player 1's zkLogin into conflictSession -> must fail 409 ACCOUNT_LINK_CONFLICT
      const linkConflictAttempt = await apiJson<{ error: string }>(
        gqlBaseUrl,
        '/api/zklogin/session',
        {
          method: 'POST',
          origin: gqlBaseUrl,
          discordToken: conflictSession.token,
          body: { idToken, state: urlRes.data.state, maxEpoch },
        },
      );
      assert.equal(linkConflictAttempt.status, 409);
      assert.equal(linkConflictAttempt.data.error, 'ACCOUNT_LINK_CONFLICT');

      // (d) Discord-only OAuth initiation and standalone exchange require zkLogin
      const discordUrlNoZk = await apiJson<{ error: string }>(
        gqlBaseUrl,
        `/api/auth/discord/url?redirectOrigin=${encodeURIComponent(gqlBaseUrl)}`,
      );
      assert.equal(discordUrlNoZk.status, 401);
      assert.equal(discordUrlNoZk.data.error, 'ZKLOGIN_REQUIRED');

      const standaloneDiscord = upsertDiscordPlayer({
        discordUserId: '700000000000000077',
        username: 'standalone_discord_blocked',
        globalName: 'Standalone Blocked',
        avatarHash: null,
      });
      const standaloneCode = createOAuthExchangeCode(
        createAuthSession(standaloneDiscord.id).token,
      );
      const standaloneExchange = await apiJson<{ error: string }>(
        gqlBaseUrl,
        '/api/auth/session/exchange',
        {
          method: 'POST',
          origin: gqlBaseUrl,
          body: { authCode: standaloneCode },
        },
      );
      assert.equal(standaloneExchange.status, 401);
      assert.equal(standaloneExchange.data.error, 'ZKLOGIN_REQUIRED');

      // Unified leaderboard must contain zero duplicate rows for Player 1
      const lbAfterLink = await apiJson<LeaderboardResponse>(
        gqlBaseUrl,
        '/api/leaderboard?scope=all_time',
      );
      assert.equal(lbAfterLink.status, 200);
      const p1Rows = lbAfterLink.data.entries.filter(
        (e) => e.playerId === zkSessionRes.data.player.id,
      );
      assert.equal(p1Rows.length, 1);
      assert.equal(p1Rows[0].onChainGames, 1);
      assert.equal(p1Rows[0].offChainGames, 1);

      // Verify Move contract create_profile transfer::transfer design constraint & PTB builder integrity
      const moveSource = fs.readFileSync(
        path.resolve('move/sui_quickfire/sources/quickfire.move'),
        'utf8',
      );
      assert.ok(
        moveSource.includes('transfer::transfer(profile, sender);'),
        'Deployed Move contract transfers PlayerProfile rather than returning it, requiring sequential create_profile -> submit_verified_round without breaking deployed package.',
      );
      assert.ok(moveSource.includes('assert!(profile.owner == sender, ENotProfileOwner);'));
      assert.ok(moveSource.includes('assert!(!config.used_rounds.contains(round_id), ERoundAlreadyUsed);'));

      const profileTx = buildCreateProfileTx({
        displayName: 'ZkQuickPilot',
        avatarPreset: 'sui_droplet',
      });
      const submitTx = buildSubmitVerifiedRoundTx({
        profileId: '0x0000000000000000000000000000000000000000000000000000000000001234',
        attestation: roundAtt,
      });
      assert.equal(profileTx.getData().commands.length, 1);
      assert.equal(submitTx.getData().commands.length, 1);
    } finally {
      await new Promise<void>((resolve, reject) =>
        gqlServer.close((err) => (err ? reject(err) : resolve())),
      );
      await new Promise<void>((resolve, reject) =>
        mockGraphqlServer.close((err) => (err ? reject(err) : resolve())),
      );
    }

    console.log('5. Testing dual-auth Discord + Google zkLogin DiscordLinkAttestation...');
    const linkOnlyZk = await apiJson<{ error: string }>(
      baseUrl,
      '/api/sui/discord-link/attest',
      { method: 'POST', zkToken, body: {} },
    );
    assert.equal(linkOnlyZk.status, 401);

    const linkOnlyDiscord = await apiJson<{ error: string }>(
      baseUrl,
      '/api/sui/discord-link/attest',
      { method: 'POST', discordToken: discordSession.token, body: {} },
    );
    assert.equal(linkOnlyDiscord.status, 401);

    const linkDual = await apiJson<DiscordLinkAttestationPayload>(
      baseUrl,
      '/api/sui/discord-link/attest',
      {
        method: 'POST',
        discordToken: discordSession.token,
        zkToken,
        body: {},
      },
    );
    assert.equal(linkDual.status, 200);
    assert.equal(linkDual.data.kind, 'DiscordLinkAttestation');
    assert.equal(linkDual.data.payload.player, zkSessionRes.data.suiAddress);
    assert.equal(linkDual.data.payload.discordHandle, 'phase3_discord_user');
    assert.ok(discordPlayer.discordUserId);
    assert.equal(
      JSON.stringify(linkDual.data).includes(discordPlayer.discordUserId),
      false,
      'Raw discordUserId must never appear in on-chain DiscordLinkAttestation',
    );
    const expectedDiscordBcs = encodeDiscordAttestation({
      configId: verifierConfig.gameConfigId,
      player: linkDual.data.payload.player,
      discordIdHash: Buffer.from(hexToBytes(linkDual.data.payload.discordIdHashHex)),
      discordHandle: linkDual.data.payload.discordHandle,
      discordAvatarHash: linkDual.data.payload.discordAvatarHash,
      issuedAtMs: linkDual.data.payload.issuedAtMs,
    });
    assert.equal(
      verifyAttestationSignature(
        verifierConfig.verifierPublicKeyRaw,
        Buffer.from(hexToBytes(linkDual.data.signatureHex)),
        expectedDiscordBcs,
      ),
      true,
    );

    console.log('6. Checking live Sui Testnet read APIs (/api/sui/status, /api/sui/leaderboard, /api/sui/challenges)...');
    const statusRes = await apiJson<SuiNetworkStatus>(baseUrl, '/api/sui/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.network, 'testnet');
    assert.equal(
      statusRes.data.onChainVerifierPubkeyHex,
      EXPECTED_ONCHAIN_VERIFIER_PUBKEY,
    );
    assert.ok(statusRes.data.chainIdentifier);
    assert.ok(statusRes.data.epochId !== null);

    const lbAll = await apiJson<OnChainLeaderboardResponse>(
      baseUrl,
      '/api/sui/leaderboard?scope=all_time',
    );
    assert.equal(lbAll.status, 200);
    assert.equal(lbAll.data.scope, 'all_time');
    assert.ok(Array.isArray(lbAll.data.entries));

    const lbWeekly = await apiJson<OnChainLeaderboardResponse>(
      baseUrl,
      '/api/sui/leaderboard?scope=weekly',
    );
    assert.equal(lbWeekly.status, 200);
    assert.equal(lbWeekly.data.scope, 'weekly');

    const chList = await apiJson<{ challenges: OnChainChallengeDetail[] }>(
      baseUrl,
      '/api/sui/challenges',
    );
    assert.equal(chList.status, 200);
    assert.ok(Array.isArray(chList.data.challenges));

    console.log('6b. Testing Testnet Gas Sponsorship (allowlist validation, auth guards, wallet/Enoki mock routes)...');
    const mockSponsorKp = new Ed25519Keypair();
    const unconfiguredSponsor = getSponsorConfigStatus({
      sponsorPrivateKey: '',
      enokiApiKey: '',
    });
    assert.equal(unconfiguredSponsor.enabled, false);
    assert.equal(unconfiguredSponsor.mode, 'none');

    const walletSponsorCfg = getSponsorConfigStatus({
      sponsorPrivateKey: mockSponsorKp.getSecretKey(),
      enokiApiKey: '',
    });
    assert.equal(walletSponsorCfg.enabled, true);
    assert.equal(walletSponsorCfg.mode, 'wallet');
    assert.equal(
      walletSponsorCfg.sponsorAddress,
      mockSponsorKp.toSuiAddress().toLowerCase(),
    );

    const enokiPublicOnlyCfg = getSponsorConfigStatus({
      sponsorPrivateKey: '',
      enokiApiKey: 'enoki_public_test_placeholder',
      enokiPrivateKey: '',
    });
    assert.equal(enokiPublicOnlyCfg.enabled, false);
    assert.equal(enokiPublicOnlyCfg.mode, 'none');

    const enokiAccidentalPublicPrivateCfg = getSponsorConfigStatus({
      sponsorPrivateKey: '',
      enokiApiKey: 'enoki_public_test_placeholder',
      enokiPrivateKey: 'enoki_public_wrong_key',
    });
    assert.equal(enokiAccidentalPublicPrivateCfg.enabled, false);
    assert.equal(enokiAccidentalPublicPrivateCfg.mode, 'none');

    const enokiSponsorCfg = getSponsorConfigStatus({
      sponsorPrivateKey: '',
      enokiApiKey: 'enoki_public_test_placeholder',
      enokiPrivateKey: 'enoki_private_test_placeholder',
    });
    assert.equal(enokiSponsorCfg.enabled, true);
    assert.equal(enokiSponsorCfg.mode, 'enoki');

    const enokiLegacyPrivateCfg = getSponsorConfigStatus({
      sponsorPrivateKey: '',
      enokiApiKey: 'enoki_private_test_placeholder',
      enokiPrivateKey: '',
    });
    assert.equal(enokiLegacyPrivateCfg.enabled, true);
    assert.equal(enokiLegacyPrivateCfg.mode, 'enoki');

    const dummyClient = new SuiGrpcClient({
      network: 'testnet',
      baseUrl: SUI_TESTNET_GRPC_URL,
    });

    // Public-only Enoki key must fail honestly with SPONSOR_NOT_CONFIGURED instead of calling Enoki sponsor API
    const publicOnlySponsorSvc = createSponsorService(verifierConfig.packageId, {
      sponsorPrivateKey: '',
      enokiApiKey: 'enoki_public_test_placeholder',
      enokiPrivateKey: '',
    });
    const publicOnlyTx = buildCreateProfileTx({
      displayName: 'PublicOnly',
      avatarPreset: 'sui_droplet',
    });
    const publicOnlyKindBytes = toBase64(
      await publicOnlyTx.build({ client: dummyClient, onlyTransactionKind: true }),
    );
    await assert.rejects(
      () =>
        publicOnlySponsorSvc.sponsorTransaction({
          transactionKindBytes: publicOnlyKindBytes,
          senderAddress: zkSessionRes.data.suiAddress,
        }),
      (err: unknown) => err instanceof SponsorError && err.code === 'SPONSOR_NOT_CONFIGURED',
    );

    // Valid Quickfire MoveCall passes allowlist
    const allowedCreateTx = buildCreateProfileTx({
      displayName: 'SponsorPilot',
      avatarPreset: 'sui_droplet',
    });
    const allowedKindBytes = toBase64(
      await allowedCreateTx.build({ client: dummyClient, onlyTransactionKind: true }),
    );
    const validatedAllowed = validateQuickfireSponsoredTxKind(
      allowedKindBytes,
      verifierConfig.packageId,
    );
    assert.equal(validatedAllowed.moveTargets.length, 1);
    assert.ok(validatedAllowed.moveTargets[0].endsWith('::quickfire::create_profile'));

    // Disallowed TransferObjects / GasCoin usage must be rejected
    const abuseTransferTx = new Transaction();
    abuseTransferTx.transferObjects([abuseTransferTx.gas], zkSessionRes.data.suiAddress);
    const abuseTransferBytes = toBase64(
      await abuseTransferTx.build({ client: dummyClient, onlyTransactionKind: true }),
    );
    assert.throws(
      () => validateQuickfireSponsoredTxKind(abuseTransferBytes, verifierConfig.packageId),
      (err: unknown) => err instanceof SponsorError && err.code === 'DISALLOWED_TRANSACTION',
    );

    // Foreign Move package must be rejected
    const foreignMoveTx = new Transaction();
    foreignMoveTx.moveCall({
      target: '0x2::coin::zero',
      typeArguments: ['0x2::sui::SUI'],
    });
    const foreignMoveBytes = toBase64(
      await foreignMoveTx.build({ client: dummyClient, onlyTransactionKind: true }),
    );
    assert.throws(
      () => validateQuickfireSponsoredTxKind(foreignMoveBytes, verifierConfig.packageId),
      (err: unknown) => err instanceof SponsorError && err.code === 'DISALLOWED_TRANSACTION',
    );

    // Unknown function on Quickfire package must be rejected
    const unknownFnTx = new Transaction();
    unknownFnTx.moveCall({
      target: `${verifierConfig.packageId}::quickfire::nonexistent_admin_fn`,
      arguments: [],
    });
    const unknownFnBytes = toBase64(
      await unknownFnTx.build({ client: dummyClient, onlyTransactionKind: true }),
    );
    assert.throws(
      () => validateQuickfireSponsoredTxKind(unknownFnBytes, verifierConfig.packageId),
      (err: unknown) => err instanceof SponsorError && err.code === 'DISALLOWED_TRANSACTION',
    );

    // Direct GasCoin argument in MoveCall must be rejected
    const gasArgTx = new Transaction();
    gasArgTx.moveCall({
      target: `${verifierConfig.packageId}::quickfire::create_profile`,
      arguments: [gasArgTx.gas],
    });
    const gasArgBytes = toBase64(
      await gasArgTx.build({ client: dummyClient, onlyTransactionKind: true }),
    );
    assert.throws(
      () => validateQuickfireSponsoredTxKind(gasArgBytes, verifierConfig.packageId),
      (err: unknown) => err instanceof SponsorError && err.code === 'DISALLOWED_TRANSACTION',
    );

    // Exercise Express sponsor routes with mock sponsor service
    let capturedSponsorSender = '';
    const sponsorApp = await createApp({
      enableVite: false,
      zkLoginOptions: {
        verifyIdToken: async (tok, expectedClientId) => {
          const stored = claimsStore.get(tok);
          if (!stored || stored.aud !== expectedClientId) {
            throw new Error('Mock Google ID token rejected.');
          }
          return stored;
        },
      },
      suiOptions: {
        verifierConfig,
        sponsorOptions: {
          sponsorPrivateKey: mockSponsorKp.getSecretKey(),
          createSponsoredTx: async ({ senderAddress }) => {
            capturedSponsorSender = senderAddress;
            return {
              mode: 'enoki',
              bytes: toBase64(new Uint8Array([1, 2, 3, 4])),
              digest: 'MockSponsoredDigest11111111111111111111111',
              sponsorSignature: null,
              sponsorAddress: null,
            };
          },
          executeEnokiSponsoredTx: async ({ digest }) => ({
            digest,
          }),
        },
      },
    });
    const sponsorServer = await new Promise<ReturnType<typeof sponsorApp.listen>>(
      (resolve) => {
        const s = sponsorApp.listen(0, '127.0.0.1', () => resolve(s));
      },
    );
    const sponsorBaseUrl = `http://127.0.0.1:${(sponsorServer.address() as AddressInfo).port}`;

    try {
      const zkStatusSponsorRes = await apiJson<{
        gasSponsorship?: { enabled: boolean; mode: string; sponsorAddress: string | null };
      }>(sponsorBaseUrl, '/api/zklogin/status');
      assert.equal(zkStatusSponsorRes.status, 200);
      assert.equal(zkStatusSponsorRes.data.gasSponsorship?.enabled, true);
      assert.equal(zkStatusSponsorRes.data.gasSponsorship?.mode, 'wallet');
      assert.equal(
        zkStatusSponsorRes.data.gasSponsorship?.sponsorAddress,
        mockSponsorKp.toSuiAddress().toLowerCase(),
      );

      const suiStatusSponsorRes = await apiJson<SuiNetworkStatus>(
        sponsorBaseUrl,
        '/api/sui/status',
      );
      assert.equal(suiStatusSponsorRes.status, 200);
      assert.equal(suiStatusSponsorRes.data.gasSponsorship?.enabled, true);

      // Unauthenticated request must fail 401
      const unauthSponsor = await apiJson<{ error: string }>(
        sponsorBaseUrl,
        '/api/sui/sponsor',
        {
          method: 'POST',
          body: { transactionKindBytes: allowedKindBytes },
        },
      );
      assert.equal(unauthSponsor.status, 401);
      assert.equal(unauthSponsor.data.error, 'ZKLOGIN_REQUIRED');

      const unauthSponsorExec = await apiJson<{ error: string }>(
        sponsorBaseUrl,
        '/api/sui/sponsor/execute',
        {
          method: 'POST',
          body: { digest: 'MockDigest', signature: 'MockSig' },
        },
      );
      assert.equal(unauthSponsorExec.status, 401);
      assert.equal(unauthSponsorExec.data.error, 'ZKLOGIN_REQUIRED');

      // Disallowed tx via HTTP endpoint must fail 403
      const disallowedHttp = await apiJson<{ error: string }>(
        sponsorBaseUrl,
        '/api/sui/sponsor',
        {
          method: 'POST',
          zkToken,
          body: { transactionKindBytes: foreignMoveBytes },
        },
      );
      assert.equal(disallowedHttp.status, 403);
      assert.equal(disallowedHttp.data.error, 'DISALLOWED_TRANSACTION');

      // Allowed tx via HTTP endpoint returns sponsored payload
      const allowedHttp = await apiJson<{
        mode: string;
        bytes: string;
        digest: string | null;
      }>(sponsorBaseUrl, '/api/sui/sponsor', {
        method: 'POST',
        zkToken,
        body: { transactionKindBytes: allowedKindBytes },
      });
      assert.equal(allowedHttp.status, 200);
      assert.equal(capturedSponsorSender, zkSessionRes.data.suiAddress);
      assert.equal(allowedHttp.data.mode, 'enoki');
      assert.equal(
        allowedHttp.data.digest,
        'MockSponsoredDigest11111111111111111111111',
      );

      // Execute sponsored endpoint returns digest
      const execHttp = await apiJson<{ digest: string }>(
        sponsorBaseUrl,
        '/api/sui/sponsor/execute',
        {
          method: 'POST',
          zkToken,
          body: {
            digest: 'MockSponsoredDigest11111111111111111111111',
            signature: 'mockUserSignatureBase64',
          },
        },
      );
      assert.equal(execHttp.status, 200);
      assert.equal(
        execHttp.data.digest,
        'MockSponsoredDigest11111111111111111111111',
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        sponsorServer.close((err) => (err ? reject(err) : resolve())),
      );
    }

    async function simulateTx(
      client: SuiGrpcClient,
      sender: string,
      tx: Transaction,
    ): Promise<{
      success: boolean;
      error: string | null;
      computationCost: string;
      storageCost: string;
      storageRebate: string;
      netGasMist: bigint;
      eventTypes: string[];
    }> {
      tx.setSender(sender);
      const res = await client.simulateTransaction({
        transaction: tx,
        checksEnabled: false,
        include: { effects: true, events: true },
      });
      const txObj =
        res.$kind === 'Transaction' ? res.Transaction : res.FailedTransaction;
      const gas = txObj.effects?.gasUsed;
      const comp = BigInt(gas?.computationCost ?? '0');
      const stor = BigInt(gas?.storageCost ?? '0');
      const rebate = BigInt(gas?.storageRebate ?? '0');
      return {
        success: res.$kind === 'Transaction' && Boolean(txObj.effects?.status?.success),
        error: txObj.effects?.status?.error?.message ?? null,
        computationCost: comp.toString(),
        storageCost: stor.toString(),
        storageRebate: rebate.toString(),
        netGasMist: comp + stor - rebate,
        eventTypes: (txObj.events ?? []).map((e) => e.eventType),
      };
    }

    // Part B1: Live Sui Testnet Move VM Simulation Verification (runs when VERIFIER_ED25519_PRIVATE_KEY matches on-chain GameConfig)
    if (statusRes.data.verifierKeyMatchesOnChain) {
      console.log('7. [LIVE TESTNET VM SIM] Verifying Phase 3 Verifier attestations & PTBs against live Sui Testnet fullnode...');
      const grpc = new SuiGrpcClient({
        network: 'testnet',
        baseUrl: SUI_TESTNET_GRPC_URL,
      });

      const freshSimAddr = new Ed25519Keypair().toSuiAddress().toLowerCase();
      const simCreateProfile = await simulateTx(
        grpc,
        freshSimAddr,
        buildCreateProfileTx({
          displayName: 'SimProfileP3',
          avatarPreset: 'sui_droplet',
        }),
      );
      assert.equal(
        simCreateProfile.success,
        true,
        `create_profile simulation failed: ${simCreateProfile.error}`,
      );
      assert.ok(
        simCreateProfile.eventTypes.some((t) =>
          t.endsWith('::quickfire::PlayerProfileCreatedEvent'),
        ),
      );
      console.log(
        `   [VM SIM] create_profile OK (comp=${simCreateProfile.computationCost}, netGas=${simCreateProfile.netGasMist} MIST)`,
      );

      if (lbAll.data.entries.length > 0) {
        const livePlayerAddr = lbAll.data.entries[0].player;
        const liveProfRes = await apiJson<{
          exists: boolean;
          profile: OnChainPlayerProfile | null;
        }>(baseUrl, `/api/sui/profile/${livePlayerAddr}`);
        assert.equal(liveProfRes.status, 200);
        assert.equal(liveProfRes.data.exists, true);
        const liveProfile = liveProfRes.data.profile!;

        const liveSessionToken = issueZkLoginSessionToken({
          suiAddress: livePlayerAddr,
          subHash: 'sim-live-profile',
          maxEpoch: 999999,
        }).token;

        const simSoloIssue = await apiJson<IssuedVerifierRound>(
          baseUrl,
          '/api/verifier/v1/rounds/issue',
          {
            method: 'POST',
            zkToken: liveSessionToken,
            body: { mode: 'solo_ranked', seenIds: [] },
          },
        );
        assert.equal(simSoloIssue.status, 201);

        const simSoloVerify = await apiJson<VerifierRoundVerifyResponse>(
          baseUrl,
          '/api/verifier/v1/rounds/verify',
          {
            method: 'POST',
            zkToken: liveSessionToken,
            body: {
              roundToken: simSoloIssue.data.roundToken,
              answers: buildAnswersFromBank(simSoloIssue.data.questions, 'perfect'),
            },
          },
        );
        assert.equal(simSoloVerify.status, 200);
        const validRoundAtt = simSoloVerify.data.attestation as RoundAttestationPayload;

        const simSubmitRound = await simulateTx(
          grpc,
          livePlayerAddr,
          buildSubmitVerifiedRoundTx({
            profileId: liveProfile.profileId,
            attestation: validRoundAtt,
          }),
        );
        assert.equal(
          simSubmitRound.success,
          true,
          `submit_verified_round simulation failed: ${simSubmitRound.error}`,
        );
        assert.ok(
          simSubmitRound.eventTypes.some((t) =>
            t.endsWith('::quickfire::RoundCompletedEvent'),
          ),
        );
        console.log(
          `   [VM SIM] submit_verified_round OK (comp=${simSubmitRound.computationCost}, netGas=${simSubmitRound.netGasMist} MIST)`,
        );

        // Tampered score with unchanged signature MUST abort on Sui Testnet Move VM!
        const tamperedRoundAtt: RoundAttestationPayload = {
          ...validRoundAtt,
          payload: {
            ...validRoundAtt.payload,
            score: 100,
          },
        };
        const simTamperedRound = await simulateTx(
          grpc,
          livePlayerAddr,
          buildSubmitVerifiedRoundTx({
            profileId: liveProfile.profileId,
            attestation: tamperedRoundAtt,
          }),
        );
        assert.equal(
          simTamperedRound.success,
          false,
          'Tampered score must fail Move on-chain Ed25519 signature verification',
        );
        console.log('   [VM SIM] Tampered RoundAttestation rejected on-chain as expected.');

        // Simulate DiscordLinkAttestation if profile does not already have Discord linked
        if (!liveProfile.discordHandle) {
          const simDiscordAtt = await apiJson<DiscordLinkAttestationPayload>(
            baseUrl,
            '/api/sui/discord-link/attest',
            {
              method: 'POST',
              discordToken: discordSession.token,
              zkToken: liveSessionToken,
              body: {},
            },
          );
          assert.equal(simDiscordAtt.status, 200);
          const { buildLinkDiscordTx } = await import('../src/sui/transactions.ts');
          const simLinkTx = await simulateTx(
            grpc,
            livePlayerAddr,
            buildLinkDiscordTx({
              profileId: liveProfile.profileId,
              attestation: simDiscordAtt.data,
            }),
          );
          assert.equal(
            simLinkTx.success,
            true,
            `link_discord simulation failed: ${simLinkTx.error}`,
          );
          console.log(
            `   [VM SIM] link_discord OK (comp=${simLinkTx.computationCost}, netGas=${simLinkTx.netGasMist} MIST)`,
          );
        }

        // Simulate create_challenge against live PlayerProfile
        const prepSim = await apiJson<{ questionIds: string[]; bankVersion: string }>(
          baseUrl,
          '/api/sui/challenges/prepare',
          { method: 'POST', zkToken: liveSessionToken, body: {} },
        );
        assert.equal(prepSim.status, 200);
        const simCreateChallenge = await simulateTx(
          grpc,
          livePlayerAddr,
          buildCreateChallengeTx({
            creatorProfileId: liveProfile.profileId,
            questionIds: prepSim.data.questionIds,
            bankVersion: prepSim.data.bankVersion,
            targetOpponent: null,
          }),
        );
        assert.equal(
          simCreateChallenge.success,
          true,
          `create_challenge simulation failed: ${simCreateChallenge.error}`,
        );
        assert.ok(
          simCreateChallenge.eventTypes.some((t) =>
            t.endsWith('::challenge::ChallengeCreatedEvent'),
          ),
        );
        console.log(
          `   [VM SIM] create_challenge OK (comp=${simCreateChallenge.computationCost}, netGas=${simCreateChallenge.netGasMist} MIST)`,
        );
      }
    } else {
      console.log('7. Skipping live Testnet Move VM simulation (VERIFIER_ED25519_PRIVATE_KEY does not match on-chain GameConfig).');
    }

    // Part B2: Live Sui Testnet Write E2E (runs only when RUN_LIVE_TESTNET_E2E=1 and matching verifier private key is provided via env)
    if (process.env.RUN_LIVE_TESTNET_E2E === '1') {
      assert.equal(
        statusRes.data.verifierKeyMatchesOnChain,
        true,
        'RUN_LIVE_TESTNET_E2E=1 requires VERIFIER_ED25519_PRIVATE_KEY matching on-chain GameConfig.verifier_pubkey',
      );

      console.log('7. [LIVE TESTNET E2E] Funding two fresh ephemeral wallets via Sui Testnet Faucet...');
      const grpc = new SuiGrpcClient({
        network: 'testnet',
        baseUrl: SUI_TESTNET_GRPC_URL,
      });
      const playerA = new Ed25519Keypair();
      const playerB = new Ed25519Keypair();
      const addrA = playerA.toSuiAddress().toLowerCase();
      const addrB = playerB.toSuiAddress().toLowerCase();

      const fundedA = await fundTestnetWallet(grpc, addrA);
      const fundedB = await fundTestnetWallet(grpc, addrB);
      if (!fundedA || !fundedB) {
        throw new Error('Testnet faucet rate-limited before funding test wallets.');
      }

      const tokenA = issueZkLoginSessionToken({
        suiAddress: addrA,
        subHash: 'live-e2e-a',
        maxEpoch: 999999,
      }).token;
      const tokenB = issueZkLoginSessionToken({
        suiAddress: addrB,
        subHash: 'live-e2e-b',
        maxEpoch: 999999,
      }).token;

      console.log('8. [LIVE TESTNET E2E] Creating PlayerProfile A & B on-chain...');
      const suffix = crypto.randomBytes(2).toString('hex');
      const createATx = await execTx(
        grpc,
        playerA,
        buildCreateProfileTx({
          displayName: `Phase3A_${suffix}`,
          avatarPreset: 'sui_droplet',
        }),
      );
      const createBTx = await execTx(
        grpc,
        playerB,
        buildCreateProfileTx({
          displayName: `Phase3B_${suffix}`,
          avatarPreset: 'move_spark',
        }),
      );
      console.log(`   Profile A TX: ${createATx.digest} (net gas ${createATx.netGasMist} MIST)`);
      console.log(`   Profile B TX: ${createBTx.digest} (net gas ${createBTx.netGasMist} MIST)`);

      const profA = await pollUntil(async () => {
        const r = await apiJson<{ exists: boolean; profile: OnChainPlayerProfile | null }>(
          baseUrl,
          `/api/sui/profile/${addrA}`,
        );
        return r.status === 200 && r.data.exists ? r.data.profile : null;
      });
      const profB = await pollUntil(async () => {
        const r = await apiJson<{ exists: boolean; profile: OnChainPlayerProfile | null }>(
          baseUrl,
          `/api/sui/profile/${addrB}`,
        );
        return r.status === 200 && r.data.exists ? r.data.profile : null;
      });

      console.log('9. [LIVE TESTNET E2E] Issuing solo_ranked round, submitting RoundAttestation on-chain, & testing replay abort...');
      const soloIssue = await apiJson<IssuedVerifierRound>(
        baseUrl,
        '/api/verifier/v1/rounds/issue',
        {
          method: 'POST',
          zkToken: tokenA,
          body: { mode: 'solo_ranked', seenIds: [] },
        },
      );
      assert.equal(soloIssue.status, 201);

      const soloVerify = await apiJson<VerifierRoundVerifyResponse>(
        baseUrl,
        '/api/verifier/v1/rounds/verify',
        {
          method: 'POST',
          zkToken: tokenA,
          body: {
            roundToken: soloIssue.data.roundToken,
            answers: buildAnswersFromBank(soloIssue.data.questions, 'perfect'),
          },
        },
      );
      assert.equal(soloVerify.status, 200);
      const soloAtt = soloVerify.data.attestation as RoundAttestationPayload;

      const submitSoloTx = await execTx(
        grpc,
        playerA,
        buildSubmitVerifiedRoundTx({
          profileId: profA.profileId,
          attestation: soloAtt,
        }),
      );
      console.log(`   submit_verified_round TX: ${submitSoloTx.digest} (net gas ${submitSoloTx.netGasMist} MIST)`);

      // Replay the exact same RoundAttestation on-chain -> MUST abort!
      let replayAborted = false;
      try {
        await execTx(
          grpc,
          playerA,
          buildSubmitVerifiedRoundTx({
            profileId: profA.profileId,
            attestation: soloAtt,
          }),
        );
      } catch {
        replayAborted = true;
      }
      assert.equal(replayAborted, true, 'Duplicate RoundAttestation submission must abort on-chain');

      const updatedProfA = await pollUntil(async () => {
        const r = await apiJson<{ exists: boolean; profile: OnChainPlayerProfile | null }>(
          baseUrl,
          `/api/sui/profile/${addrA}`,
        );
        return r.data.profile && r.data.profile.gamesPlayed >= 1 ? r.data.profile : null;
      });
      assert.equal(updatedProfA.totalPoints, 1000);

      console.log('10. [LIVE TESTNET E2E] Full 1v1 challenge lifecycle (create -> accept -> dual Verifier scores -> settle -> badge)...');
      const prepRes = await apiJson<{ questionIds: string[]; bankVersion: string }>(
        baseUrl,
        '/api/sui/challenges/prepare',
        { method: 'POST', zkToken: tokenA, body: {} },
      );
      assert.equal(prepRes.status, 200);
      assert.equal(prepRes.data.questionIds.length, 10);

      const createChallengeTx = await execTx(
        grpc,
        playerA,
        buildCreateChallengeTx({
          creatorProfileId: profA.profileId,
          questionIds: prepRes.data.questionIds,
          bankVersion: prepRes.data.bankVersion,
          targetOpponent: addrB,
        }),
      );
      const createdChallengeObj = createChallengeTx.createdObjectIdsByType.find((o) =>
        o.objectType?.endsWith('::challenge::Challenge'),
      );
      assert.ok(createdChallengeObj, 'Challenge shared object ID must be created');
      const challengeId = createdChallengeObj.objectId;
      console.log(`   create_challenge TX: ${createChallengeTx.digest} (challenge=${challengeId}, net gas ${createChallengeTx.netGasMist} MIST)`);

      await pollUntil(async () => {
        const r = await apiJson<{ challenge: OnChainChallengeDetail }>(
          baseUrl,
          `/api/sui/challenges/${challengeId}`,
          { zkToken: tokenB },
        );
        return r.status === 200 && r.data.challenge.canAccept ? r.data.challenge : null;
      });

      const acceptChallengeTx = await execTx(
        grpc,
        playerB,
        buildAcceptChallengeTx({
          challengeId,
          opponentProfileId: profB.profileId,
        }),
      );
      console.log(`   accept_challenge TX: ${acceptChallengeTx.digest} (net gas ${acceptChallengeTx.netGasMist} MIST)`);

      await pollUntil(async () => {
        const r = await apiJson<{ challenge: OnChainChallengeDetail }>(
          baseUrl,
          `/api/sui/challenges/${challengeId}`,
          { zkToken: tokenB },
        );
        return r.status === 200 && r.data.challenge.status === 'accepted'
          ? r.data.challenge
          : null;
      });

      // Player A plays challenge round (perfect 1000)
      const chIssueA = await apiJson<IssuedVerifierRound>(
        baseUrl,
        '/api/verifier/v1/rounds/issue',
        { method: 'POST', zkToken: tokenA, body: { mode: 'challenge', challengeId } },
      );
      assert.equal(chIssueA.status, 201);
      const chVerifyA = await apiJson<VerifierRoundVerifyResponse>(
        baseUrl,
        '/api/verifier/v1/rounds/verify',
        {
          method: 'POST',
          zkToken: tokenA,
          body: {
            roundToken: chIssueA.data.roundToken,
            challengeId,
            answers: buildAnswersFromBank(chIssueA.data.questions, 'perfect'),
          },
        },
      );
      assert.equal(chVerifyA.status, 200);
      const chAttA = chVerifyA.data.attestation as ChallengeScoreAttestationPayload;

      // Player B plays challenge round (700)
      const chIssueB = await apiJson<IssuedVerifierRound>(
        baseUrl,
        '/api/verifier/v1/rounds/issue',
        { method: 'POST', zkToken: tokenB, body: { mode: 'challenge', challengeId } },
      );
      assert.equal(chIssueB.status, 201);
      const chVerifyB = await apiJson<VerifierRoundVerifyResponse>(
        baseUrl,
        '/api/verifier/v1/rounds/verify',
        {
          method: 'POST',
          zkToken: tokenB,
          body: {
            roundToken: chIssueB.data.roundToken,
            challengeId,
            answers: buildAnswersFromBank(chIssueB.data.questions, 'mixed_with_timeout'),
          },
        },
      );
      assert.equal(chVerifyB.status, 200);
      const chAttB = chVerifyB.data.attestation as ChallengeScoreAttestationPayload;

      const submitChATx = await execTx(
        grpc,
        playerA,
        buildSubmitChallengeScoreTx({
          challengeId,
          profileId: profA.profileId,
          attestation: chAttA,
        }),
      );
      const submitChBTx = await execTx(
        grpc,
        playerB,
        buildSubmitChallengeScoreTx({
          challengeId,
          profileId: profB.profileId,
          attestation: chAttB,
        }),
      );
      console.log(`   submit_challenge_score A TX: ${submitChATx.digest} (net gas ${submitChATx.netGasMist} MIST)`);
      console.log(`   submit_challenge_score B TX: ${submitChBTx.digest} (net gas ${submitChBTx.netGasMist} MIST)`);

      const settledChallenge = await pollUntil(async () => {
        const r = await apiJson<{ challenge: OnChainChallengeDetail }>(
          baseUrl,
          `/api/sui/challenges/${challengeId}`,
          { zkToken: tokenA },
        );
        return r.status === 200 && r.data.challenge.status === 'completed'
          ? r.data.challenge
          : null;
      });
      assert.equal(settledChallenge.winner, 'creator');
      assert.equal(settledChallenge.canClaimWinBadge, true);

      const badgeTx = await execTx(
        grpc,
        playerA,
        buildClaimChallengeWinBadgeTx({
          challengeId,
          profileId: profA.profileId,
        }),
      );
      console.log(`   claim_challenge_win_badge TX: ${badgeTx.digest} (net gas ${badgeTx.netGasMist} MIST)`);
    } else {
      console.log('7. Skipping live Testnet write E2E (set RUN_LIVE_TESTNET_E2E=1 and matching VERIFIER_ED25519_PRIVATE_KEY to run).');
    }

    console.log('ALL PHASE 3 INTEGRATION CHECKS PASSED.');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    resetDbForTests();
    fs.rmSync(tempDir, { recursive: true, force: true });

    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

main().catch((err) => {
  console.error('Phase 3 integration test failed:', err);
  process.exit(1);
});
