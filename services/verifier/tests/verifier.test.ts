import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  DEFAULT_TESTNET_SPONSOR_POLICY_CONFIG,
  evaluateSponsorPolicy,
} from '../../sponsor/src/policy.ts';
import { createSponsorDryRunApp } from '../../sponsor/src/app.ts';
import { createVerifierApp, deriveChallengeRoundId } from '../src/app.ts';
import {
  computeQuestionIdsDigest,
  encodeChallengeAttestation,
  encodeRoundAttestation,
  sha256,
  signAttestationBytes,
  verifyAttestationSignature,
} from '../src/bcsAttestation.ts';
import { loadVerifierConfig, normalizeSuiAddress } from '../src/config.ts';
import { gradeAndAttestRound } from '../src/grading.ts';
import {
  VERIFIER_BANK_VERSION,
  getPrivateQuestionById,
  getPublicQuestionCatalog,
} from '../src/questionBank.ts';
import { createRoundToken } from '../src/roundToken.ts';

const PLAYER_1 = '0x000000000000000000000000000000000000000000000000000000000000b0b1';
const PLAYER_2 = '0x000000000000000000000000000000000000000000000000000000000000ca72';
const CHALLENGE_ID = '0x1611edd9a9d42dbcd9ae773ffa22be0f6017b00590959dd5c767e4efcd34cd0b';

function makeTestConfig(overrides: Record<string, string> = {}) {
  const seedHex = sha256(Buffer.from('unit-test-verifier-key-v1', 'utf8')).toString('hex');
  return loadVerifierConfig({
    SUI_NETWORK: 'testnet',
    VERIFIER_ED25519_PRIVATE_KEY: seedHex,
    ROUND_TOKEN_HMAC_SECRET: 'unit-test-round-token-hmac-secret-at-least-32-chars',
    ROUND_TOKEN_TTL_MS: '180000',
    ...overrides,
  });
}

