import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.ts';
import {
  createAuthSession,
  getDb,
  resetDbForTests,
  upsertDiscordPlayer,
} from '../server/db.ts';
import { calculateRoundResult } from '../src/engine/scoring.ts';
import type {
  AnswerRecord,
  InvitePreview,
  PlayerInviteSummary,
} from '../src/types/game.ts';
import {
  buildChallengeInviteMessage,
  buildChallengeUrl,
  buildDiscordCommunityShareMessage,
  buildDiscordInviteMessage,
  buildInviteUrl,
  buildShareMessage,
  canNativeShareImageFile,
  resolveSameOriginDiscordAvatarUrl,
  shareLinkNatively,
  shareResultImageFile,
} from '../src/utils/share.ts';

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

function makeDummyResult() {
  const records: AnswerRecord[] = Array.from({ length: 10 }, (_, idx) => ({
    questionId: `q-${idx + 1}`,
    questionText: `Question ${idx + 1}`,
    category: 'Sui fundamentals and everyday ecosystem knowledge',
    subcategory: 'Core',
    difficulty: 'Beginner',
    selectedLabel: idx < 8 ? 'A' : 'B',
    selectedText: 'Option',
    correctLabel: 'A',
    correctText: 'Option',
    outcome: idx < 8 ? 'correct' : 'incorrect',
    pointsEarned: idx < 8 ? 100 : 0,
    responseTimeMs: 1400,
    explanation: 'Explanation',
    sourceUrl: 'https://docs.sui.io/',
    verifiedDate: '2026-10-01',
  }));
  return calculateRoundResult(records, '2026-11-29T12:00:00.000Z', 'round_test');
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-phase5-test-'));
  const testDbPath = path.join(tempDir, 'phase5-test.db');

  process.env.DATABASE_PATH = testDbPath;
  process.env.SKIP_SERVER_LISTEN = 'true';
  resetDbForTests();

  const app = await createApp({ enableVite: false });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    console.log('1. Testing personal invite creation & public preview privacy...');
    const inviter = upsertDiscordPlayer({
      discordUserId: '500000000000000001',
      username: 'sui_inviter',
      globalName: 'Sui Inviter',
      avatarHash: 'avatarhash_inviter',
    });
    const inviterSession = createAuthSession(inviter.id);

    const meRes1 = await apiJson<{ invite: PlayerInviteSummary }>(
      baseUrl,
      '/api/invites/me',
      { token: inviterSession.token },
    );
    assert.equal(meRes1.status, 200);
    assert.match(meRes1.data.invite.inviteCode, /^sq_[a-f0-9]{8}$/);
    assert.equal(meRes1.data.invite.joinedPlayersCount, 0);
    assert.equal(meRes1.data.invite.recentJoined.length, 0);

    // Idempotent invite code per user
    const meRes2 = await apiJson<{ invite: PlayerInviteSummary }>(
      baseUrl,
      '/api/invites/me',
      { token: inviterSession.token },
    );
    assert.equal(meRes2.data.invite.inviteCode, meRes1.data.invite.inviteCode);

    const inviteCode = meRes1.data.invite.inviteCode;
    const previewRes = await apiJson<InvitePreview>(
      baseUrl,
      `/api/invites/${inviteCode}`,
    );
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.data.inviter.effectiveDisplayName, 'Sui Inviter');
    assert.equal(previewRes.data.inviter.discordUsername, 'sui_inviter');

    // Privacy check: ensure no private fields are leaked
    const previewRaw = JSON.stringify(previewRes.data);
    assert.equal(previewRaw.includes('createdAt'), false);
    assert.equal(previewRaw.includes('lastLoginAt'), false);
    assert.equal(previewRaw.includes('discordUserId'), false);
    assert.equal(previewRaw.includes('sessionToken'), false);

    console.log('2. Testing self-invite rejection & genuine new-user attribution...');
    const selfAttr = await apiJson<{ attributed: boolean; reason?: string }>(
      baseUrl,
      `/api/invites/${inviteCode}/attribute`,
      { method: 'POST', token: inviterSession.token },
    );
    assert.equal(selfAttr.status, 200);
    assert.equal(selfAttr.data.attributed, false);
    assert.equal(selfAttr.data.reason, 'self_invite');

    const newFriend = upsertDiscordPlayer({
      discordUserId: '500000000000000002',
      username: 'sui_newcomer',
      globalName: 'Sui Newcomer',
      avatarHash: 'avatarhash_new',
    });
    const newFriendSession = createAuthSession(newFriend.id);

    const firstAttr = await apiJson<{ attributed: boolean; reason?: string }>(
      baseUrl,
      `/api/invites/${inviteCode}/attribute`,
      { method: 'POST', token: newFriendSession.token },
    );
    assert.equal(firstAttr.status, 200);
    assert.equal(firstAttr.data.attributed, true);

    // Duplicate attribution attempt for the same player must fail cleanly
    const dupAttr = await apiJson<{ attributed: boolean; reason?: string }>(
      baseUrl,
      `/api/invites/${inviteCode}/attribute`,
      { method: 'POST', token: newFriendSession.token },
    );
    assert.equal(dupAttr.status, 200);
    assert.equal(dupAttr.data.attributed, false);
    assert.equal(dupAttr.data.reason, 'already_attributed');

    // Verify inviter stats incremented by exactly 1
    const meAfter = await apiJson<{ invite: PlayerInviteSummary }>(
      baseUrl,
      '/api/invites/me',
      { token: inviterSession.token },
    );
    assert.equal(meAfter.data.invite.joinedPlayersCount, 1);
    assert.equal(meAfter.data.invite.recentJoined.length, 1);
    assert.equal(
      meAfter.data.invite.recentJoined[0].discordUsername,
      'sui_newcomer',
    );

    console.log('3. Testing established-account attribution safeguard...');
    const veteran = upsertDiscordPlayer({
      discordUserId: '500000000000000003',
      username: 'sui_veteran',
      globalName: 'Sui Veteran',
      avatarHash: null,
    });
    // Backdate created_at by 2 hours so veteran is clearly an existing pre-invite player
    const db = getDb();
    db.prepare('UPDATE players SET created_at = ? WHERE id = ?').run(
      new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      veteran.id,
    );
    const vetSession = createAuthSession(veteran.id);
    const vetAttr = await apiJson<{ attributed: boolean; reason?: string }>(
      baseUrl,
      `/api/invites/${inviteCode}/attribute`,
      { method: 'POST', token: vetSession.token },
    );
    assert.equal(vetAttr.status, 200);
    assert.equal(vetAttr.data.attributed, false);
    assert.equal(vetAttr.data.reason, 'existing_account');

    console.log('4. Testing invite error handling & Discord avatar proxy validation...');
    const badCode = await apiJson<{ error: string }>(
      baseUrl,
      '/api/invites/bad$code!',
    );
    assert.equal(badCode.status, 400);

    const missingCode = await apiJson<{ error: string }>(
      baseUrl,
      '/api/invites/sq_00000000',
    );
    assert.equal(missingCode.status, 404);

    // Avatar proxy SSRF & input validation
    const badAvatar1 = await fetch(
      `${baseUrl}/api/avatars/discord/not-a-snowflake/validhash`,
    );
    assert.equal(badAvatar1.status, 400);

    const badAvatar2 = await fetch(
      `${baseUrl}/api/avatars/discord/500000000000000001/..%2F..%2Fetc`,
    );
    assert.equal(badAvatar2.status, 400);

    console.log('5. Testing Phase 5 share message builders & native-share honesty...');
    assert.equal(
      resolveSameOriginDiscordAvatarUrl(
        'https://cdn.discordapp.com/avatars/500000000000000001/a_abcdef123456.gif?size=256',
      ),
      '/api/avatars/discord/500000000000000001/a_abcdef123456',
    );
    assert.equal(
      resolveSameOriginDiscordAvatarUrl('https://evil.example.com/avatars/1/2.png'),
      null,
    );

    const dummyResult = makeDummyResult();
    const inviteUrl = buildInviteUrl(inviteCode);
    const challengeUrl = buildChallengeUrl('chl_test123456');

    const shareMsg = buildShareMessage(dummyResult, {
      playerName: 'Sui Inviter',
      shareUrl: inviteUrl,
    });
    assert.ok(shareMsg.includes('800 / 1,000'));
    assert.ok(shareMsg.includes('8 out of 10 correct'));
    assert.ok(shareMsg.includes('Sui Knowledgeable'));
    assert.ok(shareMsg.includes('Know Sui. Beat the clock.'));
    assert.ok(shareMsg.includes(`?invite=${inviteCode}`));

    const challengeMsg = buildChallengeInviteMessage({
      creatorName: 'Sui Inviter',
      shareUrl: challengeUrl,
      challengeId: 'chl_test123456',
    });
    assert.ok(challengeMsg.includes('Sui Inviter challenged you'));
    assert.ok(challengeMsg.includes('?challenge=chl_test123456'));

    const discordMsg = buildDiscordCommunityShareMessage({
      result: dummyResult,
      playerName: 'Sui Inviter',
      gameUrl: inviteUrl,
      challengeUrl,
      challengeCreatorName: 'Sui Inviter',
    });
    assert.ok(discordMsg.includes('**SUI QUICKFIRE**'));
    assert.ok(discordMsg.includes('800 / 1,000'));
    assert.ok(discordMsg.includes('Know Sui. Beat the clock.'));
    assert.ok(discordMsg.includes(inviteUrl));
    assert.ok(discordMsg.includes(challengeUrl));

    const discordInviteOnly = buildDiscordInviteMessage({
      inviterName: 'Sui Inviter',
      inviteUrl,
    });
    assert.ok(discordInviteOnly.includes('Know Sui. Beat the clock.'));
    assert.ok(discordInviteOnly.includes(inviteUrl));

    // In Node environment without Web Share API, helpers must accurately report unsupported
    const fakeFile = new File(['png'], 'card.png', { type: 'image/png' });
    assert.equal(canNativeShareImageFile(fakeFile), false);
    assert.equal(
      await shareResultImageFile(fakeFile, { title: 'Test' }),
      'unsupported',
    );
    assert.equal(
      await shareLinkNatively({
        title: 'Test',
        text: 'Hello',
        url: inviteUrl,
      }),
      'unsupported',
    );

    console.log('ALL PHASE 5 INTEGRATION CHECKS PASSED.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    resetDbForTests();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

void main();
