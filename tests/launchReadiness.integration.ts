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
  resetDbForTests,
  startChallengeAttempt,
  upsertDiscordPlayer,
} from '../server/db.ts';
import { clearRateLimitersForTests } from '../server/rateLimit.ts';
import {
  ACTIVE_QUESTIONS,
  QUESTION_CATEGORIES,
  RETIRED_QUESTIONS,
  SUI_QUESTION_BANK,
  getActiveQuestionPool,
  getQuestionCountByCategory,
} from '../src/data/suiQuestions.ts';
import { selectRoundQuestions } from '../src/engine/questionSelector.ts';
import type {
  LeaderboardResponse,
  OptionLabel,
  PresentedQuestion,
} from '../src/types/game.ts';

function buildValidAnswers(
  questions: PresentedQuestion[],
  correctCount: number,
): Array<{
  questionId: string;
  selectedLabel: OptionLabel | null;
  elapsedMs: number;
}> {
  const byId = new Map(SUI_QUESTION_BANK.map((q) => [q.id, q]));
  return questions.map((pq, idx) => {
    const full = byId.get(pq.id);
    assert.ok(full, `Missing question ${pq.id}`);
    const correctOpt = pq.options.find(
      (opt) => opt.originalIndex === full.correctIndex,
    );
    const wrongOpt = pq.options.find(
      (opt) => opt.originalIndex !== full.correctIndex,
    );
    assert.ok(correctOpt && wrongOpt);
    return {
      questionId: pq.id,
      selectedLabel: idx < correctCount ? correctOpt.label : wrongOpt.label,
      elapsedMs: 1100,
    };
  });
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-launch-test-'));
  const testDbPath = path.join(tempDir, 'launch-readiness.db');

  process.env.DATABASE_PATH = testDbPath;
  process.env.SKIP_SERVER_LISTEN = 'true';
  resetDbForTests();
  clearRateLimitersForTests();

  console.log(
    '1. Auditing rebalanced 300-active + 40-retired Sui knowledge bank integrity...',
  );
  const activePool = getActiveQuestionPool(SUI_QUESTION_BANK);
  assert.equal(ACTIVE_QUESTIONS.length, 300);
  assert.equal(RETIRED_QUESTIONS.length, 40);
  assert.equal(activePool.length, 300);
  assert.equal(SUI_QUESTION_BANK.length, 340);

  const seenIds = new Set<string>();
  const seenStems = new Set<string>();
  const validCategories = new Set<string>(QUESTION_CATEGORIES);

  for (const q of SUI_QUESTION_BANK) {
    assert.ok(!seenIds.has(q.id), `Duplicate ID: ${q.id}`);
    seenIds.add(q.id);
    if ((q.status ?? 'approved') === 'approved') {
      const stemKey = q.question.trim().toLowerCase();
      assert.ok(!seenStems.has(stemKey), `Duplicate stem: ${q.id}`);
      seenStems.add(stemKey);
    }
    assert.ok(validCategories.has(q.category), `Invalid category on ${q.id}`);
    assert.equal(q.options.length, 3, `Expected 3 options on ${q.id}`);
    assert.equal(
      new Set(q.options.map((o) => o.trim())).size,
      3,
      `Duplicate option text on ${q.id}`,
    );
    assert.ok(
      [0, 1, 2].includes(q.correctIndex),
      `Invalid correctIndex on ${q.id}`,
    );
    assert.ok(
      q.sourceUrl.startsWith('https://'),
      `Invalid sourceUrl on ${q.id}`,
    );
  }

  for (const rq of RETIRED_QUESTIONS) {
    assert.equal(rq.status, 'retired');
    assert.ok(rq.retiredReason && rq.retiredReason.length > 0);
  }

  const expectedCategoryCounts: Record<string, number> = {
    'Sui fundamentals and everyday ecosystem knowledge': 90,
    'Sui projects, products and applications': 90,
    'Everyday usage, DeFi and digital assets': 60,
    'Community, culture and ecosystem developments': 45,
    'Technical knowledge': 15,
  };
  const categoryCounts = getQuestionCountByCategory(SUI_QUESTION_BANK);
  for (const cat of QUESTION_CATEGORIES) {
    assert.equal(
      categoryCounts[cat],
      expectedCategoryCounts[cat],
      `Unexpected active category count for ${cat}: ${categoryCounts[cat]}`,
    );
  }

  const difficultyCounts = { Beginner: 0, Intermediate: 0, Advanced: 0 };
  for (const q of activePool) {
    difficultyCounts[q.difficulty] += 1;
  }
  assert.equal(difficultyCounts.Beginner, 120);
  assert.equal(difficultyCounts.Intermediate, 120);
  assert.equal(difficultyCounts.Advanced, 60);

  // Verify consecutive rounds never pick retired IDs, avoid repeats, cap technical <= 1/round, and keep projects diverse
  const retiredIdSet = new Set(RETIRED_QUESTIONS.map((q) => q.id));
  const rollingSeen: string[] = [];
  for (let round = 0; round < 20; round += 1) {
    const picked = selectRoundQuestions(SUI_QUESTION_BANK, 10, {
      seenIds: rollingSeen,
    });
    assert.equal(picked.length, 10);
    const roundIds = new Set(picked.map((p) => p.id));
    assert.equal(roundIds.size, 10, `Duplicate question inside round ${round}`);
    let techCount = 0;
    const namedProjects = new Set<string>();
    let namedProjectSlots = 0;
    for (const p of picked) {
      assert.equal(retiredIdSet.has(p.id), false, `Retired question leaked: ${p.id}`);
      if (p.category === 'Technical knowledge') techCount += 1;
      if (
        p.projectName &&
        p.projectName.toLowerCase() !== 'sui network' &&
        p.projectName.toLowerCase() !== 'sui'
      ) {
        namedProjectSlots += 1;
        namedProjects.add(p.projectName.toLowerCase());
      }
      rollingSeen.push(p.id);
    }
    assert.ok(techCount <= 1, `Too many technical questions in round ${round}: ${techCount}`);
    assert.equal(
      namedProjects.size,
      namedProjectSlots,
      `Duplicate named project in round ${round}`,
    );
  }
  assert.equal(
    new Set(rollingSeen).size,
    200,
    '20 consecutive rounds (200 slots) should yield 200 distinct questions with zero repeats',
  );

  const app = await createApp({ enableVite: false });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    console.log('2. Verifying security headers, malformed JSON handling, and 404 API boundaries...');
    const healthResp = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);
    assert.equal(healthResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(
      healthResp.headers.get('referrer-policy'),
      'strict-origin-when-cross-origin',
    );
    assert.equal(healthResp.headers.get('x-powered-by'), null);

    const badJsonResp = await fetch(`${baseUrl}/api/auth/session/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: '{"broken": ',
    });
    assert.equal(badJsonResp.status, 400);
    const badJsonBody = (await badJsonResp.json()) as { error?: string };
    assert.equal(badJsonBody.error, 'Invalid JSON request body.');

    const missingApiResp = await fetch(`${baseUrl}/api/nonexistent`);
    assert.equal(missingApiResp.status, 404);
    const missingApiBody = (await missingApiResp.json()) as { error?: string };
    assert.equal(missingApiBody.error, 'Endpoint not found.');

    console.log('3. Testing expired solo & challenge session rejection (410)...');
    const p1 = upsertDiscordPlayer({
      discordUserId: '500000000000000001',
      username: 'launch_player_1',
      globalName: 'Launch One',
      avatarHash: null,
    });
    const p2 = upsertDiscordPlayer({
      discordUserId: '500000000000000002',
      username: 'launch_player_2',
      globalName: 'Launch Two',
      avatarHash: null,
    });
    const session1 = createAuthSession(p1.id);

    const startSoloResp = await fetch(`${baseUrl}/api/games/start`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session1.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ seenIds: [] }),
    });
    assert.equal(startSoloResp.status, 201);
    const soloStarted = (await startSoloResp.json()) as {
      sessionId: string;
      questions: PresentedQuestion[];
    };

    // Force session expiration in SQLite
    const db = getDb();
    const expiredIso = new Date(Date.now() - 60_000).toISOString();
    db.prepare('UPDATE active_game_sessions SET expires_at = ? WHERE id = ?').run(
      expiredIso,
      soloStarted.sessionId,
    );

    const expiredCompleteResp = await fetch(
      `${baseUrl}/api/games/${soloStarted.sessionId}/complete`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session1.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          answers: buildValidAnswers(soloStarted.questions, 8),
        }),
      },
    );
    assert.equal(expiredCompleteResp.status, 410);
    const expiredBody = (await expiredCompleteResp.json()) as { error?: string };
    assert.equal(expiredBody.error, 'GAME_SESSION_EXPIRED');

    // Also verify expired challenge session returns 410
    const challenge = createChallenge({
      creatorPlayerId: p1.id,
      presentedQuestions: soloStarted.questions,
      questionBankVersion: 'test-v1',
    });
    const startedChallenge = startChallengeAttempt(challenge.id, p1.id);
    assert.equal(startedChallenge.ok, true);
    if (startedChallenge.ok) {
      db.prepare('UPDATE active_game_sessions SET expires_at = ? WHERE id = ?').run(
        expiredIso,
        startedChallenge.session.id,
      );
      const expiredChalResp = await fetch(
        `${baseUrl}/api/challenges/${challenge.id}/complete`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session1.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            sessionId: startedChallenge.session.id,
            answers: buildValidAnswers(
              startedChallenge.session.presentedQuestions,
              7,
            ),
          }),
        },
      );
      assert.equal(expiredChalResp.status, 410);
    }

    console.log('4. Verifying concurrent game completions & restart persistence...');
    const concurrentRounds = await Promise.all(
      [1, 2, 3].map(async (idx) => {
        const sResp = await fetch(`${baseUrl}/api/games/start`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session1.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ seenIds: [] }),
        });
        assert.equal(sResp.status, 201);
        const sData = (await sResp.json()) as {
          sessionId: string;
          questions: PresentedQuestion[];
        };
        const cResp = await fetch(
          `${baseUrl}/api/games/${sData.sessionId}/complete`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${session1.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              answers: buildValidAnswers(sData.questions, 7 + (idx % 3)),
            }),
          },
        );
        assert.equal(cResp.status, 201);
        return cResp.json();
      }),
    );
    assert.equal(concurrentRounds.length, 3);

    // Close DB handle and reopen to simulate process restart
    resetDbForTests();
    const lbAfterRestart = await fetch(`${baseUrl}/api/leaderboard?scope=all_time`);
    assert.equal(lbAfterRestart.status, 200);
    const lbJson = (await lbAfterRestart.json()) as LeaderboardResponse;
    assert.equal(lbJson.totalRankedPlayers, 1);
    assert.equal(lbJson.entries[0]?.completedGames, 3);

    console.log('5. Verifying production build static serving & social metadata...');
    if (fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'))) {
      const htmlResp = await fetch(`${baseUrl}/`);
      assert.equal(htmlResp.status, 200);
      const html = await htmlResp.text();
      assert.ok(html.includes('og:title'), 'Missing og:title');
      assert.ok(html.includes('og:image'), 'Missing og:image');
      assert.ok(html.includes('twitter:image'), 'Missing twitter:image');

      const logoResp = await fetch(
        `${baseUrl}/assets/aistudio/1795893710474_978a03df.jpg`,
      );
      assert.equal(logoResp.status, 200);
      assert.ok(
        (logoResp.headers.get('content-type') || '').startsWith('image/'),
      );
    } else {
      console.log('   (dist/index.html not built yet; skipping static bundle check in this pass)');
    }

    console.log('6. Verifying rate limiting returns 429 + Retry-After...');
    clearRateLimitersForTests();
    let hit429 = false;
    for (let i = 0; i < 35; i += 1) {
      const r = await fetch(`${baseUrl}/api/auth/discord/url`);
      if (r.status === 429) {
        hit429 = true;
        assert.ok(r.headers.get('retry-after'), 'Missing Retry-After header');
        break;
      }
    }
    assert.ok(hit429, 'Expected rate limiter to trigger 429 within 35 burst requests');
    clearRateLimitersForTests();

    console.log('Launch readiness integration test passed!');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    resetDbForTests();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

void main();