async function withServer(
  app: ReturnType<typeof createVerifierApp> | ReturnType<typeof createSponsorDryRunApp>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

function decodeTokenPayload(token: string): Record<string, unknown> {
  const parts = token.split('.');
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

function buildPerfectAnswersFromServerBank(
  issuedQuestions: { id: string; options: { label: 'A' | 'B' | 'C'; text: string }[] }[],
  elapsedMs = 1200,
) {
  return issuedQuestions.map((pq) => {
    const q = getPrivateQuestionById(pq.id)!;
    const correctText = q.options[q.correctIndex];
    const matching = pq.options.find((o) => o.text === correctText)!;
    return {
      questionId: pq.id,
      selectedLabel: matching.label,
      elapsedMs,
    };
  });
}

function buildAllWrongAnswersFromServerBank(
  issuedQuestions: { id: string; options: { label: 'A' | 'B' | 'C'; text: string }[] }[],
) {
  return issuedQuestions.map((pq) => {
    const q = getPrivateQuestionById(pq.id)!;
    const correctText = q.options[q.correctIndex];
    const wrong = pq.options.find((o) => o.text !== correctText)!;
    return {
      questionId: pq.id,
      selectedLabel: wrong.label,
      elapsedMs: 1500,
    };
  });
}

test('1. Public question catalog preserves all 340 questions and strips private answer data', () => {
  const activeOnly = getPublicQuestionCatalog();
  const all = getPublicQuestionCatalog({ includeRetired: true });
  assert.equal(activeOnly.length, 300);
  assert.equal(all.length, 340);

  const serialized = JSON.stringify(all);
  assert.equal(serialized.includes('correctIndex'), false);
  assert.equal(serialized.includes('explanation'), false);
  assert.equal(serialized.includes('sourceUrl'), false);
  assert.equal(serialized.includes('verifiedDate'), false);
});

test('2. Phase A exact BCS byte & Ed25519 signature compatibility', () => {
  // Exact constants from move/sui_quickfire/tests/quickfire_tests.move
  const phaseASeed = sha256(Buffer.from('sui-quickfire-test-verifier-seed-v1', 'utf8')).toString('hex');
  const cfg = loadVerifierConfig({
    VERIFIER_ED25519_PRIVATE_KEY: phaseASeed,
    ROUND_TOKEN_HMAC_SECRET: 'separate-hmac-secret-for-phase-a-compat-test-32bytes',
    SUI_GAME_CONFIG_ID: '0xa4137e2ed945e7f4e8c307001c32e97472fb3eebb8f7b4ab7534b447d22da89b',
  });
  assert.equal(
    cfg.verifierPublicKeyHex,
    '0x18f4593b308481b256ceeec70a736420d01d8af23726c5e2694e1e553c6c7e5a',
  );

  const roundMsg = encodeRoundAttestation({
    configId: cfg.gameConfigId,
    roundIdBytes: Buffer.from('round_p1_0001', 'utf8'),
    player: '0xB0B1',
    score: 900,
    correctCount: 9,
    accuracyPct: 90,
    totalTimeMs: 21500,
    bankVersionBytes: Buffer.from('v1', 'utf8'),
    answersDigest: Buffer.from(
      '187777c1a6c09d4e2da02f9d10b63ff8f87d91dfd7a831d4d69c228a920f8ed2',
      'hex',
    ),
    issuedAtMs: 1_796_428_800_000,
  });
  const roundSig = signAttestationBytes(cfg.verifierPrivateKey, roundMsg);
  assert.equal(
    roundSig.toString('hex'),
    '74631f650ac4c22b5c6971dfdf0d1a479a278d331c24f5b09092c3d3454372618a90d3138ba68413af999167263bcf576c2e61516a96551963b970c6f7e33505',
  );

  const qids = ['q01', 'q02', 'q03', 'q04', 'q05', 'q06', 'q07', 'q08', 'q09', 'q10'];
  const qDigest = computeQuestionIdsDigest(qids);
  assert.equal(
    qDigest.toString('hex'),
    '3a9288409743ebddcb61259269348bb28be1375daa84ea3c4ec462d72a9852c7',
  );

  const chlMsg = encodeChallengeAttestation({
    configId: cfg.gameConfigId,
    challengeId: CHALLENGE_ID,
    roundIdBytes: Buffer.from('chl_round_p1', 'utf8'),
    player: '0xB0B1',
    questionIdsDigest: qDigest,
    score: 900,
    correctCount: 9,
    accuracyPct: 90,
    totalTimeMs: 20000,
    answersDigest: Buffer.from(
      'e9012f76d2977873fd18ffec02968807515e61de0e73db80e63a250581a99645',
      'hex',
    ),
    issuedAtMs: 1_796_428_800_000,
  });
  const chlSig = signAttestationBytes(cfg.verifierPrivateKey, chlMsg);
  assert.equal(
    chlSig.toString('hex'),
    'e5101714444bc7d829494784db73a3c4a6c2ad8a1baf4d245489cb32b96ade1237418d47a8d8a28eb60b7dfc5e1753af898a64d607befe2ee92eb9f95df9aa0a',
  );
});

test('3. Token HMAC secret must be distinct from Ed25519 attestation key', () => {
  const shared = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  assert.throws(
    () =>
      loadVerifierConfig({
        VERIFIER_ED25519_PRIVATE_KEY: shared,
        ROUND_TOKEN_HMAC_SECRET: shared,
      }),
    /distinct/,
  );
});

test('4. Valid solo_practice & solo_ranked issuance, grading (perfect, mixed, zero, timeout), and key non-exposure', async () => {
  const config = makeTestConfig();
  const app = createVerifierApp({ config, disableRateLimits: true });

  await withServer(app, async (baseUrl) => {
    // Health & Public questions never expose secrets or answers
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert.equal(healthText.includes('private'), false);
    assert.equal(healthText.includes('Secret'), false);

    const pubRes = await fetch(`${baseUrl}/v1/questions/public`);
    assert.equal(pubRes.status, 200);
    const pubText = await pubRes.text();
    assert.equal(pubText.includes('correctIndex'), false);
    assert.equal(pubText.includes('explanation'), false);

    // Issue guest solo_practice round (no playerAddress required)
    const guestIssue = await fetch(`${baseUrl}/v1/rounds/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'solo_practice' }),
    });
    assert.equal(guestIssue.status, 201);
    const guestBody = (await guestIssue.json()) as any;
    const guestIssueRaw = JSON.stringify(guestBody);
    assert.equal(guestIssueRaw.includes('correctIndex'), false);
    assert.equal(guestIssueRaw.includes('originalIndex'), false);
    assert.equal(guestIssueRaw.includes('explanation'), false);
    const decodedGuestToken = decodeTokenPayload(guestBody.roundToken);
    assert.equal(JSON.stringify(decodedGuestToken).includes('correctIndex'), false);

    // Mixed answers: 6 correct, 2 incorrect, 2 timeout (1 null + 1 > 5000ms) -> 600 pts
    const perfectGuest = buildPerfectAnswersFromServerBank(guestBody.questions, 1100);
    const wrongGuest = buildAllWrongAnswersFromServerBank(guestBody.questions);
    const mixedAnswers = perfectGuest.map((ans, idx) => {
      if (idx === 0 || idx === 1) return wrongGuest[idx];
      if (idx === 2) return { questionId: ans.questionId, selectedLabel: null, elapsedMs: 5000 };
      if (idx === 3) return { questionId: ans.questionId, selectedLabel: ans.selectedLabel, elapsedMs: 5001 };
      return ans;
    });

    const guestVerify = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roundToken: guestBody.roundToken, answers: mixedAnswers }),
    });
    assert.equal(guestVerify.status, 200);
    const guestVerified = (await guestVerify.json()) as any;
    assert.equal(guestVerified.result.score, 600);
    assert.equal(guestVerified.result.correctCount, 6);
    assert.equal(guestVerified.result.incorrectCount, 2);
    assert.equal(guestVerified.result.unansweredCount, 2);
    assert.equal(guestVerified.attestation, null);

    // Repeated submission with same token rejected
    const replayRes = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roundToken: guestBody.roundToken, answers: mixedAnswers }),
    });
    assert.equal(replayRes.status, 409);

    // Perfect score (1000) in solo_ranked produces valid Phase A RoundAttestation
    const rankedIssue = await fetch(`${baseUrl}/v1/rounds/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'solo_ranked', playerAddress: PLAYER_1 }),
    });
    assert.equal(rankedIssue.status, 201);
    const rankedBody = (await rankedIssue.json()) as any;
    const perfectAnswers = buildPerfectAnswersFromServerBank(rankedBody.questions, 950);

    const rankedVerify = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundToken: rankedBody.roundToken,
        playerAddress: PLAYER_1,
        answers: perfectAnswers,
      }),
    });
    assert.equal(rankedVerify.status, 200);
    const rankedVerified = (await rankedVerify.json()) as any;
    assert.equal(rankedVerified.result.score, 1000);
    assert.equal(rankedVerified.result.performance.label, 'Sui Master');
    assert.equal(rankedVerified.attestation.kind, 'RoundAttestation');

    // Verify Ed25519 signature over canonical BCS bytes
    const bcsBuf = Buffer.from(rankedVerified.attestation.bcsHex.slice(2), 'hex');
    const sigBuf = Buffer.from(rankedVerified.attestation.signatureHex.slice(2), 'hex');
    assert.equal(verifyAttestationSignature(config.verifierPublicKeyRaw, sigBuf, bcsBuf), true);

    // Tampering a single byte in BCS payload invalidates Ed25519 signature
    const tamperedBcs = Buffer.from(bcsBuf);
    tamperedBcs[tamperedBcs.length - 1] ^= 0xff;
    assert.equal(verifyAttestationSignature(config.verifierPublicKeyRaw, sigBuf, tamperedBcs), false);

    // Zero score (0/10)
    const zeroIssue = await fetch(`${baseUrl}/v1/rounds/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'solo_ranked', playerAddress: PLAYER_1 }),
    });
    const zeroBody = (await zeroIssue.json()) as any;
    const wrongAnswers = buildAllWrongAnswersFromServerBank(zeroBody.questions);
    const zeroVerify = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundToken: zeroBody.roundToken,
        playerAddress: PLAYER_1,
        answers: wrongAnswers,
      }),
    });
    assert.equal(zeroVerify.status, 200);
    const zeroVerified = (await zeroVerify.json()) as any;
    assert.equal(zeroVerified.result.score, 0);
    assert.equal(zeroVerified.result.correctCount, 0);
    assert.equal(zeroVerified.result.performance.label, 'Sui Beginner');
  });
});

test('5. Security rejections: invalid questions, formats, client scores, expired/tampered tokens, player/challenge mismatch, bank mismatch', async () => {
  const config = makeTestConfig();
  const app = createVerifierApp({ config, disableRateLimits: true });

  await withServer(app, async (baseUrl) => {
    const issueRes = await fetch(`${baseUrl}/v1/rounds/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'solo_ranked', playerAddress: PLAYER_1 }),
    });
    const issued = (await issueRes.json()) as any;
    const validAnswers = buildPerfectAnswersFromServerBank(issued.questions);

    // Client-supplied score rejected
    const smuggledScore = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundToken: issued.roundToken,
        playerAddress: PLAYER_1,
        score: 1000,
        answers: validAnswers,
      }),
    });
    assert.equal(smuggledScore.status, 400);

    // Invalid question ID in answers
    const badQid = validAnswers.map((a, idx) =>
      idx === 0 ? { ...a, questionId: 'nonexistent-q-999' } : a,
    );
    const badQidRes = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundToken: issued.roundToken,
        playerAddress: PLAYER_1,
        answers: badQid,
      }),
    });
    assert.equal(badQidRes.status, 400);

    // Invalid answer label format ("D")
    const badLabel = validAnswers.map((a, idx) => (idx === 0 ? { ...a, selectedLabel: 'D' } : a));
    const badLabelRes = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundToken: issued.roundToken,
        playerAddress: PLAYER_1,
        answers: badLabel,
      }),
    });
    assert.equal(badLabelRes.status, 400);

    // Tampered token signature
    const tokenParts = issued.roundToken.split('.');
    const tamperedSig = `${tokenParts[0]}.${tokenParts[1]}.${tokenParts[2].slice(0, -2)}AA`;
    const tamperedRes = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundToken: tamperedSig,
        playerAddress: PLAYER_1,
        answers: validAnswers,
      }),
    });
    assert.equal(tamperedRes.status, 401);

    // Player identity mismatch
    const wrongPlayerRes = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundToken: issued.roundToken,
        playerAddress: PLAYER_2,
        answers: validAnswers,
      }),
    });
    assert.equal(wrongPlayerRes.status, 403);

    // Challenge issuance rejects unknown question IDs
    const badChallengeIssue = await fetch(`${baseUrl}/v1/rounds/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'challenge',
        playerAddress: PLAYER_1,
        challengeId: CHALLENGE_ID,
        questionIds: ['fake-1', 'fake-2', 'fake-3', 'fake-4', 'fake-5', 'fake-6', 'fake-7', 'fake-8', 'fake-9', 'fake-10'],
      }),
    });
    assert.equal(badChallengeIssue.status, 400);

    // Valid challenge issuance + challenge ID mismatch rejection + valid ChallengeScoreAttestation
    const catalog = getPublicQuestionCatalog();
    const tenIds = catalog.slice(0, 10).map((q) => q.id);
    const chlIssueRes = await fetch(`${baseUrl}/v1/rounds/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'challenge',
        playerAddress: PLAYER_1,
        challengeId: CHALLENGE_ID,
        questionIds: tenIds,
      }),
    });
    assert.equal(chlIssueRes.status, 201);
    const chlIssued = (await chlIssueRes.json()) as any;
    assert.equal(chlIssued.roundId, deriveChallengeRoundId(CHALLENGE_ID, PLAYER_1));
    const chlAnswers = buildPerfectAnswersFromServerBank(chlIssued.questions);

    const wrongChlRes = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundToken: chlIssued.roundToken,
        playerAddress: PLAYER_1,
        challengeId: '0x0000000000000000000000000000000000000000000000000000000000009999',
        answers: chlAnswers,
      }),
    });
    assert.equal(wrongChlRes.status, 403);

    const okChlRes = await fetch(`${baseUrl}/v1/rounds/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundToken: chlIssued.roundToken,
        playerAddress: PLAYER_1,
        challengeId: CHALLENGE_ID,
        answers: chlAnswers,
      }),
    });
    assert.equal(okChlRes.status, 200);
    const okChl = (await okChlRes.json()) as any;
    assert.equal(okChl.attestation.kind, 'ChallengeScoreAttestation');
    const chlBcs = Buffer.from(okChl.attestation.bcsHex.slice(2), 'hex');
    const chlSig = Buffer.from(okChl.attestation.signatureHex.slice(2), 'hex');
    assert.equal(verifyAttestationSignature(config.verifierPublicKeyRaw, chlSig, chlBcs), true);

    // Direct grading checks for expired token & bank version mismatch
    const expiredTok = createRoundToken(
      {
        v: 1,
        jti: 'expired-jti',
        roundId: 'rnd_expired_1234',
        mode: 'solo_ranked',
        bankVersion: VERIFIER_BANK_VERSION,
        questionIds: tenIds,
        optionOrders: Array.from({ length: 10 }, () => [0, 1, 2] as [0, 1, 2]),
        roundConfig: { questionsCount: 10, questionDurationMs: 5000, pointsPerCorrect: 100 },
        playerAddress: normalizeSuiAddress(PLAYER_1),
        challengeId: null,
        questionIdsDigestHex: null,
        iat: 1_000_000,
        exp: 1_050_000,
      },
      config.roundTokenHmacSecret,
    );
    const expOutcome = gradeAndAttestRound({
      rawBody: { roundToken: expiredTok, playerAddress: PLAYER_1, answers: chlAnswers },
      config,
      nowMs: 1_100_000,
    });
    assert.equal(expOutcome.ok, false);
    if (!expOutcome.ok) {
      assert.equal(expOutcome.code, 'ROUND_TOKEN_EXPIRED');
    }

    const oldBankTok = createRoundToken(
      {
        v: 1,
        jti: 'old-bank-jti',
        roundId: 'rnd_oldbank_1234',
        mode: 'solo_ranked',
        bankVersion: 'v3.0-legacy',
        questionIds: tenIds,
        optionOrders: Array.from({ length: 10 }, () => [0, 1, 2] as [0, 1, 2]),
        roundConfig: { questionsCount: 10, questionDurationMs: 5000, pointsPerCorrect: 100 },
        playerAddress: normalizeSuiAddress(PLAYER_1),
        challengeId: null,
        questionIdsDigestHex: null,
        iat: 1_000_000,
        exp: 2_000_000,
      },
      config.roundTokenHmacSecret,
    );
    const bankOutcome = gradeAndAttestRound({
      rawBody: { roundToken: oldBankTok, playerAddress: PLAYER_1, answers: chlAnswers },
      config,
      nowMs: 1_500_000,
    });
    assert.equal(bankOutcome.ok, false);
    if (!bankOutcome.ok) {
      assert.equal(bankOutcome.code, 'BANK_VERSION_MISMATCH');
    }
  });
});

test('6. Stateless sliding-window rate limiter enforces burst bounds without a database', async () => {
  const config = makeTestConfig();
  const app = createVerifierApp({ config, disableRateLimits: false });

  await withServer(app, async (baseUrl) => {
    let saw429 = false;
    for (let i = 0; i < 35; i += 1) {
      const res = await fetch(`${baseUrl}/v1/rounds/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'solo_practice', playerAddress: PLAYER_1 }),
      });
      if (res.status === 429) {
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true);
  });
});

