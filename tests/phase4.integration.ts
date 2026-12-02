import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.ts';
import {
  createAuthSession,
  createChallenge,
  getDb,
  getLeaderboard,
  getPlayerProfile,
  getUtcWeekWindow,
  resetDbForTests,
  upsertDiscordPlayer,
} from '../server/db.ts';
import { SUI_QUESTION_BANK, getActiveQuestionPool } from '../src/data/suiQuestions.ts';
import { selectRoundQuestions } from '../src/engine/questionSelector.ts';
import type {
  ChallengeDetail,
  LeaderboardResponse,
  OptionLabel,
  PlayerProfile,
  PresentedQuestion,
} from '../src/types/game.ts';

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

function buildSubmittedAnswers(
  questions: PresentedQuestion[],
  correctCount: number,
  elapsedMs = 1200,
): Array<{ questionId: string; selectedLabel: OptionLabel | null; elapsedMs: number }> {
  const bankById = new Map(SUI_QUESTION_BANK.map((q) => [q.id, q]));

  return questions.map((pq, idx) => {
    const full = bankById.get(pq.id);
    assert.ok(full, `Question ${pq.id} must exist in SUI_QUESTION_BANK`);
    const correctOption = pq.options.find(
      (opt) => opt.originalIndex === full.correctIndex,
    );
    const wrongOption = pq.options.find(
      (opt) => opt.originalIndex !== full.correctIndex,
    );
    assert.ok(correctOption && wrongOption);

    if (idx < correctCount) {
      return {
        questionId: pq.id,
        selectedLabel: correctOption.label,
        elapsedMs,
      };
    }
    return {
      questionId: pq.id,
      selectedLabel: idx === questions.length - 1 ? null : wrongOption.label,
      elapsedMs: idx === questions.length - 1 ? 5000 : elapsedMs,
    };
  });
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-phase4-test-'));
  const testDbPath = path.join(tempDir, 'phase4-test.db');
  const existingCopyPath = path.join(tempDir, 'existing-copy.db');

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
    console.log('1. Verifying clean empty leaderboard (no fabricated entries)...');
    const emptyLb = await apiJson<LeaderboardResponse>(
      baseUrl,
      '/api/leaderboard?scope=all_time',
    );
    assert.equal(emptyLb.status, 200);
    assert.equal(emptyLb.data.entries.length, 0);
    assert.equal(emptyLb.data.totalRankedPlayers, 0);

    console.log('2. Creating 3 Discord players and validating guest migration exclusion...');
    const p1 = upsertDiscordPlayer({
      discordUserId: '100000000000000001',
      username: 'sui_alpha',
      globalName: 'Sui Alpha',
      avatarHash: 'hash_alpha',
    });
    const p2 = upsertDiscordPlayer({
      discordUserId: '100000000000000002',
      username: 'sui_beta',
      globalName: 'Sui Beta',
      avatarHash: 'hash_beta',
    });
    const p3 = upsertDiscordPlayer({
      discordUserId: '100000000000000003',
      username: 'sui_gamma',
      globalName: 'Sui Gamma',
      avatarHash: null,
    });

    const token1 = createAuthSession(p1.id).token;
    const token2 = createAuthSession(p2.id).token;
    const token3 = createAuthSession(p3.id).token;

    // Migrate a guest round (1000 pts) onto Player 3 — MUST NOT enter competitive leaderboard
    const migrateRes = await apiJson<{
      summary: { migratedCount: number };
      player: PlayerProfile;
    }>(baseUrl, '/api/games/migrate', {
      method: 'POST',
      token: token3,
      body: {
        games: [
          {
            id: 'guest-round-1',
            score: 1000,
            maxScore: 1000,
            correctCount: 10,
            incorrectCount: 0,
            unansweredCount: 0,
            accuracyPercent: 100,
            averageResponseMs: 900,
            totalTimeMs: 9000,
            performanceLabel: 'Sui Master',
            startedAt: new Date(Date.now() - 20000).toISOString(),
            completedAt: new Date(Date.now() - 5000).toISOString(),
          },
        ],
      },
    });
    assert.equal(migrateRes.status, 200);
    assert.equal(migrateRes.data.summary.migratedCount, 1);
    assert.equal(migrateRes.data.player.stats.totalGamesPlayed, 1);
    assert.equal(migrateRes.data.player.stats.totalPoints, 1000);
    assert.equal(migrateRes.data.player.stats.verifiedGamesPlayed, 0);
    assert.equal(migrateRes.data.player.stats.verifiedTotalPoints, 0);
    assert.equal(migrateRes.data.player.stats.globalRank, null);
    assert.equal(migrateRes.data.player.stats.weeklyRank, null);

    const lbAfterMigrate = await apiJson<LeaderboardResponse>(
      baseUrl,
      '/api/leaderboard?scope=all_time',
    );
    assert.equal(lbAfterMigrate.data.entries.length, 0);

    console.log('3. Playing server-verified solo rounds and testing tie-break ranking...');
    // Player 1 plays 1 game: 8/10 -> 800 pts (avg 800, best 800)
    const start1 = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, '/api/games/start', {
      method: 'POST',
      token: token1,
      body: { seenIds: [] },
    });
    assert.equal(start1.status, 201);
    assert.equal(start1.data.questions.length, 10);

    const comp1 = await apiJson<{ player: PlayerProfile }>(
      baseUrl,
      `/api/games/${start1.data.sessionId}/complete`,
      {
        method: 'POST',
        token: token1,
        body: { answers: buildSubmittedAnswers(start1.data.questions, 8) },
      },
    );
    assert.equal(comp1.status, 201);
    assert.equal(comp1.data.player.stats.totalPoints, 800);

    // Player 2 plays 2 games totaling 800 pts (400 + 400 -> avg 400, best 400)
    // Ties Player 1 on totalPoints (800), loses tie-breaker on averageScore (800 vs 400)!
    for (const scoreCount of [4, 4]) {
      const s = await apiJson<{
        sessionId: string;
        questions: PresentedQuestion[];
      }>(baseUrl, '/api/games/start', {
        method: 'POST',
        token: token2,
        body: { seenIds: [] },
      });
      assert.equal(s.status, 201);
      const c = await apiJson<{ player: PlayerProfile }>(
        baseUrl,
        `/api/games/${s.data.sessionId}/complete`,
        {
          method: 'POST',
          token: token2,
          body: { answers: buildSubmittedAnswers(s.data.questions, scoreCount) },
        },
      );
      assert.equal(c.status, 201);
    }

    const lbTieBreak = await apiJson<LeaderboardResponse>(
      baseUrl,
      '/api/leaderboard?scope=all_time',
      { token: token2 },
    );
    assert.equal(lbTieBreak.status, 200);
    assert.equal(lbTieBreak.data.totalRankedPlayers, 2);
    assert.equal(lbTieBreak.data.entries[0].playerId, p1.id);
    assert.equal(lbTieBreak.data.entries[0].rank, 1);
    assert.equal(lbTieBreak.data.entries[0].totalPoints, 800);
    assert.equal(lbTieBreak.data.entries[0].averageScore, 800);
    assert.equal(lbTieBreak.data.entries[1].playerId, p2.id);
    assert.equal(lbTieBreak.data.entries[1].rank, 2);
    assert.equal(lbTieBreak.data.entries[1].totalPoints, 800);
    assert.equal(lbTieBreak.data.entries[1].averageScore, 400);
    assert.equal(lbTieBreak.data.myEntry?.playerId, p2.id);
    assert.equal(lbTieBreak.data.myEntry?.rank, 2);

    console.log('4. Checking upgraded profile endpoint ranks and UTC weekly boundary...');
    const p1ProfileRes = await apiJson<{ player: PlayerProfile }>(
      baseUrl,
      '/api/player/profile',
      { token: token1 },
    );
    assert.equal(p1ProfileRes.status, 200);
    assert.equal(p1ProfileRes.data.player.stats.globalRank, 1);
    assert.equal(p1ProfileRes.data.player.stats.weeklyRank, 1);
    assert.equal(p1ProfileRes.data.player.stats.totalPoints, 800);
    assert.equal(p1ProfileRes.data.player.stats.weeklyPoints, 800);

    // Check UTC week boundary filtering: move one historical verified game to 10 days ago
    const tenDaysAgoIso = new Date(Date.now() - 10 * 86400_000).toISOString();
    const db = getDb();
    db.prepare(
      `UPDATE game_sessions SET completed_at = ? WHERE player_id = ?`,
    ).run(tenDaysAgoIso, p1.id);

    const weeklyAfterBackdate = await apiJson<LeaderboardResponse>(
      baseUrl,
      '/api/leaderboard?scope=weekly',
      { token: token1 },
    );
    assert.equal(weeklyAfterBackdate.status, 200);
    assert.equal(weeklyAfterBackdate.data.totalRankedPlayers, 1);
    assert.equal(weeklyAfterBackdate.data.entries[0].playerId, p2.id);
    assert.equal(weeklyAfterBackdate.data.myEntry, null);

    // Verify all-time still includes both players
    const allTimeAfterBackdate = await apiJson<LeaderboardResponse>(
      baseUrl,
      '/api/leaderboard?scope=all_time',
    );
    assert.equal(allTimeAfterBackdate.data.totalRankedPlayers, 2);

    // Verify UTC week window starts Monday 00:00:00.000Z
    const sampleSunday = new Date('2026-11-29T18:00:00.000Z');
    const win = getUtcWeekWindow(sampleSunday);
    assert.equal(win.startIso, '2026-11-23T00:00:00.000Z');
    assert.equal(win.endIso, '2026-11-30T00:00:00.000Z');

    console.log('5. Testing Challenge a Friend creation, guest gating, fairness, privacy & completion...');
    const createChallengeRes = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      '/api/challenges',
      { method: 'POST', token: token1 },
    );
    assert.equal(createChallengeRes.status, 201);
    const challengeId = createChallengeRes.data.challenge.id;
    assert.equal(createChallengeRes.data.challenge.status, 'pending');
    assert.equal(createChallengeRes.data.challenge.questionCount, 10);

    // Unauthenticated guest preview must requireAuth and leak zero answers/questions
    const guestPreview = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${challengeId}`,
    );
    assert.equal(guestPreview.status, 200);
    assert.equal(guestPreview.data.challenge.requiresAuth, true);
    assert.equal(guestPreview.data.challenge.questionComparison, null);
    assert.equal(guestPreview.data.challenge.creatorSummary, null);
    assert.equal(guestPreview.data.challenge.opponentSummary, null);

    // Player 1 cannot accept their own challenge
    const selfAccept = await apiJson<{ error: string }>(
      baseUrl,
      `/api/challenges/${challengeId}/accept`,
      { method: 'POST', token: token1 },
    );
    assert.equal(selfAccept.status, 400);

    // Player 1 starts and completes their attempt BEFORE Player 2 plays
    const p1ChallengeStart = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${challengeId}/start`, {
      method: 'POST',
      token: token1,
    });
    assert.equal(p1ChallengeStart.status, 201);
    assert.equal(p1ChallengeStart.data.questions.length, 10);

    // Verify challenge session cannot be completed through solo endpoint
    const soloBypassAttempt = await apiJson<{ error: string }>(
      baseUrl,
      `/api/games/${p1ChallengeStart.data.sessionId}/complete`,
      {
        method: 'POST',
        token: token1,
        body: { answers: buildSubmittedAnswers(p1ChallengeStart.data.questions, 9) },
      },
    );
    assert.equal(soloBypassAttempt.status, 400);

    // Duplicate start by Player 1 blocked
    const dupStartP1 = await apiJson<{ error: string }>(
      baseUrl,
      `/api/challenges/${challengeId}/start`,
      { method: 'POST', token: token1 },
    );
    assert.equal(dupStartP1.status, 409);

    const p1ChallengeComplete = await apiJson<{
      challenge: ChallengeDetail;
    }>(baseUrl, `/api/challenges/${challengeId}/complete`, {
      method: 'POST',
      token: token1,
      body: {
        sessionId: p1ChallengeStart.data.sessionId,
        answers: buildSubmittedAnswers(p1ChallengeStart.data.questions, 9),
      },
    });
    assert.equal(p1ChallengeComplete.status, 201);
    assert.equal(p1ChallengeComplete.data.challenge.creatorCompleted, true);
    assert.equal(p1ChallengeComplete.data.challenge.creatorSummary?.finalScore, 900);
    assert.equal(p1ChallengeComplete.data.challenge.questionComparison, null);

    // Duplicate complete by Player 1 blocked
    const dupCompleteP1 = await apiJson<{ error: string }>(
      baseUrl,
      `/api/challenges/${challengeId}/complete`,
      {
        method: 'POST',
        token: token1,
        body: {
          sessionId: p1ChallengeStart.data.sessionId,
          answers: buildSubmittedAnswers(p1ChallengeStart.data.questions, 9),
        },
      },
    );
    assert.equal(dupCompleteP1.status, 409);

    // Player 2 accepts challenge -> inspect detail: MUST NOT reveal Player 1's score/answers yet!
    const p2Accept = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${challengeId}/accept`,
      { method: 'POST', token: token2 },
    );
    assert.equal(p2Accept.status, 200);
    assert.equal(p2Accept.data.challenge.status, 'accepted');
    assert.equal(p2Accept.data.challenge.creatorCompleted, true);
    assert.equal(p2Accept.data.challenge.creatorSummary, null);
    assert.equal(p2Accept.data.challenge.questionComparison, null);

    // Third player is locked out (403) once opponent slot is filled
    const p3Accept = await apiJson<{ error: string }>(
      baseUrl,
      `/api/challenges/${challengeId}/accept`,
      { method: 'POST', token: token3 },
    );
    assert.equal(p3Accept.status, 403);
    const p3View = await apiJson<{ error: string }>(
      baseUrl,
      `/api/challenges/${challengeId}`,
      { token: token3 },
    );
    assert.equal(p3View.status, 403);

    // Player 2 starts challenge -> MUST receive EXACT same 10 question IDs, order, and A/B/C options
    const p2ChallengeStart = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${challengeId}/start`, {
      method: 'POST',
      token: token2,
    });
    assert.equal(p2ChallengeStart.status, 201);
    assert.deepEqual(
      p2ChallengeStart.data.questions.map((q) => ({
        id: q.id,
        options: q.options,
      })),
      p1ChallengeStart.data.questions.map((q) => ({
        id: q.id,
        options: q.options,
      })),
    );

    // Player 2 completes with 6 correct -> 600 pts -> Player 1 wins 900 vs 600!
    const p2ChallengeComplete = await apiJson<{
      challenge: ChallengeDetail;
    }>(baseUrl, `/api/challenges/${challengeId}/complete`, {
      method: 'POST',
      token: token2,
      body: {
        sessionId: p2ChallengeStart.data.sessionId,
        answers: buildSubmittedAnswers(p2ChallengeStart.data.questions, 6),
      },
    });
    assert.equal(p2ChallengeComplete.status, 201);
    assert.equal(p2ChallengeComplete.data.challenge.status, 'completed');
    assert.equal(p2ChallengeComplete.data.challenge.winner, 'creator');
    assert.equal(p2ChallengeComplete.data.challenge.creatorSummary?.finalScore, 900);
    assert.equal(p2ChallengeComplete.data.challenge.opponentSummary?.finalScore, 600);
    assert.equal(p2ChallengeComplete.data.challenge.questionComparison?.length, 10);

    // Challenge list for Player 1 & Player 2 includes completed match
    const p2List = await apiJson<{ challenges: unknown[] }>(
      baseUrl,
      '/api/challenges',
      { token: token2 },
    );
    assert.equal(p2List.status, 200);
    assert.equal(p2List.data.challenges.length, 1);

    console.log('6. Verifying expired and invalid challenge handling...');
    const pool = getActiveQuestionPool(SUI_QUESTION_BANK);
    const locked = selectRoundQuestions(pool, 10);
    const expiredChallenge = createChallenge({
      creatorPlayerId: p1.id,
      presentedQuestions: locked,
      questionBankVersion: 'sui-v1',
      expiresAtIso: new Date(Date.now() - 60_000).toISOString(),
    });
    const expiredStart = await apiJson<{ error: string }>(
      baseUrl,
      `/api/challenges/${expiredChallenge.id}/start`,
      { method: 'POST', token: token1 },
    );
    assert.equal(expiredStart.status, 410);

    const missingChallenge = await apiJson<{ error: string }>(
      baseUrl,
      '/api/challenges/chl_nonexistent_id',
      { token: token1 },
    );
    assert.equal(missingChallenge.status, 404);

    console.log('7. Verifying DB restart persistence across resetDbForTests()...');
    resetDbForTests();
    const afterRestartLb = getLeaderboard({ scope: 'all_time', limit: 20 });
    assert.equal(afterRestartLb.totalRankedPlayers, 2);
    const p1Reloaded = getPlayerProfile(p1.id);
    assert.ok(p1Reloaded);
    assert.equal(p1Reloaded.stats.totalPoints, 1700); // 800 solo + 900 challenge

    console.log('8. Verifying non-destructive migration on copy of real ./data/sui_quickfire.db...');
    const realDbPath = path.resolve('./data/sui_quickfire.db');
    if (fs.existsSync(realDbPath)) {
      fs.copyFileSync(realDbPath, existingCopyPath);
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(`${realDbPath}${suffix}`)) {
          fs.copyFileSync(`${realDbPath}${suffix}`, `${existingCopyPath}${suffix}`);
        }
      }
      resetDbForTests();
      process.env.DATABASE_PATH = existingCopyPath;
      const copyDb = getDb();
      const ajRow = copyDb
        .prepare("SELECT id FROM players WHERE discord_username = 'ajikson07' LIMIT 1")
        .get() as { id: string } | undefined;
      if (ajRow) {
        const existingProfile = getPlayerProfile(ajRow.id);
        assert.ok(existingProfile, 'Existing player ajikson07 must survive migration');
        assert.equal(existingProfile.discordUsername, 'ajikson07');
        console.log(
          `   Verified existing user ${existingProfile.discordUsername}: games=${existingProfile.stats.totalGamesPlayed}, totalPoints=${existingProfile.stats.totalPoints}`,
        );
      }
    }

    console.log('ALL PHASE 4 INTEGRATION TESTS PASSED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    resetDbForTests();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

void main();
