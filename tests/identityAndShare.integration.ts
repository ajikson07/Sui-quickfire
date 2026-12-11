import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.ts';
import {
  createAuthSession,
  getDb,
  getPlayerProfile,
  getPublicIdentitiesBySuiAddresses,
  hydratePlayerFromOnChainProfile,
  resetDbForTests,
  updatePlayerCustomProfile,
  upsertDiscordPlayer,
  upsertZkLoginPlayer,
} from '../server/db.ts';
import { clearRateLimitersForTests } from '../server/rateLimit.ts';
import { SUI_QUESTION_BANK } from '../src/data/suiQuestions.ts';
import { shortenSuiAddress } from '../src/sui/constants.ts';
import type {
  ChallengeDetail,
  ChallengeSummary,
  LeaderboardResponse,
  OptionLabel,
  PlayerProfile,
  PresentedQuestion,
} from '../src/types/game.ts';
import {
  buildChallengeDiscordPost,
  buildChallengeShareText,
  buildChallengeTelegramShareUrl,
  buildChallengeWhatsAppShareUrl,
  buildChallengeXShareUrl,
  formatScheduledDateTime,
} from '../src/utils/challengeGraphics.ts';

function buildMinimalPng(width: number, height: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLength = Buffer.alloc(4);
  ihdrLength.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;
  const ihdrCrc = Buffer.alloc(4);
  return Buffer.concat([sig, ihdrLength, ihdrType, ihdrData, ihdrCrc]);
}

function buildMinimalJpeg(width: number, height: number): Buffer {
  // SOI + APP0 (JFIF) + SOF0 marker with width/height + EOI
  const soiAndApp0 = Buffer.from([
    0xff, 0xd8, // SOI
    0xff, 0xe0, // APP0
    0x00, 0x10, // length = 16
    0x4a, 0x46, 0x49, 0x46, 0x00, // JFIF\0
    0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, // SOF0
    0x00, 0x11, // length = 17
    0x08, // precision
  ]);
  const dims = Buffer.alloc(4);
  dims.writeUInt16BE(height, 0);
  dims.writeUInt16BE(width, 2);
  const tail = Buffer.from([
    0x03, // components
    0x01, 0x11, 0x00,
    0x02, 0x11, 0x00,
    0x03, 0x11, 0x00,
    0xff, 0xd9, // EOI
  ]);
  return Buffer.concat([soiAndApp0, dims, tail]);
}

function buildProgressiveExifJpeg(width: number, height: number): Buffer {
  const soiAndExif = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10]),
    Buffer.alloc(14, 0x45), // EXIF APP1 payload
    Buffer.from([0xff, 0xc2, 0x00, 0x11, 0x08]), // SOF2 progressive
  ]);
  const dims = Buffer.alloc(4);
  dims.writeUInt16BE(height, 0);
  dims.writeUInt16BE(width, 2);
  const tail = Buffer.from([
    0x03,
    0x01, 0x11, 0x00,
    0x02, 0x11, 0x00,
    0x03, 0x11, 0x00,
    0xff, 0xd9,
  ]);
  return Buffer.concat([soiAndExif, dims, tail]);
}

function buildMinimalWebp(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  // VP8X flags + reserved (4 bytes at offset 20..23)
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[24] = wMinus1 & 0xff;
  buf[25] = (wMinus1 >> 8) & 0xff;
  buf[26] = (wMinus1 >> 16) & 0xff;
  buf[27] = hMinus1 & 0xff;
  buf[28] = (hMinus1 >> 8) & 0xff;
  buf[29] = (hMinus1 >> 16) & 0xff;
  return buf;
}

async function apiJson<T>(
  baseUrl: string,
  route: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await response.json()) as T;
  return { status: response.status, data };
}