test('7. Gas Sponsor policy validator blocks unapproved targets/budgets and keeps signing disabled in Phase 2', async () => {
  const cfg = DEFAULT_TESTNET_SPONSOR_POLICY_CONFIG;

  const approved = evaluateSponsorPolicy({
    senderAddress: PLAYER_1,
    gasBudgetMist: 10_000_000,
    commands: [
      {
        kind: 'MoveCall',
        packageId: cfg.packageId,
        module: 'quickfire',
        functionName: 'submit_verified_round',
        sharedObjectArgs: [cfg.gameConfigId, cfg.leaderboardId, cfg.clockObjectId],
      },
    ],
  });
  assert.equal(approved.allowed, true);

  const blockedAdmin = evaluateSponsorPolicy({
    senderAddress: PLAYER_1,
    gasBudgetMist: 5_000_000,
    commands: [
      {
        kind: 'MoveCall',
        packageId: cfg.packageId,
        module: 'quickfire',
        functionName: 'set_verifier_pubkey',
        sharedObjectArgs: [cfg.gameConfigId, cfg.clockObjectId],
      },
    ],
  });
  assert.equal(blockedAdmin.allowed, false);

  const blockedCoinTransfer = evaluateSponsorPolicy({
    senderAddress: PLAYER_1,
    gasBudgetMist: 5_000_000,
    commands: [{ kind: 'TransferObjects' }],
  });
  assert.equal(blockedCoinTransfer.allowed, false);

  const sponsorApp = createSponsorDryRunApp(cfg);
  await withServer(sponsorApp, async (baseUrl) => {
    const signAttempt = await fetch(`${baseUrl}/v1/sponsor/sign`, { method: 'POST' });
    assert.equal(signAttempt.status, 503);
  });
});

