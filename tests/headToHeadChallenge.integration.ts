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
  resetDbForTests,
  upsertDiscordPlayer,
} from '../server/db.ts';
import { clearRateLimitersForTests } from '../server/rateLimit.ts';
import { SUI_QUESTION_BANK, getActiveQuestionPool } from '../src/data/suiQuestions.ts';
import { selectRoundQuestions } from '../src/engine/questionSelector.ts';
import type {
  ChallengeDetail,
  ChallengeSummary,
  OptionLabel,
  PersistedGameSummary,
  PlayerProfile,
  PresentedQuestion,
  RoundResult,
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
  options: {
    correctElapsedMs?: number;
    wrongElapsedMs?: number;
    timeoutIndices?: number[];
  } = {},
): Array<{
  questionId: string;
  selectedLabel: OptionLabel | null;
  elapsedMs: number;
}> {
  const bankById = new Map(SUI_QUESTION_BANK.map((q) => [q.id, q]));
  const timeoutSet = new Set(options.timeoutIndices ?? []);

  return questions.map((pq, idx) => {
    const full = bankById.get(pq.id);
    assert.ok(full, `Question ${pq.id} must exist in SUI_QUESTION_BANK`);

    if (timeoutSet.has(idx)) {
      return {
        questionId: pq.id,
        selectedLabel: null,
        elapsedMs: 5000,
      };
    }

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
        elapsedMs: options.correctElapsedMs ?? 1100,
      };
    }

    return {
      questionId: pq.id,
      selectedLabel: wrongOption.label,
      elapsedMs: options.wrongElapsedMs ?? 2100,
    };
  });
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-h2h-audit-'));
  const testDbPath = path.join(tempDir, 'h2h-audit.db');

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
    // Seed 3 real authenticated Discord player accounts
    const playerA = upsertDiscordPlayer({
      discordUserId: '710000000000000001',
      username: 'player_alpha',
      globalName: 'Player Alpha',
      avatarHash: 'hash_a',
    });
    const playerB = upsertDiscordPlayer({
      discordUserId: '710000000000000002',
      username: 'player_beta',
      globalName: 'Player Beta',
      avatarHash: 'hash_b',
    });
    const playerC = upsertDiscordPlayer({
      discordUserId: '710000000000000003',
      username: 'player_charlie',
      globalName: 'Player Charlie',
      avatarHash: 'hash_c',
    });

    const tokenA = createAuthSession(playerA.id).token;
    const tokenB = createAuthSession(playerB.id).token;
    const tokenC = createAuthSession(playerC.id).token;

    // -----------------------------------------------------------------------
    // 1. Web Challenge Creation, Guest Gating, Privacy & Non-Participant Lockout
    // -----------------------------------------------------------------------
    console.log('1. Testing web challenge creation, guest gating, and privacy...');
    const createdWeb = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      '/api/challenges',
      { method: 'POST', token: tokenA },
    );
    assert.equal(createdWeb.status, 201);
    const chlWebId = createdWeb.data.challenge.id;
    assert.equal(createdWeb.data.challenge.status, 'pending');
    assert.equal(createdWeb.data.challenge.source, 'web');
    assert.equal(createdWeb.data.challenge.questionCount, 10);
    assert.equal(createdWeb.data.challenge.canPlay, true);
    assert.equal(createdWeb.data.challenge.canAccept, false);

    // Unauthenticated guest sees metadata only and cannot start or accept
    const guestView = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlWebId}`,
    );
    assert.equal(guestView.status, 200);
    assert.equal(guestView.data.challenge.requiresAuth, true);
    assert.equal(guestView.data.challenge.canPlay, false);
    assert.equal(guestView.data.challenge.canAccept, false);
    assert.equal(guestView.data.challenge.questionComparison, null);
    assert.equal(
      (await apiJson(baseUrl, `/api/challenges/${chlWebId}/accept`, { method: 'POST' })).status,
      401,
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/challenges/${chlWebId}/start`, { method: 'POST' })).status,
      401,
    );

    // Creator cannot accept own challenge
    const selfAccept = await apiJson(
      baseUrl,
      `/api/challenges/${chlWebId}/accept`,
      { method: 'POST', token: tokenA },
    );
    assert.equal(selfAccept.status, 400);

    // Creator cannot decline own challenge
    const selfDecline = await apiJson(
      baseUrl,
      `/api/challenges/${chlWebId}/decline`,
      { method: 'POST', token: tokenA },
    );
    assert.equal(selfDecline.status, 403);

    // -----------------------------------------------------------------------
    // 2. Identical Questions/Options, Solo Endpoint Bypass Prevention, Hidden Scores
    // -----------------------------------------------------------------------
    console.log('2. Testing turn isolation, identical questions, and hidden scores...');
    const startA = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${chlWebId}/start`, {
      method: 'POST',
      token: tokenA,
    });
    assert.equal(startA.status, 201);
    assert.equal(startA.data.questions.length, 10);

    // Solo completion endpoint must reject challenge sessions
    const soloBypass = await apiJson(
      baseUrl,
      `/api/games/${startA.data.sessionId}/complete`,
      {
        method: 'POST',
        token: tokenA,
        body: { answers: buildSubmittedAnswers(startA.data.questions, 10) },
      },
    );
    assert.equal(soloBypass.status, 400);

    // Refresh/revisit mid-round preserves viewerStarted: true and blocks a second /start
    const midRoundViewA = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlWebId}`,
      { token: tokenA },
    );
    assert.equal(midRoundViewA.data.challenge.viewerStarted, true);
    assert.equal(midRoundViewA.data.challenge.canPlay, false);
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${chlWebId}/start`, {
          method: 'POST',
          token: tokenA,
        })
      ).status,
      409,
    );

    // Player B views pending challenge before accepting (sees no questions/scores)
    const viewBPreAccept = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlWebId}`,
      { token: tokenB },
    );
    assert.equal(viewBPreAccept.status, 200);
    assert.equal(viewBPreAccept.data.challenge.canAccept, true);
    assert.equal(viewBPreAccept.data.challenge.canPlay, false);
    assert.equal(viewBPreAccept.data.challenge.creatorSummary, null);

    // Player A completes turn (8/10 = 800 pts) before Player B accepts
    const completeA = await apiJson<{
      result: RoundResult;
      player: PlayerProfile;
      challenge: ChallengeDetail;
    }>(baseUrl, `/api/challenges/${chlWebId}/complete`, {
      method: 'POST',
      token: tokenA,
      body: {
        sessionId: startA.data.sessionId,
        answers: buildSubmittedAnswers(startA.data.questions, 8, {
          correctElapsedMs: 900,
          wrongElapsedMs: 1800,
          timeoutIndices: [9],
        }),
      },
    });
    assert.equal(completeA.status, 201);
    assert.equal(completeA.data.result.score, 800);
    assert.equal(completeA.data.challenge.status, 'pending');
    assert.equal(completeA.data.challenge.creatorCompleted, true);
    assert.equal(completeA.data.challenge.creatorSummary?.finalScore, 800);
    assert.equal(completeA.data.challenge.questionComparison, null);

    // Duplicate submission by Player A must be rejected with 409
    const dupCompleteA = await apiJson(
      baseUrl,
      `/api/challenges/${chlWebId}/complete`,
      {
        method: 'POST',
        token: tokenA,
        body: {
          sessionId: startA.data.sessionId,
          answers: buildSubmittedAnswers(startA.data.questions, 10),
        },
      },
    );
    assert.equal(dupCompleteA.status, 409);

    // Player B accepts challenge; Player A's score MUST STILL BE HIDDEN from Player B!
    const acceptB = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlWebId}/accept`,
      { method: 'POST', token: tokenB },
    );
    assert.equal(acceptB.status, 200);
    assert.equal(acceptB.data.challenge.status, 'accepted');
    assert.equal(acceptB.data.challenge.creatorCompleted, true);
    assert.equal(acceptB.data.challenge.creatorSummary, null);
    assert.equal(acceptB.data.challenge.questionComparison, null);
    assert.equal(acceptB.data.challenge.canPlay, true);

    // Third player (Player C) is now completely locked out (403 on view, accept, start)
    assert.equal(
      (await apiJson(baseUrl, `/api/challenges/${chlWebId}`, { token: tokenC })).status,
      403,
    );
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${chlWebId}/accept`, {
          method: 'POST',
          token: tokenC,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${chlWebId}/start`, {
          method: 'POST',
          token: tokenC,
        })
      ).status,
      403,
    );

    // Player B starts turn: receives EXACT same 10 questions, order, and A/B/C option placements
    const startB = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${chlWebId}/start`, {
      method: 'POST',
      token: tokenB,
    });
    assert.equal(startB.status, 201);
    assert.deepEqual(
      startB.data.questions.map((q) => ({
        id: q.id,
        options: q.options.map((o) => ({
          label: o.label,
          text: o.text,
          originalIndex: o.originalIndex,
        })),
      })),
      startA.data.questions.map((q) => ({
        id: q.id,
        options: q.options.map((o) => ({
          label: o.label,
          text: o.text,
          originalIndex: o.originalIndex,
        })),
      })),
      'Both players must receive identical questions, order, and A/B/C option texts',
    );

    // Player A cannot complete using Player B's sessionId (404 session ownership check)
    const crossSubmit = await apiJson(
      baseUrl,
      `/api/challenges/${chlWebId}/complete`,
      {
        method: 'POST',
        token: tokenA,
        body: {
          sessionId: startB.data.sessionId,
          answers: buildSubmittedAnswers(startB.data.questions, 0),
        },
      },
    );
    assert.equal(crossSubmit.status, 404);

    // Player B completes turn with 6/10 = 600 pts -> Creator wins!
    const completeB = await apiJson<{
      result: RoundResult;
      player: PlayerProfile;
      challenge: ChallengeDetail;
    }>(baseUrl, `/api/challenges/${chlWebId}/complete`, {
      method: 'POST',
      token: tokenB,
      body: {
        sessionId: startB.data.sessionId,
        answers: buildSubmittedAnswers(startB.data.questions, 6, {
          correctElapsedMs: 1400,
          wrongElapsedMs: 2400,
        }),
      },
    });
    assert.equal(completeB.status, 201);
    assert.equal(completeB.data.challenge.status, 'completed');
    assert.equal(completeB.data.challenge.winner, 'creator');
    assert.equal(completeB.data.challenge.creatorSummary?.finalScore, 800);
    assert.equal(completeB.data.challenge.opponentSummary?.finalScore, 600);
    assert.equal(completeB.data.challenge.questionComparison?.length, 10);
    assert.equal(
      completeB.data.challenge.questionComparison?.[9]?.creatorAnswer.outcome,
      'timeout',
    );

    // Check Profile Game History & Challenges Hub for both players
    const histA = await apiJson<{ games: PersistedGameSummary[] }>(
      baseUrl,
      '/api/player/history',
      { token: tokenA },
    );
    const histB = await apiJson<{ games: PersistedGameSummary[] }>(
      baseUrl,
      '/api/player/history',
      { token: tokenB },
    );
    assert.equal(histA.data.games[0]?.finalScore, 800);
    assert.equal(histB.data.games[0]?.finalScore, 600);

    const listA = await apiJson<{ challenges: ChallengeSummary[] }>(
      baseUrl,
      '/api/challenges',
      { token: tokenA },
    );
    const listB = await apiJson<{ challenges: ChallengeSummary[] }>(
      baseUrl,
      '/api/challenges',
      { token: tokenB },
    );
    assert.ok(listA.data.challenges.some((c) => c.id === chlWebId && c.winner === 'creator'));
    assert.ok(listB.data.challenges.some((c) => c.id === chlWebId && c.winner === 'creator'));

    // -----------------------------------------------------------------------
    // 3. Opponent Wins + Tie Outcome (Same Score, Different Timing) + Finish-Order Independence
    // -----------------------------------------------------------------------
    clearRateLimitersForTests();
    console.log('3. Testing opponent win, tie outcome, and opponent-finishes-first order...');
    const chlOppWin = (
      await apiJson<{ challenge: ChallengeDetail }>(baseUrl, '/api/challenges', {
        method: 'POST',
        token: tokenA,
      })
    ).data.challenge.id;

    // Opponent B accepts and finishes FIRST (900 pts), then Creator A finishes SECOND (500 pts)
    await apiJson(baseUrl, `/api/challenges/${chlOppWin}/accept`, {
      method: 'POST',
      token: tokenB,
    });
    const oppStartFirst = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${chlOppWin}/start`, {
      method: 'POST',
      token: tokenB,
    });
    const oppFinishFirst = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlOppWin}/complete`,
      {
        method: 'POST',
        token: tokenB,
        body: {
          sessionId: oppStartFirst.data.sessionId,
          answers: buildSubmittedAnswers(oppStartFirst.data.questions, 9),
        },
      },
    );
    assert.equal(oppFinishFirst.status, 201);
    assert.equal(oppFinishFirst.data.challenge.status, 'accepted');
    assert.equal(oppFinishFirst.data.challenge.opponentCompleted, true);
    assert.equal(oppFinishFirst.data.challenge.creatorCompleted, false);

    // Creator cannot peek at Opponent B's score before playing
    const creatorPeek = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlOppWin}`,
      { token: tokenA },
    );
    assert.equal(creatorPeek.data.challenge.opponentSummary, null);

    const creatorStartSecond = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${chlOppWin}/start`, {
      method: 'POST',
      token: tokenA,
    });
    const creatorFinishSecond = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlOppWin}/complete`,
      {
        method: 'POST',
        token: tokenA,
        body: {
          sessionId: creatorStartSecond.data.sessionId,
          answers: buildSubmittedAnswers(creatorStartSecond.data.questions, 5),
        },
      },
    );
    assert.equal(creatorFinishSecond.status, 201);
    assert.equal(creatorFinishSecond.data.challenge.status, 'completed');
    assert.equal(creatorFinishSecond.data.challenge.winner, 'opponent');

    // Exact Tie (700 vs 700 even with different response speeds)
    const chlTie = (
      await apiJson<{ challenge: ChallengeDetail }>(baseUrl, '/api/challenges', {
        method: 'POST',
        token: tokenA,
      })
    ).data.challenge.id;
    await apiJson(baseUrl, `/api/challenges/${chlTie}/accept`, {
      method: 'POST',
      token: tokenB,
    });
    const tieStartA = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${chlTie}/start`, {
      method: 'POST',
      token: tokenA,
    });
    const tieStartB = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${chlTie}/start`, {
      method: 'POST',
      token: tokenB,
    });

    // Simultaneous completion requests via Promise.all
    const [simA, simB] = await Promise.all([
      apiJson<{ challenge: ChallengeDetail }>(
        baseUrl,
        `/api/challenges/${chlTie}/complete`,
        {
          method: 'POST',
          token: tokenA,
          body: {
            sessionId: tieStartA.data.sessionId,
            answers: buildSubmittedAnswers(tieStartA.data.questions, 7, {
              correctElapsedMs: 800,
            }),
          },
        },
      ),
      apiJson<{ challenge: ChallengeDetail }>(
        baseUrl,
        `/api/challenges/${chlTie}/complete`,
        {
          method: 'POST',
          token: tokenB,
          body: {
            sessionId: tieStartB.data.sessionId,
            answers: buildSubmittedAnswers(tieStartB.data.questions, 7, {
              correctElapsedMs: 2500,
            }),
          },
        },
      ),
    ]);
    assert.equal(simA.status, 201);
    assert.equal(simB.status, 201);

    const tieFinal = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlTie}`,
      { token: tokenA },
    );
    assert.equal(tieFinal.data.challenge.status, 'completed');
    assert.equal(tieFinal.data.challenge.winner, 'tie');
    assert.equal(tieFinal.data.challenge.creatorSummary?.finalScore, 700);
    assert.equal(tieFinal.data.challenge.opponentSummary?.finalScore, 700);

    // -----------------------------------------------------------------------
    // 4. Web Challenge Decline Flow & Post-Decline Transition Guards
    // -----------------------------------------------------------------------
    clearRateLimitersForTests();
    console.log('4. Testing web challenge decline flow and post-decline guards...');
    const createdForDecline = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      '/api/challenges',
      { method: 'POST', token: tokenA },
    );
    assert.equal(createdForDecline.status, 201);
    const declineChallengeId = createdForDecline.data.challenge.id;

    // Creator cannot decline their own challenge (403)
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${declineChallengeId}/decline`, {
          method: 'POST',
          token: tokenA,
        })
      ).status,
      403,
    );

    // Prospective opponent (Player B) declines challenge via web API
    const declineB = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${declineChallengeId}/decline`,
      { method: 'POST', token: tokenB },
    );
    assert.equal(declineB.status, 200);
    assert.equal(declineB.data.challenge.status, 'declined');
    assert.equal(declineB.data.challenge.canAccept, false);
    assert.equal(declineB.data.challenge.canPlay, false);
    assert.ok(declineB.data.challenge.declinedAt);

    // Once declined, accept / start / second decline fail cleanly (409)
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${declineChallengeId}/accept`, {
          method: 'POST',
          token: tokenB,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${declineChallengeId}/start`, {
          method: 'POST',
          token: tokenA,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${declineChallengeId}/decline`, {
          method: 'POST',
          token: tokenC,
        })
      ).status,
      409,
    );

    // -----------------------------------------------------------------------
    // 5. Critical Edge Cases: Abandoned Mid-Turn After Solo Cleanup & Expired Challenge
    // -----------------------------------------------------------------------
    clearRateLimitersForTests();
    console.log('5. Testing abandoned-turn lock persistence across solo cleanup & 7-day expiry...');
    const chlAbandon = (
      await apiJson<{ challenge: ChallengeDetail }>(baseUrl, '/api/challenges', {
        method: 'POST',
        token: tokenA,
      })
    ).data.challenge.id;
    await apiJson(baseUrl, `/api/challenges/${chlAbandon}/accept`, {
      method: 'POST',
      token: tokenB,
    });
    const abandonStart = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${chlAbandon}/start`, {
      method: 'POST',
      token: tokenA,
    });
    assert.equal(abandonStart.status, 201);

    // Simulate >15 min passing on active_game_sessions and Player C starting a solo round
    const db = getDb();
    const pastExpiry = new Date(Date.now() - 1000 * 60 * 20).toISOString();
    db.prepare(`UPDATE active_game_sessions SET expires_at = ? WHERE id = ?`).run(
      pastExpiry,
      abandonStart.data.sessionId,
    );

    // Player C starts a solo game (triggers createActiveGameSession cleanup!)
    const soloC = await apiJson(baseUrl, '/api/games/start', {
      method: 'POST',
      token: tokenC,
      body: { seenQuestionIds: [] },
    });
    assert.equal(soloC.status, 201);

    // CRITICAL REGRESSION CHECK:
    // Challenge session lock MUST STILL EXIST -> Player A cannot restart or submit expired session
    const afterCleanupDetail = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlAbandon}`,
      { token: tokenA },
    );
    assert.equal(afterCleanupDetail.data.challenge.viewerStarted, true);
    assert.equal(afterCleanupDetail.data.challenge.canPlay, false);
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${chlAbandon}/start`, {
          method: 'POST',
          token: tokenA,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${chlAbandon}/complete`, {
          method: 'POST',
          token: tokenA,
          body: {
            sessionId: abandonStart.data.sessionId,
            answers: buildSubmittedAnswers(abandonStart.data.questions, 10),
          },
        })
      ).status,
      410,
    );

    // Expired Challenge edge case: challenge started while valid, then challenge expires before /complete
    const chlExpire = createChallenge({
      creatorPlayerId: playerA.id,
      presentedQuestions: selectRoundQuestions(
        getActiveQuestionPool(SUI_QUESTION_BANK),
        10,
      ),
      questionBankVersion: 'audit-v1',
      expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
    }).id;

    const expireStart = await apiJson<{
      sessionId: string;
      questions: PresentedQuestion[];
    }>(baseUrl, `/api/challenges/${chlExpire}/start`, {
      method: 'POST',
      token: tokenA,
    });
    assert.equal(expireStart.status, 201);

    // Move challenge expires_at into the past
    db.prepare(`UPDATE challenges SET expires_at = ? WHERE id = ?`).run(
      pastExpiry,
      chlExpire,
    );

    // Complete must return 410, accept/start must return 410, GET detail reflects expired
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${chlExpire}/complete`, {
          method: 'POST',
          token: tokenA,
          body: {
            sessionId: expireStart.data.sessionId,
            answers: buildSubmittedAnswers(expireStart.data.questions, 10),
          },
        })
      ).status,
      410,
    );
    assert.equal(
      (
        await apiJson(baseUrl, `/api/challenges/${chlExpire}/accept`, {
          method: 'POST',
          token: tokenB,
        })
      ).status,
      410,
    );
    const expiredDetail = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlExpire}`,
      { token: tokenA },
    );
    assert.equal(expiredDetail.data.challenge.status, 'expired');

    // -----------------------------------------------------------------------
    // 6. Restart Persistence & Leaderboard Integrity Check
    // -----------------------------------------------------------------------
    console.log('6. Verifying completed challenge comparison and leaderboard persist across DB restart...');
    resetDbForTests();
    const persistedAfterRestart = await apiJson<{ challenge: ChallengeDetail }>(
      baseUrl,
      `/api/challenges/${chlWebId}`,
      { token: tokenA },
    );
    assert.equal(persistedAfterRestart.status, 200);
    assert.equal(persistedAfterRestart.data.challenge.status, 'completed');
    assert.equal(persistedAfterRestart.data.challenge.winner, 'creator');
    assert.equal(persistedAfterRestart.data.challenge.questionComparison?.length, 10);

    const lb = getLeaderboard({ scope: 'all_time', currentPlayerId: playerA.id });
    assert.equal(lb.totalRankedPlayers, 2); // Player A (800+500+700=2000) & Player B (600+900+700=2200)
    assert.equal(lb.entries[0]?.playerId, playerB.id);
    assert.equal(lb.entries[0]?.totalPoints, 2200);
    assert.equal(lb.entries[1]?.playerId, playerA.id);
    assert.equal(lb.entries[1]?.totalPoints, 2000);

    console.log('ALL HEAD-TO-HEAD CHALLENGE READINESS CHECKS PASSED!');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    resetDbForTests();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

void main();