function buildCorrectAnswers(
  questions: PresentedQuestion[],
): Array<{
  questionId: string;
  selectedLabel: OptionLabel;
  elapsedMs: number;
}> {
  const bankById = new Map(SUI_QUESTION_BANK.map((q) => [q.id, q]));
  return questions.map((pq) => {
    const full = bankById.get(pq.id);
    assert.ok(full);
    const correctOption = pq.options.find(
      (opt) => opt.originalIndex === full.correctIndex,
    );
    assert.ok(correctOption);
    return {
      questionId: pq.id,
      selectedLabel: correctOption.label,
      elapsedMs: 900,
    };
  });
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-identity-share-'));
  const testDbPath = path.join(tempDir, 'identity-share.db');

  process.env.DATABASE_PATH = testDbPath;
  process.env.SKIP_SERVER_LISTEN = 'true';
  resetDbForTests();
  clearRateLimitersForTests();

  const app = await createApp({ enableVite: false });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Shortened Sui address helper formatting (4..8 -> 0x3c0f...a9ac1449)
    const sampleSuiAddress =
      '0x3c0f8192abcdef1234567890abcdef1234567890abcdef1234567890a9ac1449';
    assert.equal(
      shortenSuiAddress(sampleSuiAddress),
      '0x3c0f...a9ac1449',
      'shortenSuiAddress default must render 4..8 format (0x3c0f...a9ac1449)',
    );

    // 2. Create zkLogin player & Discord player
    const zkPlayer = upsertZkLoginPlayer({
      suiAddress: sampleSuiAddress,
      subHash: 'subhash_alice_zk',
    });
    assert.equal(zkPlayer.suiAddress, sampleSuiAddress);
    assert.equal(zkPlayer.avatarUrl, null);
    assert.notEqual(
      zkPlayer.effectiveDisplayName,
      'Sui Player',
      'Fallback display name must never be generic "Sui Player"',
    );
    assert.ok(
      zkPlayer.effectiveDisplayName.includes('0x3c0f...a9ac1449'),
      `Expected shortened Sui fallback, got "${zkPlayer.effectiveDisplayName}"`,
    );

    const discordOnly = upsertDiscordPlayer({
      discordUserId: '900100200300',
      username: 'bob_move',
      globalName: 'Bob Move',
      avatarHash: null,
    });
    assert.equal(
      discordOnly.suiAddress,
      null,
      'Discord-only user without zkLogin must have null suiAddress',
    );
    assert.equal(discordOnly.effectiveDisplayName, 'Bob Move');

    const zkSession = createAuthSession(zkPlayer.id);
    const discordSession = createAuthSession(discordOnly.id);

    // 3. Set custom display name for zkLogin player
    const renameRes = await apiJson<{ player: PlayerProfile }>(
      baseUrl,
      '/api/player/profile',
      {
        method: 'PATCH',
        token: zkSession.token,
        body: {
          customDisplayName: 'AliceOnSui',
          customAvatarPreset: 'move_spark',
        },
      },
    );
    assert.equal(renameRes.status, 200);
    assert.equal(renameRes.data.player.effectiveDisplayName, 'AliceOnSui');

    // Attempt selecting 'custom' preset before uploading an avatar -> 400
    const badPresetRes = await apiJson<{ error: string }>(
      baseUrl,
      '/api/player/profile',
      {
        method: 'PATCH',
        token: zkSession.token,
        body: { customAvatarPreset: 'custom' },
      },
    );
    assert.equal(badPresetRes.status, 400);

    // Reject reserved generic display names on PATCH /api/player/profile -> 400
    for (const genericName of ['Sui Player', 'Unknown Player', 'Player 1']) {
      const genericRes = await apiJson<{ error: string }>(
        baseUrl,
        '/api/player/profile',
        {
          method: 'PATCH',
          token: zkSession.token,
          body: { customDisplayName: genericName },
        },
      );
      assert.equal(
        genericRes.status,
        400,
        `Reserved generic name "${genericName}" should be rejected`,
      );
    }

    // 4. Avatar Upload Validation & Persistence
    // 4a. Unauthenticated upload rejected (401)
    const unauthAvatar = await fetch(`${baseUrl}/api/player/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: new Uint8Array(buildMinimalPng(128, 128)),
    });
    assert.equal(unauthAvatar.status, 401);

    // 4b. Disguised SVG/HTML rejected (400)
    const fakeSvgRes = await fetch(`${baseUrl}/api/player/avatar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${zkSession.token}`,
        'Content-Type': 'image/png',
      },
      body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    });
    assert.equal(fakeSvgRes.status, 400);

    // 4c. Too small dimensions (<32px) rejected (400)
    const tinyPngRes = await fetch(`${baseUrl}/api/player/avatar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${zkSession.token}`,
        'Content-Type': 'image/png',
      },
      body: new Uint8Array(buildMinimalPng(16, 16)),
    });
    assert.equal(tinyPngRes.status, 400);

    // 4d. Valid PNG upload succeeds (200)
    const pngBytes = buildMinimalPng(128, 128);
    const uploadPngRes = await fetch(`${baseUrl}/api/player/avatar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${zkSession.token}`,
        'Content-Type': 'image/png',
      },
      body: new Uint8Array(pngBytes),
    });
    assert.equal(uploadPngRes.status, 200);
    const uploadedPng = (await uploadPngRes.json()) as { player: PlayerProfile };
    assert.ok(
      uploadedPng.player.avatarUrl?.startsWith('/api/avatars/custom/'),
      `Expected custom avatarUrl, got ${uploadedPng.player.avatarUrl}`,
    );
    assert.equal(uploadedPng.player.customAvatarPreset, 'custom');
    const firstAvatarUrl = uploadedPng.player.avatarUrl!;

    // 4e. Fetch uploaded image with strict safe headers
    const fetchFirstAvatar = await fetch(`${baseUrl}${firstAvatarUrl}`);
    assert.equal(fetchFirstAvatar.status, 200);
    assert.equal(
      fetchFirstAvatar.headers.get('x-content-type-options'),
      'nosniff',
    );
    assert.equal(
      fetchFirstAvatar.headers.get('cross-origin-resource-policy'),
      'same-origin',
    );
    assert.equal(fetchFirstAvatar.headers.get('content-type'), 'image/png');
    const fetchedBuf = Buffer.from(await fetchFirstAvatar.arrayBuffer());
    assert.deepEqual(fetchedBuf, pngBytes);

    // 4f. Replace with valid JPEG, then WebP; old URL becomes 404
    const uploadJpegRes = await fetch(`${baseUrl}/api/player/avatar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${zkSession.token}`,
        'Content-Type': 'image/jpeg',
      },
      body: new Uint8Array(buildMinimalJpeg(160, 160)),
    });
    assert.equal(uploadJpegRes.status, 200);
    const uploadedJpeg = (await uploadJpegRes.json()) as { player: PlayerProfile };
    assert.notEqual(uploadedJpeg.player.avatarUrl, firstAvatarUrl);

    const oldAvatarCheck = await fetch(`${baseUrl}${firstAvatarUrl}`);
    assert.equal(oldAvatarCheck.status, 404);

    // 4g. Progressive JPEG with EXIF APP1 and image/jpg alias or octet-stream succeeds
    const uploadProgJpgRes = await fetch(`${baseUrl}/api/player/avatar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${zkSession.token}`,
        'Content-Type': 'image/jpg',
      },
      body: new Uint8Array(buildProgressiveExifJpeg(256, 256)),
    });
    assert.equal(uploadProgJpgRes.status, 200);

    const uploadOctetWebpRes = await fetch(`${baseUrl}/api/player/avatar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${zkSession.token}`,
        'Content-Type': 'application/octet-stream',
      },
      body: new Uint8Array(buildMinimalWebp(256, 256)),
    });
    assert.equal(uploadOctetWebpRes.status, 200);
    const uploadedWebp = (await uploadOctetWebpRes.json()) as { player: PlayerProfile };
    const activeAvatarUrl = uploadedWebp.player.avatarUrl!;
    assert.ok(activeAvatarUrl.startsWith('/api/avatars/custom/'));

    // 4h. Oversized upload (>2 MB) returns clean JSON 413
    const oversizedBuf = Buffer.concat([
      buildMinimalPng(512, 512),
      Buffer.alloc(2 * 1024 * 1024 + 64),
    ]);
    const oversizedRes = await fetch(`${baseUrl}/api/player/avatar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${zkSession.token}`,
        'Content-Type': 'image/png',
      },
      body: new Uint8Array(oversizedBuf),
    });
    assert.equal(oversizedRes.status, 413);
    const oversizedJson = (await oversizedRes.json()) as { error?: string };
    assert.ok(oversizedJson.error?.includes('2 MB'));

    // 5. Challenge Display Names, Avatars, and Optional Schedule (Never Fabricated)
    // 5a. Open challenge without schedule leaves scheduledAt === null
    const createOpenRes = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      '/api/challenges',
      {
        method: 'POST',
        token: zkSession.token,
        body: {},
      },
    );
    assert.equal(createOpenRes.status, 201);
    const openChallenge = createOpenRes.data.challenge;
    assert.equal(openChallenge.scheduledAt, null);
    assert.equal(openChallenge.creator.effectiveDisplayName, 'AliceOnSui');
    assert.equal(openChallenge.creator.avatarUrl, activeAvatarUrl);

    // 5b. Unauthenticated challenge detail preview exposes real creator identity & avatar
    const anonDetailRes = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${openChallenge.id}`,
    );
    assert.equal(anonDetailRes.status, 200);
    assert.equal(
      anonDetailRes.data.challenge.creator.effectiveDisplayName,
      'AliceOnSui',
    );
    assert.equal(
      anonDetailRes.data.challenge.creator.avatarUrl,
      activeAvatarUrl,
    );

    // 5c. Opponent (Discord-only) accepts challenge; schedule edits denied to opponent (403)
    const acceptRes = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${openChallenge.id}/accept`,
      {
        method: 'POST',
        token: discordSession.token,
      },
    );
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.challenge.status, 'accepted');
    assert.equal(acceptRes.data.challenge.creator.effectiveDisplayName, 'AliceOnSui');
    assert.equal(acceptRes.data.challenge.opponent?.effectiveDisplayName, 'Bob Move');
    assert.equal(acceptRes.data.challenge.opponent?.suiAddress, null);

    const futureIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const oppScheduleAttempt = await apiJson<{ error: string }>(
      baseUrl,
      `/api/challenges/${openChallenge.id}/schedule`,
      {
        method: 'PATCH',
        token: discordSession.token,
        body: { scheduledAt: futureIso },
      },
    );
    assert.equal(oppScheduleAttempt.status, 403);

    // 5d. Creator sets optional schedule & verifies it shows in list and detail
    const setScheduleRes = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${openChallenge.id}/schedule`,
      {
        method: 'PATCH',
        token: zkSession.token,
        body: { scheduledAt: futureIso },
      },
    );
    assert.equal(setScheduleRes.status, 200);
    assert.equal(setScheduleRes.data.challenge.scheduledAt, futureIso);

    const listRes = await apiJson<{ challenges: ChallengeSummary[] }>(
      baseUrl,
      '/api/challenges',
      { token: discordSession.token },
    );
    assert.equal(listRes.status, 200);
    const listed = listRes.data.challenges.find((c) => c.id === openChallenge.id);
    assert.ok(listed);
    assert.equal(listed.creator.effectiveDisplayName, 'AliceOnSui');
    assert.equal(listed.creator.avatarUrl, activeAvatarUrl);
    assert.equal(listed.opponent?.effectiveDisplayName, 'Bob Move');
    assert.equal(listed.scheduledAt, futureIso);

    // 5e. Creator clears schedule -> null
    const clearScheduleRes = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${openChallenge.id}/schedule`,
      {
        method: 'PATCH',
        token: zkSession.token,
        body: { scheduledAt: null },
      },
    );
    assert.equal(clearScheduleRes.status, 200);
    assert.equal(clearScheduleRes.data.challenge.scheduledAt, null);

    // 6. Leaderboard & On-Chain Identity Map Propagation
    const startRoundRes = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, '/api/games/start', {
      method: 'POST',
      token: zkSession.token,
    });
    assert.equal(startRoundRes.status, 201);
    const completeRoundRes = await apiJson<{ ok: boolean }>(
      baseUrl,
      `/api/games/${startRoundRes.data.sessionId}/complete`,
      {
        method: 'POST',
        token: zkSession.token,
        body: {
          answers: buildCorrectAnswers(startRoundRes.data.questions),
        },
      },
    );
    assert.equal(completeRoundRes.status, 201);

    const lbRes = await apiJson<LeaderboardResponse>(
      baseUrl,
      '/api/leaderboard?scope=all_time',
      { token: zkSession.token },
    );
    assert.equal(lbRes.status, 200);
    const aliceLb = lbRes.data.entries.find((e) => e.playerId === zkPlayer.id);
    assert.ok(aliceLb);
    assert.equal(aliceLb.effectiveDisplayName, 'AliceOnSui');
    assert.equal(aliceLb.avatarUrl, activeAvatarUrl);
    assert.equal(aliceLb.suiAddress, sampleSuiAddress);

    const onChainIdentityMap = getPublicIdentitiesBySuiAddresses([
      sampleSuiAddress,
    ]);
    const resolvedOnChainIdentity = onChainIdentityMap.get(sampleSuiAddress);
    assert.ok(resolvedOnChainIdentity);
    assert.equal(resolvedOnChainIdentity.effectiveDisplayName, 'AliceOnSui');
    assert.equal(resolvedOnChainIdentity.avatarUrl, activeAvatarUrl);

    // 7. Identity Linking Without Duplicate Players (linking Bob's Discord -> Alice's zkLogin conflict check, and fresh Discord link)
    const linkAddress =
      '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
    const countBefore = (
      getDb().prepare('SELECT COUNT(*) AS cnt FROM players').get() as {
        cnt: number;
      }
    ).cnt;
    const linkedProfile = upsertZkLoginPlayer({
      suiAddress: linkAddress,
      subHash: 'subhash_bob_linked',
      currentPlayerId: discordOnly.id,
    });
    const countAfter = (
      getDb().prepare('SELECT COUNT(*) AS cnt FROM players').get() as {
        cnt: number;
      }
    ).cnt;
    assert.equal(
      countAfter,
      countBefore,
      'Linking zkLogin to an existing Discord player must NOT create duplicate rows',
    );
    assert.equal(linkedProfile.id, discordOnly.id);
    assert.equal(linkedProfile.effectiveDisplayName, 'Bob Move');
    assert.equal(linkedProfile.suiAddress, linkAddress);

    // 7b. Merging Discord-customized profile with zkLogin-default row preserves custom name & preset
    const preMergeZkAddress =
      '0x1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff';
    const freshZk = upsertZkLoginPlayer({
      suiAddress: preMergeZkAddress,
      subHash: 'subhash_fresh_zk_merge',
    });
    // Simulate legacy generic DB row on freshZk to confirm merge ignores generic placeholders
    getDb()
      .prepare('UPDATE players SET custom_display_name = ? WHERE id = ?')
      .run('Sui Player', freshZk.id);

    const mergeDiscord = upsertDiscordPlayer({
      discordUserId: '777888999000',
      username: 'carol_sui',
      globalName: 'Carol Sui',
      avatarHash: null,
    });
    updatePlayerCustomProfile(mergeDiscord.id, {
      customDisplayName: 'CarolCustom',
      customAvatarPreset: 'validator_node',
    });

    const mergedCarol = upsertZkLoginPlayer({
      suiAddress: preMergeZkAddress,
      subHash: 'subhash_fresh_zk_merge',
      currentPlayerId: mergeDiscord.id,
    });
    assert.equal(mergedCarol.id, mergeDiscord.id);
    assert.equal(mergedCarol.effectiveDisplayName, 'CarolCustom');
    assert.equal(mergedCarol.customAvatarPreset, 'validator_node');
    assert.equal(mergedCarol.suiAddress, preMergeZkAddress);

    // 7c. Discord Unlink endpoint preserves zkLogin identity & custom profile, rejects Discord-only accounts
    const pureDiscord = upsertDiscordPlayer({
      discordUserId: '666555444333',
      username: 'dave_discord_only',
      globalName: 'Dave Discord',
      avatarHash: null,
    });
    const pureDiscordSession = createAuthSession(pureDiscord.id);
    const unlinkDenied = await apiJson<{ error: string }>(
      baseUrl,
      '/api/auth/discord/unlink',
      {
        method: 'POST',
        token: pureDiscordSession.token,
      },
    );
    assert.equal(unlinkDenied.status, 400);
    assert.equal(unlinkDenied.data.error, 'DISCORD_UNLINK_REQUIRES_ZKLOGIN');

    const carolSession = createAuthSession(mergedCarol.id);
    const unlinkOk = await apiJson<{ player: PlayerProfile }>(
      baseUrl,
      '/api/auth/discord/unlink',
      {
        method: 'POST',
        token: carolSession.token,
      },
    );
    assert.equal(unlinkOk.status, 200);
    assert.equal(unlinkOk.data.player.discordLinked, false);
    assert.equal(unlinkOk.data.player.discordUsername, null);
    assert.equal(unlinkOk.data.player.suiAddress, preMergeZkAddress);
    assert.equal(unlinkOk.data.player.effectiveDisplayName, 'CarolCustom');
    assert.equal(unlinkOk.data.player.customAvatarPreset, 'validator_node');

    // 7d. On-chain profile hydration fills blank zkLogin defaults without overwriting custom uploaded avatars
    const blankZkAddr =
      '0x9999888877776666555544443333222211110000ffffeeeeddddccccbbbbaaaa';
    const blankZk = upsertZkLoginPlayer({
      suiAddress: blankZkAddr,
      subHash: 'subhash_hydrate_test',
    });
    const hydrated = hydratePlayerFromOnChainProfile(blankZkAddr, {
      displayName: 'HydratedAce',
      avatarPreset: 'deepbook_pulse',
    });
    assert.ok(hydrated);
    assert.equal(hydrated.id, blankZk.id);
    assert.equal(hydrated.effectiveDisplayName, 'HydratedAce');
    assert.equal(hydrated.customAvatarPreset, 'deepbook_pulse');

    // Ensure hydration never overwrites an uploaded custom avatar or existing custom name
    const zkWithCustomPhoto = getPlayerProfile(zkPlayer.id);
    assert.ok(zkWithCustomPhoto?.avatarUrl);
    const blockedOverwrite = hydratePlayerFromOnChainProfile(sampleSuiAddress, {
      displayName: 'OtherName',
      avatarPreset: 'sui_droplet',
    });
    assert.equal(blockedOverwrite, null);
    const afterBlockedCheck = getPlayerProfile(zkPlayer.id);
    assert.equal(afterBlockedCheck?.effectiveDisplayName, 'AliceOnSui');
    assert.equal(afterBlockedCheck?.customAvatarPreset, 'custom');

    // 8. Avatar Removal
    const deleteAvatarRes = await apiJson<{ player: PlayerProfile }>(
      baseUrl,
      '/api/player/avatar',
      {
        method: 'DELETE',
        token: zkSession.token,
      },
    );
    assert.equal(deleteAvatarRes.status, 200);
    assert.equal(deleteAvatarRes.data.player.avatarUrl, null);
    assert.notEqual(deleteAvatarRes.data.player.customAvatarPreset, 'custom');

    const deletedFetch = await fetch(`${baseUrl}${activeAvatarUrl}`);
    assert.equal(deletedFetch.status, 404);

    // 9. Share Graphic Text / URL Helpers Verification
    const openShareUrl = `https://quickfire.example/?challenge=${openChallenge.id}`;
    const openText = buildChallengeShareText({
      state: 'open',
      challengerName: 'AliceOnSui',
      shareUrl: openShareUrl,
    });
    assert.ok(openText.includes('AliceOnSui'));
    assert.ok(openText.includes(openShareUrl));
    assert.ok(!openText.includes('undefined'));

    const acceptedNoSchedule = buildChallengeShareText({
      state: 'accepted',
      challengerName: 'AliceOnSui',
      opponentName: 'Bob Move',
      scheduledAt: null,
      shareUrl: openShareUrl,
    });
    assert.ok(acceptedNoSchedule.includes('AliceOnSui vs Bob Move'));
    assert.ok(acceptedNoSchedule.includes('Challenge Accepted'));

    const formattedFuture = formatScheduledDateTime(futureIso);
    assert.ok(formattedFuture && formattedFuture.length > 5);
    const acceptedWithSchedule = buildChallengeShareText({
      state: 'accepted',
      challengerName: 'AliceOnSui',
      opponentName: 'Bob Move',
      scheduledAt: futureIso,
      shareUrl: openShareUrl,
    });
    assert.ok(acceptedWithSchedule.includes(`Scheduled: ${formattedFuture}`));

    const xUrl = buildChallengeXShareUrl({
      state: 'open',
      challengerName: 'AliceOnSui',
      shareUrl: openShareUrl,
    });
    assert.ok(xUrl.startsWith('https://twitter.com/intent/tweet?text='));
    assert.ok(
      buildChallengeTelegramShareUrl({
        state: 'open',
        challengerName: 'AliceOnSui',
        shareUrl: openShareUrl,
      }).startsWith('https://t.me/share/url?'),
    );
    assert.ok(
      buildChallengeWhatsAppShareUrl({
        state: 'open',
        challengerName: 'AliceOnSui',
        shareUrl: openShareUrl,
      }).startsWith('https://wa.me/?text='),
    );
    assert.ok(
      buildChallengeDiscordPost({
        state: 'accepted',
        kindLabel: '1v1 Friend Challenge',
        challengerName: 'AliceOnSui',
        opponentName: 'Bob Move',
        scheduledAt: futureIso,
        shareUrl: openShareUrl,
      }).includes('Bob Move'),
    );

    console.log(
      'PASS: identity, avatar upload/crop/serve/delete, optional scheduling, and share helpers verified.',
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    resetDbForTests();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

void main();