test('8. Live Sui Testnet GraphQL check: deployed GameConfig.verifier_pubkey uses rotated key (not exposed Phase A seed)', async () => {
  const phaseASeed = sha256(Buffer.from('sui-quickfire-test-verifier-seed-v1', 'utf8')).toString('hex');
  const exposedCfg = loadVerifierConfig({
    SUI_NETWORK: 'testnet',
    VERIFIER_ED25519_PRIVATE_KEY: phaseASeed,
    ROUND_TOKEN_HMAC_SECRET: 'live-check-hmac-secret-at-least-32-chars-long',
  });
  const cfg = loadVerifierConfig(process.env);

  const res = await fetch('https://graphql.testnet.sui.io/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: `{ object(address: "${cfg.gameConfigId}") { asMoveObject { contents { json } } } }`,
    }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  const onChainPubkeyB64 = body?.data?.object?.asMoveObject?.contents?.json?.verifier_pubkey;
  assert.equal(typeof onChainPubkeyB64, 'string');
  const onChainPubkeyHex = `0x${Buffer.from(onChainPubkeyB64, 'base64').toString('hex')}`;
  assert.equal(
    onChainPubkeyHex,
    '0x3d64ad6eae62c085d08903afb9494a01691ed302b6515df28027697c61f45537',
  );
  assert.notEqual(onChainPubkeyHex, exposedCfg.verifierPublicKeyHex);
  if (process.env.VERIFIER_ED25519_PRIVATE_KEY?.trim()) {
    assert.equal(onChainPubkeyHex, cfg.verifierPublicKeyHex);
  }
});
