import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AnswerOutcome,
  AnswerRecord,
  AvatarPresetId,
  ChallengeAttemptSummary,
  ChallengeDetail,
  ChallengeQuestionComparison,
  ChallengeStatus,
  ChallengeSummary,
  GameRecordOrigin,
  InvitePreview,
  LeaderboardEntry,
  LeaderboardResponse,
  LeaderboardScope,
  OptionLabel,
  PerformanceLabel,
  PersistedGameDetail,
  PersistedGameSummary,
  PlayerInviteSummary,
  PlayerProfile,
  PlayerStats,
  PresentedQuestion,
  PublicPlayerIdentity,
  RoundResult,
  ScoreVerificationStatus,
  UtcWeekWindow,
} from '../src/types/game.ts';

export const ALLOWED_AVATAR_PRESETS: readonly AvatarPresetId[] = [
  'discord',
  'sui_droplet',
  'mysticeti_wave',
  'move_spark',
  'validator_node',
  'deepbook_pulse',
];

export const LEADERBOARD_TIE_BREAK_RULE =
  'Ranked by Total Eligible Points (highest first), then Average Score, then Best Score, then earliest first verified completion.';

export interface DiscordUserIdentity {
  discordUserId: string;
  username: string;
  globalName: string | null;
  avatarHash: string | null;
}

export interface ActiveGameSessionRow {
  id: string;
  playerId: string;
  challengeId: string | null;
  questionIds: string[];
  presentedQuestions: PresentedQuestion[];
  questionBankVersion: string;
  startedAt: string;
  expiresAt: string;
  completed: boolean;
}

interface PlayerRow {
  id: string;
  discord_user_id: string;
  discord_username: string;
  discord_global_name: string | null;
  discord_avatar_hash: string | null;
  discord_avatar_url: string | null;
  custom_display_name: string | null;
  custom_avatar_preset: string;
  discord_server_verified: number;
  created_at: string;
  last_login_at: string;
}

interface GameStatsRow {
  total_games: number;
  total_points: number | null;
  total_correct: number | null;
  total_questions: number | null;
  highest_score: number | null;
  average_score: number | null;
  verified_games: number | null;
  verified_total_points: number | null;
  migrated_games: number | null;
}

interface GameSessionRow {
  id: string;
  player_id: string;
  client_record_id: string | null;
  challenge_id: string | null;
  started_at: string;
  completed_at: string;
  final_score: number;
  total_questions: number;
  correct_answers: number;
  incorrect_answers: number;
  unanswered_questions: number;
  accuracy_percent: number;
  average_response_ms: number;
  total_time_ms: number;
  performance_label: string;
  question_ids_json: string;
  selected_answers_json: string;
  correct_answers_json: string;
  records_json: string;
  question_bank_version: string;
  record_origin: string;
  verification_status: string;
}

interface LeaderboardQueryRow {
  player_id: string;
  discord_username: string;
  discord_global_name: string | null;
  discord_avatar_url: string | null;
  custom_display_name: string | null;
  custom_avatar_preset: string;
  total_points: number;
  completed_games: number;
  exact_average_score: number;
  best_score: number;
  total_correct: number;
  total_questions: number;
  first_completed_at: string;
}

interface ChallengeRow {
  id: string;
  creator_player_id: string;
  opponent_player_id: string | null;
  target_player_id: string | null;
  source: string;
  question_ids_json: string;
  presented_questions_json: string;
  question_bank_version: string;
  status: string;
  created_at: string;
  accepted_at: string | null;
  declined_at: string | null;
  completed_at: string | null;
  expires_at: string;
}

interface ChallengeAttemptRow {
  id: string;
  challenge_id: string;
  player_id: string;
  session_id: string;
  final_score: number;
  correct_answers: number;
  incorrect_answers: number;
  unanswered_questions: number;
  accuracy_percent: number;
  average_response_ms: number;
  total_time_ms: number;
  performance_label: string;
  selected_answers_json: string;
  records_json: string;
  started_at: string;
  completed_at: string;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const OAUTH_STATE_TTL_MS = 1000 * 60 * 10; // 10 minutes
const EXCHANGE_CODE_TTL_MS = 1000 * 60 * 2; // 2 minutes
const CHALLENGE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

export function getDatabasePath(): string {
  const configured = process.env.DATABASE_PATH?.trim();
  return path.resolve(configured || './data/sui_quickfire.db');
}

export function getDb(): DatabaseSync {
  const resolvedPath = getDatabasePath();
  if (dbInstance && dbInstancePath === resolvedPath) {
    return dbInstance;
  }

  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close error on re-init
    }
  }

  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);

  dbInstance = db;
  dbInstancePath = resolvedPath;
  return db;
}

export function resetDbForTests(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close error
    }
    dbInstance = null;
    dbInstancePath = null;
  }
}

function getColumnNames(db: DatabaseSync, tableName: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{
    name: string;
  }>;
  return new Set(rows.map((r) => r.name));
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      discord_user_id TEXT NOT NULL UNIQUE,
      discord_username TEXT NOT NULL,
      discord_global_name TEXT,
      discord_avatar_hash TEXT,
      discord_avatar_url TEXT,
      custom_display_name TEXT,
      custom_avatar_preset TEXT NOT NULL DEFAULT 'discord',
      discord_server_verified INTEGER NOT NULL DEFAULT 0,
      discord_server_checked_at TEXT,
      created_at TEXT NOT NULL,
      last_login_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_players_discord_id
      ON players(discord_user_id);

    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_auth_sessions_player
      ON auth_sessions(player_id);

    CREATE TABLE IF NOT EXISTS oauth_states (
      state_hash TEXT PRIMARY KEY,
      redirect_uri TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_exchange_codes (
      code_hash TEXT PRIMARY KEY,
      session_token TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS active_game_sessions (
      id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      challenge_id TEXT,
      question_ids_json TEXT NOT NULL,
      presented_questions_json TEXT NOT NULL,
      question_bank_version TEXT NOT NULL,
      started_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_active_games_player
      ON active_game_sessions(player_id, completed);

    CREATE TABLE IF NOT EXISTS game_sessions (
      id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      client_record_id TEXT,
      challenge_id TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      final_score INTEGER NOT NULL,
      total_questions INTEGER NOT NULL,
      correct_answers INTEGER NOT NULL,
      incorrect_answers INTEGER NOT NULL,
      unanswered_questions INTEGER NOT NULL,
      accuracy_percent INTEGER NOT NULL,
      average_response_ms INTEGER NOT NULL,
      total_time_ms INTEGER NOT NULL,
      performance_label TEXT NOT NULL,
      question_ids_json TEXT NOT NULL,
      selected_answers_json TEXT NOT NULL,
      correct_answers_json TEXT NOT NULL,
      records_json TEXT NOT NULL,
      question_bank_version TEXT NOT NULL,
      record_origin TEXT NOT NULL CHECK(record_origin IN ('authenticated', 'migrated_guest')),
      verification_status TEXT NOT NULL CHECK(verification_status IN ('verified_server', 'unverified_migrated')),
      season_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_game_sessions_player_completed
      ON game_sessions(player_id, completed_at DESC);

    CREATE INDEX IF NOT EXISTS idx_game_sessions_verified_completed
      ON game_sessions(record_origin, verification_status, completed_at DESC);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_game_sessions_dedup_migration
      ON game_sessions(player_id, client_record_id)
      WHERE client_record_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS guild_verifications (
      id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      guild_id TEXT NOT NULL,
      is_member INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT NOT NULL,
      verification_source TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS challenges (
      id TEXT PRIMARY KEY,
      creator_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      opponent_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
      question_ids_json TEXT NOT NULL,
      presented_questions_json TEXT NOT NULL DEFAULT '[]',
      question_bank_version TEXT NOT NULL DEFAULT 'v3.0-310q',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      accepted_at TEXT,
      completed_at TEXT,
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_challenges_creator
      ON challenges(creator_player_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_challenges_opponent
      ON challenges(opponent_player_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS challenge_attempts (
      id TEXT PRIMARY KEY,
      challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      final_score INTEGER NOT NULL,
      correct_answers INTEGER NOT NULL,
      incorrect_answers INTEGER NOT NULL,
      unanswered_questions INTEGER NOT NULL,
      accuracy_percent INTEGER NOT NULL,
      average_response_ms INTEGER NOT NULL,
      total_time_ms INTEGER NOT NULL,
      performance_label TEXT NOT NULL,
      selected_answers_json TEXT NOT NULL,
      records_json TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      UNIQUE(challenge_id, player_id)
    );

    CREATE INDEX IF NOT EXISTS idx_challenge_attempts_challenge
      ON challenge_attempts(challenge_id);

    CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY,
      inviter_player_id TEXT NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_invites_inviter
      ON invites(inviter_player_id);

    CREATE TABLE IF NOT EXISTS invite_attributions (
      id TEXT PRIMARY KEY,
      invite_code TEXT NOT NULL REFERENCES invites(code) ON DELETE CASCADE,
      inviter_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      invited_player_id TEXT NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
      attributed_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_invite_attributions_inviter
      ON invite_attributions(inviter_player_id, attributed_at DESC);
  `);

  // Non-destructive column migrations for existing Phase 3 SQLite databases
  const activeCols = getColumnNames(db, 'active_game_sessions');
  if (!activeCols.has('challenge_id')) {
    db.exec('ALTER TABLE active_game_sessions ADD COLUMN challenge_id TEXT;');
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_active_games_challenge_player
      ON active_game_sessions(challenge_id, player_id)
      WHERE challenge_id IS NOT NULL;
  `);

  const gameCols = getColumnNames(db, 'game_sessions');
  if (!gameCols.has('challenge_id')) {
    db.exec('ALTER TABLE game_sessions ADD COLUMN challenge_id TEXT;');
  }

  const challengeCols = getColumnNames(db, 'challenges');
  if (!challengeCols.has('presented_questions_json')) {
    db.exec(
      "ALTER TABLE challenges ADD COLUMN presented_questions_json TEXT NOT NULL DEFAULT '[]';",
    );
  }
  if (!challengeCols.has('question_bank_version')) {
    db.exec(
      "ALTER TABLE challenges ADD COLUMN question_bank_version TEXT NOT NULL DEFAULT 'v3.0-310q';",
    );
  }
  if (!challengeCols.has('accepted_at')) {
    db.exec('ALTER TABLE challenges ADD COLUMN accepted_at TEXT;');
  }
  if (!challengeCols.has('completed_at')) {
    db.exec('ALTER TABLE challenges ADD COLUMN completed_at TEXT;');
  }
  if (!challengeCols.has('target_player_id')) {
    db.exec('ALTER TABLE challenges ADD COLUMN target_player_id TEXT;');
  }
  if (!challengeCols.has('source')) {
    db.exec(
      "ALTER TABLE challenges ADD COLUMN source TEXT NOT NULL DEFAULT 'web';",
    );
  }
  if (!challengeCols.has('declined_at')) {
    db.exec('ALTER TABLE challenges ADD COLUMN declined_at TEXT;');
  }
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function buildDiscordAvatarUrl(
  discordUserId: string,
  avatarHash: string | null,
): string | null {
  if (!avatarHash) return null;
  const ext = avatarHash.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${encodeURIComponent(discordUserId)}/${encodeURIComponent(avatarHash)}.${ext}?size=256`;
}

function toPublicPlayerIdentity(row: {
  id: string;
  discord_username: string;
  discord_global_name: string | null;
  discord_avatar_url: string | null;
  custom_display_name: string | null;
  custom_avatar_preset: string;
}): PublicPlayerIdentity {
  const discordDisplayName =
    row.discord_global_name?.trim() || row.discord_username;
  const effectiveDisplayName =
    row.custom_display_name?.trim() || discordDisplayName;
  const preset = ALLOWED_AVATAR_PRESETS.includes(
    row.custom_avatar_preset as AvatarPresetId,
  )
    ? (row.custom_avatar_preset as AvatarPresetId)
    : 'discord';

  return {
    playerId: row.id,
    discordUsername: row.discord_username,
    discordDisplayName,
    effectiveDisplayName,
    discordAvatarUrl: row.discord_avatar_url,
    customAvatarPreset: preset,
  };
}

/**
 * Computes the active UTC ISO week window: Monday 00:00:00.000Z (inclusive)
 * through next Monday 00:00:00.000Z (exclusive).
 */
export function getUtcWeekWindow(referenceDate: Date = new Date()): UtcWeekWindow {
  const utcDay = referenceDate.getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = utcDay === 0 ? 6 : utcDay - 1;
  const startMs = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate() - daysSinceMonday,
    0,
    0,
    0,
    0,
  );
  const endMs = startMs + 7 * 24 * 60 * 60 * 1000;
  const startDate = new Date(startMs);
  const inclusiveEndDate = new Date(endMs - 1);

  const fmt = (d: Date) =>
    d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });

  return {
    startIso: startDate.toISOString(),
    endIso: new Date(endMs).toISOString(),
    label: `${fmt(startDate)} – ${fmt(inclusiveEndDate)} (UTC)`,
  };
}

function queryRankedLeaderboardRows(
  db: DatabaseSync,
  scope: LeaderboardScope,
  weekWindow: UtcWeekWindow,
): LeaderboardQueryRow[] {
  const whereWeekly =
    scope === 'weekly'
      ? 'AND gs.completed_at >= ? AND gs.completed_at < ?'
      : '';

  const sql = `
    SELECT
      p.id AS player_id,
      p.discord_username,
      p.discord_global_name,
      p.discord_avatar_url,
      p.custom_display_name,
      p.custom_avatar_preset,
      SUM(gs.final_score) AS total_points,
      COUNT(*) AS completed_games,
      AVG(gs.final_score) AS exact_average_score,
      MAX(gs.final_score) AS best_score,
      SUM(gs.correct_answers) AS total_correct,
      SUM(gs.total_questions) AS total_questions,
      MIN(gs.completed_at) AS first_completed_at
    FROM game_sessions gs
    INNER JOIN players p ON p.id = gs.player_id
    WHERE gs.record_origin = 'authenticated'
      AND gs.verification_status = 'verified_server'
      ${whereWeekly}
    GROUP BY p.id
    ORDER BY
      total_points DESC,
      exact_average_score DESC,
      best_score DESC,
      first_completed_at ASC,
      p.id ASC
  `;

  if (scope === 'weekly') {
    return db
      .prepare(sql)
      .all(weekWindow.startIso, weekWindow.endIso) as unknown as LeaderboardQueryRow[];
  }

  return db.prepare(sql).all() as unknown as LeaderboardQueryRow[];
}

function mapLeaderboardRows(
  rows: LeaderboardQueryRow[],
  currentPlayerId: string | null,
): LeaderboardEntry[] {
  return rows.map((row, idx) => {
    const identity = toPublicPlayerIdentity({
      id: row.player_id,
      discord_username: row.discord_username,
      discord_global_name: row.discord_global_name,
      discord_avatar_url: row.discord_avatar_url,
      custom_display_name: row.custom_display_name,
      custom_avatar_preset: row.custom_avatar_preset,
    });
    const totalCorrect = Number(row.total_correct ?? 0);
    const totalQuestions = Number(row.total_questions ?? 0);
    const overallAccuracy =
      totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

    return {
      rank: idx + 1,
      playerId: row.player_id,
      discordUsername: identity.discordUsername,
      discordDisplayName: identity.discordDisplayName,
      effectiveDisplayName: identity.effectiveDisplayName,
      discordAvatarUrl: identity.discordAvatarUrl,
      customAvatarPreset: identity.customAvatarPreset,
      totalPoints: Number(row.total_points ?? 0),
      completedGames: Number(row.completed_games ?? 0),
      averageScore: Math.round(Number(row.exact_average_score ?? 0)),
      bestScore: Number(row.best_score ?? 0),
      overallAccuracy,
      isCurrentPlayer: Boolean(currentPlayerId && row.player_id === currentPlayerId),
    };
  });
}

export function getLeaderboard(options?: {
  scope?: LeaderboardScope;
  currentPlayerId?: string | null;
  limit?: number;
  referenceDate?: Date;
}): LeaderboardResponse {
  const db = getDb();
  const scope: LeaderboardScope =
    options?.scope === 'weekly' ? 'weekly' : 'all_time';
  const currentPlayerId = options?.currentPlayerId ?? null;
  const safeLimit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 50)));
  const weekWindow = getUtcWeekWindow(options?.referenceDate ?? new Date());

  const rawRows = queryRankedLeaderboardRows(db, scope, weekWindow);
  const allEntries = mapLeaderboardRows(rawRows, currentPlayerId);
  const myEntry = currentPlayerId
    ? allEntries.find((entry) => entry.playerId === currentPlayerId) ?? null
    : null;

  return {
    scope,
    weekWindow,
    tieBreakRule: LEADERBOARD_TIE_BREAK_RULE,
    totalRankedPlayers: allEntries.length,
    entries: allEntries.slice(0, safeLimit),
    myEntry,
  };
}

export function upsertDiscordPlayer(identity: DiscordUserIdentity): PlayerProfile {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const avatarUrl = buildDiscordAvatarUrl(
    identity.discordUserId,
    identity.avatarHash,
  );

  const existing = db
    .prepare('SELECT id FROM players WHERE discord_user_id = ?')
    .get(identity.discordUserId) as { id: string } | undefined;

  let playerId: string;

  if (existing) {
    playerId = existing.id;
    db.prepare(
      `UPDATE players
       SET discord_username = ?,
           discord_global_name = ?,
           discord_avatar_hash = ?,
           discord_avatar_url = ?,
           last_login_at = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      identity.username,
      identity.globalName,
      identity.avatarHash,
      avatarUrl,
      nowIso,
      nowIso,
      playerId,
    );
  } else {
    playerId = `sqp_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO players (
        id,
        discord_user_id,
        discord_username,
        discord_global_name,
        discord_avatar_hash,
        discord_avatar_url,
        custom_display_name,
        custom_avatar_preset,
        discord_server_verified,
        created_at,
        last_login_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, 'discord', 0, ?, ?, ?)`,
    ).run(
      playerId,
      identity.discordUserId,
      identity.username,
      identity.globalName,
      identity.avatarHash,
      avatarUrl,
      nowIso,
      nowIso,
      nowIso,
    );
  }

  const profile = getPlayerProfile(playerId);
  if (!profile) {
    throw new Error('Failed to load player profile after upsert.');
  }
  return profile;
}

export function getPlayerProfile(
  playerId: string,
  referenceDate: Date = new Date(),
): PlayerProfile | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, discord_user_id, discord_username, discord_global_name,
              discord_avatar_hash, discord_avatar_url, custom_display_name,
              custom_avatar_preset, discord_server_verified, created_at, last_login_at
       FROM players
       WHERE id = ?`,
    )
    .get(playerId) as PlayerRow | undefined;

  if (!row) return null;

  const statsRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total_games,
         SUM(final_score) AS total_points,
         SUM(correct_answers) AS total_correct,
         SUM(total_questions) AS total_questions,
         MAX(final_score) AS highest_score,
         AVG(final_score) AS average_score,
         SUM(CASE WHEN record_origin = 'authenticated' AND verification_status = 'verified_server' THEN 1 ELSE 0 END) AS verified_games,
         SUM(CASE WHEN record_origin = 'authenticated' AND verification_status = 'verified_server' THEN final_score ELSE 0 END) AS verified_total_points,
         SUM(CASE WHEN record_origin = 'migrated_guest' THEN 1 ELSE 0 END) AS migrated_games
       FROM game_sessions
       WHERE player_id = ?`,
    )
    .get(playerId) as GameStatsRow | undefined;

  const weekWindow = getUtcWeekWindow(referenceDate);
  const globalRows = queryRankedLeaderboardRows(db, 'all_time', weekWindow);
  const weeklyRows = queryRankedLeaderboardRows(db, 'weekly', weekWindow);

  const globalIdx = globalRows.findIndex((r) => r.player_id === playerId);
  const weeklyIdx = weeklyRows.findIndex((r) => r.player_id === playerId);
  const weeklySelf = weeklyIdx >= 0 ? weeklyRows[weeklyIdx] : undefined;

  const totalGames = Number(statsRow?.total_games ?? 0);
  const totalPoints = Number(statsRow?.total_points ?? 0);
  const totalCorrect = Number(statsRow?.total_correct ?? 0);
  const totalQuestions = Number(statsRow?.total_questions ?? 0);
  const highestScore = Number(statsRow?.highest_score ?? 0);
  const averageScore =
    totalGames > 0 ? Math.round(Number(statsRow?.average_score ?? 0)) : 0;
  const overallAccuracy =
    totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

  const stats: PlayerStats = {
    totalGamesPlayed: totalGames,
    totalPoints,
    totalCorrectAnswers: totalCorrect,
    overallAccuracy,
    highestScore,
    averageScore,
    verifiedGamesPlayed: Number(statsRow?.verified_games ?? 0),
    verifiedTotalPoints: Number(statsRow?.verified_total_points ?? 0),
    migratedGamesPlayed: Number(statsRow?.migrated_games ?? 0),
    globalRank: globalIdx >= 0 ? globalIdx + 1 : null,
    globalTotalPlayers: globalRows.length,
    weeklyRank: weeklyIdx >= 0 ? weeklyIdx + 1 : null,
    weeklyTotalPlayers: weeklyRows.length,
    weeklyPoints: weeklySelf ? Number(weeklySelf.total_points ?? 0) : 0,
    weeklyGamesPlayed: weeklySelf ? Number(weeklySelf.completed_games ?? 0) : 0,
    weeklyAverageScore: weeklySelf
      ? Math.round(Number(weeklySelf.exact_average_score ?? 0))
      : 0,
    weeklyBestScore: weeklySelf ? Number(weeklySelf.best_score ?? 0) : 0,
  };

  const discordDisplayName =
    row.discord_global_name?.trim() || row.discord_username;
  const effectiveDisplayName =
    row.custom_display_name?.trim() || discordDisplayName;
  const preset = ALLOWED_AVATAR_PRESETS.includes(
    row.custom_avatar_preset as AvatarPresetId,
  )
    ? (row.custom_avatar_preset as AvatarPresetId)
    : 'discord';

  return {
    id: row.id,
    discordUserId: row.discord_user_id,
    discordUsername: row.discord_username,
    discordDisplayName,
    discordAvatarUrl: row.discord_avatar_url,
    customDisplayName: row.custom_display_name,
    customAvatarPreset: preset,
    effectiveDisplayName,
    discordServerVerified: row.discord_server_verified === 1,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    stats,
  };
}

export function updatePlayerCustomProfile(
  playerId: string,
  updates: {
    customDisplayName: string | null;
    customAvatarPreset: AvatarPresetId;
  },
): PlayerProfile | null {
  const db = getDb();
  const nowIso = new Date().toISOString();

  db.prepare(
    `UPDATE players
     SET custom_display_name = ?,
         custom_avatar_preset = ?,
         updated_at = ?
     WHERE id = ?`,
  ).run(
    updates.customDisplayName,
    updates.customAvatarPreset,
    nowIso,
    playerId,
  );

  return getPlayerProfile(playerId);
}

export function createOAuthState(redirectUri: string): string {
  const db = getDb();
  const now = Date.now();
  db.prepare('DELETE FROM oauth_states WHERE expires_at <= ?').run(now);

  const state = crypto.randomBytes(24).toString('base64url');
  db.prepare(
    `INSERT INTO oauth_states (state_hash, redirect_uri, created_at, expires_at)
     VALUES (?, ?, ?, ?)`,
  ).run(sha256(state), redirectUri, now, now + OAUTH_STATE_TTL_MS);

  return state;
}

export function consumeOAuthState(state: string): { redirectUri: string } | null {
  const db = getDb();
  const now = Date.now();
  const stateHash = sha256(state);
  const row = db
    .prepare(
      'SELECT redirect_uri, expires_at FROM oauth_states WHERE state_hash = ?',
    )
    .get(stateHash) as { redirect_uri: string; expires_at: number } | undefined;

  db.prepare('DELETE FROM oauth_states WHERE state_hash = ?').run(stateHash);

  if (!row || row.expires_at <= now) {
    return null;
  }
  return { redirectUri: row.redirect_uri };
}

export function createAuthSession(playerId: string): {
  token: string;
  expiresAt: number;
} {
  const db = getDb();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresAt = now + SESSION_TTL_MS;
  const token = crypto.randomBytes(32).toString('base64url');

  db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now);
  db.prepare(
    `INSERT INTO auth_sessions (token_hash, player_id, created_at, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(sha256(token), playerId, nowIso, expiresAt, nowIso);

  return { token, expiresAt };
}

export function getPlayerBySessionToken(token: string): PlayerProfile | null {
  if (!token) return null;
  const db = getDb();
  const now = Date.now();
  const tokenHash = sha256(token);

  const row = db
    .prepare(
      'SELECT player_id, expires_at FROM auth_sessions WHERE token_hash = ?',
    )
    .get(tokenHash) as { player_id: string; expires_at: number } | undefined;

  if (!row) return null;
  if (row.expires_at <= now) {
    db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  db.prepare('UPDATE auth_sessions SET last_seen_at = ? WHERE token_hash = ?').run(
    new Date(now).toISOString(),
    tokenHash,
  );

  return getPlayerProfile(row.player_id);
}

export function deleteAuthSession(token: string): void {
  if (!token) return;
  const db = getDb();
  db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(
    sha256(token),
  );
}

export function createOAuthExchangeCode(sessionToken: string): string {
  const db = getDb();
  const now = Date.now();
  db.prepare('DELETE FROM oauth_exchange_codes WHERE expires_at <= ?').run(now);

  const code = crypto.randomBytes(24).toString('base64url');
  db.prepare(
    `INSERT INTO oauth_exchange_codes (code_hash, session_token, expires_at)
     VALUES (?, ?, ?)`,
  ).run(sha256(code), sessionToken, now + EXCHANGE_CODE_TTL_MS);

  return code;
}

export function consumeOAuthExchangeCode(code: string): string | null {
  if (!code) return null;
  const db = getDb();
  const now = Date.now();
  const codeHash = sha256(code);

  const row = db
    .prepare(
      'SELECT session_token, expires_at FROM oauth_exchange_codes WHERE code_hash = ?',
    )
    .get(codeHash) as { session_token: string; expires_at: number } | undefined;

  db.prepare('DELETE FROM oauth_exchange_codes WHERE code_hash = ?').run(
    codeHash,
  );

  if (!row || row.expires_at <= now) {
    return null;
  }
  return row.session_token;
}

export function createActiveGameSession(params: {
  playerId: string;
  challengeId?: string | null;
  presentedQuestions: PresentedQuestion[];
  questionBankVersion: string;
}): ActiveGameSessionRow {
  const db = getDb();
  const id = `game_${crypto.randomUUID()}`;
  const now = Date.now();
  const startedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + 1000 * 60 * 15).toISOString();
  const questionIds = params.presentedQuestions.map((q) => q.id);
  const challengeId = params.challengeId ?? null;

  db.prepare(
    `DELETE FROM active_game_sessions
     WHERE challenge_id IS NULL AND completed = 0 AND expires_at <= ?`,
  ).run(startedAt);

  db.prepare(
    `INSERT INTO active_game_sessions (
      id, player_id, challenge_id, question_ids_json, presented_questions_json, question_bank_version, started_at, expires_at, completed
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run(
    id,
    params.playerId,
    challengeId,
    JSON.stringify(questionIds),
    JSON.stringify(params.presentedQuestions),
    params.questionBankVersion,
    startedAt,
    expiresAt,
  );

  return {
    id,
    playerId: params.playerId,
    challengeId,
    questionIds,
    presentedQuestions: params.presentedQuestions,
    questionBankVersion: params.questionBankVersion,
    startedAt,
    expiresAt,
    completed: false,
  };
}

export function getActiveGameSession(
  sessionId: string,
  playerId: string,
): ActiveGameSessionRow | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, player_id, challenge_id, question_ids_json, presented_questions_json, question_bank_version, started_at, expires_at, completed
       FROM active_game_sessions
       WHERE id = ? AND player_id = ?`,
    )
    .get(sessionId, playerId) as
    | {
        id: string;
        player_id: string;
        challenge_id: string | null;
        question_ids_json: string;
        presented_questions_json: string;
        question_bank_version: string;
        started_at: string;
        expires_at: string;
        completed: number;
      }
    | undefined;

  if (!row) return null;

  return {
    id: row.id,
    playerId: row.player_id,
    challengeId: row.challenge_id,
    questionIds: JSON.parse(row.question_ids_json) as string[],
    presentedQuestions: JSON.parse(
      row.presented_questions_json,
    ) as PresentedQuestion[],
    questionBankVersion: row.question_bank_version,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    completed: row.completed === 1,
  };
}

export function insertCompletedGameSession(params: {
  id: string;
  playerId: string;
  activeSessionId?: string;
  clientRecordId: string | null;
  challengeId?: string | null;
  startedAt: string;
  completedAt: string;
  finalScore: number;
  totalQuestions: number;
  correctAnswers: number;
  incorrectAnswers: number;
  unansweredQuestions: number;
  accuracyPercent: number;
  averageResponseMs: number;
  totalTimeMs: number;
  performanceLabel: PerformanceLabel;
  questionIds: string[];
  selectedAnswers: (OptionLabel | null)[];
  correctAnswersList: OptionLabel[];
  records: AnswerRecord[];
  questionBankVersion: string;
  recordOrigin: Exclude<GameRecordOrigin, 'guest'>;
  verificationStatus: Exclude<ScoreVerificationStatus, 'local_guest'>;
}): boolean {
  const db = getDb();
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (params.activeSessionId) {
      const updated = db
        .prepare(
          `UPDATE active_game_sessions
           SET completed = 1
           WHERE id = ? AND player_id = ? AND completed = 0`,
        )
        .run(params.activeSessionId, params.playerId);

      if (Number(updated.changes) === 0) {
        db.exec('ROLLBACK;');
        return false;
      }
    }

    const result = db
      .prepare(
        `INSERT OR IGNORE INTO game_sessions (
          id,
          player_id,
          client_record_id,
          challenge_id,
          started_at,
          completed_at,
          final_score,
          total_questions,
          correct_answers,
          incorrect_answers,
          unanswered_questions,
          accuracy_percent,
          average_response_ms,
          total_time_ms,
          performance_label,
          question_ids_json,
          selected_answers_json,
          correct_answers_json,
          records_json,
          question_bank_version,
          record_origin,
          verification_status,
          season_key,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        params.id,
        params.playerId,
        params.clientRecordId,
        params.challengeId ?? null,
        params.startedAt,
        params.completedAt,
        params.finalScore,
        params.totalQuestions,
        params.correctAnswers,
        params.incorrectAnswers,
        params.unansweredQuestions,
        params.accuracyPercent,
        params.averageResponseMs,
        params.totalTimeMs,
        params.performanceLabel,
        JSON.stringify(params.questionIds),
        JSON.stringify(params.selectedAnswers),
        JSON.stringify(params.correctAnswersList),
        JSON.stringify(params.records),
        params.questionBankVersion,
        params.recordOrigin,
        params.verificationStatus,
        nowIso,
      );

    db.exec('COMMIT;');
    return Number(result.changes) > 0;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}

export function listPlayerGames(
  playerId: string,
  limit = 50,
): PersistedGameSummary[] {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));

  const rows = db
    .prepare(
      `SELECT id, player_id, client_record_id, challenge_id, started_at, completed_at,
              final_score, total_questions, correct_answers, incorrect_answers,
              unanswered_questions, accuracy_percent, average_response_ms,
              total_time_ms, performance_label, question_bank_version,
              record_origin, verification_status
       FROM game_sessions
       WHERE player_id = ?
       ORDER BY completed_at DESC, created_at DESC
       LIMIT ?`,
    )
    .all(playerId, safeLimit) as unknown as GameSessionRow[];

  return rows.map((row) => ({
    id: row.id,
    playerId: row.player_id,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    finalScore: row.final_score,
    totalQuestions: row.total_questions,
    correctAnswers: row.correct_answers,
    incorrectAnswers: row.incorrect_answers,
    unansweredQuestions: row.unanswered_questions,
    accuracyPercent: row.accuracy_percent,
    averageResponseMs: row.average_response_ms,
    totalTimeMs: row.total_time_ms,
    performanceLabel: row.performance_label as PerformanceLabel,
    questionBankVersion: row.question_bank_version,
    recordOrigin: row.record_origin as GameRecordOrigin,
    verificationStatus: row.verification_status as ScoreVerificationStatus,
    clientRecordId: row.client_record_id,
    challengeId: row.challenge_id,
  }));
}

export function getPlayerGameDetail(
  gameId: string,
  playerId: string,
): PersistedGameDetail | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, player_id, client_record_id, challenge_id, started_at, completed_at,
              final_score, total_questions, correct_answers, incorrect_answers,
              unanswered_questions, accuracy_percent, average_response_ms,
              total_time_ms, performance_label, question_ids_json,
              selected_answers_json, correct_answers_json, records_json,
              question_bank_version, record_origin, verification_status
       FROM game_sessions
       WHERE id = ? AND player_id = ?`,
    )
    .get(gameId, playerId) as GameSessionRow | undefined;

  if (!row) return null;

  return {
    id: row.id,
    playerId: row.player_id,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    finalScore: row.final_score,
    totalQuestions: row.total_questions,
    correctAnswers: row.correct_answers,
    incorrectAnswers: row.incorrect_answers,
    unansweredQuestions: row.unanswered_questions,
    accuracyPercent: row.accuracy_percent,
    averageResponseMs: row.average_response_ms,
    totalTimeMs: row.total_time_ms,
    performanceLabel: row.performance_label as PerformanceLabel,
    questionBankVersion: row.question_bank_version,
    recordOrigin: row.record_origin as GameRecordOrigin,
    verificationStatus: row.verification_status as ScoreVerificationStatus,
    clientRecordId: row.client_record_id,
    challengeId: row.challenge_id,
    questionIds: JSON.parse(row.question_ids_json) as string[],
    selectedAnswers: JSON.parse(row.selected_answers_json) as (OptionLabel | null)[],
    correctAnswersList: JSON.parse(row.correct_answers_json) as OptionLabel[],
    records: JSON.parse(row.records_json) as AnswerRecord[],
  };
}

// ---------------------------------------------------------------------------
// Phase 4: Friend Challenges
// ---------------------------------------------------------------------------

function expireStaleChallenges(db: DatabaseSync, nowIso: string): void {
  db.prepare(
    `UPDATE challenges
     SET status = 'expired'
     WHERE status IN ('pending', 'accepted')
       AND expires_at <= ?`,
  ).run(nowIso);
}

function getPublicIdentityById(
  db: DatabaseSync,
  playerId: string,
): PublicPlayerIdentity | null {
  const row = db
    .prepare(
      `SELECT id, discord_username, discord_global_name, discord_avatar_url,
              custom_display_name, custom_avatar_preset
       FROM players
       WHERE id = ?`,
    )
    .get(playerId) as
    | {
        id: string;
        discord_username: string;
        discord_global_name: string | null;
        discord_avatar_url: string | null;
        custom_display_name: string | null;
        custom_avatar_preset: string;
      }
    | undefined;

  return row ? toPublicPlayerIdentity(row) : null;
}

function toChallengeAttemptSummary(
  row: ChallengeAttemptRow,
): ChallengeAttemptSummary {
  return {
    playerId: row.player_id,
    finalScore: row.final_score,
    correctAnswers: row.correct_answers,
    incorrectAnswers: row.incorrect_answers,
    unansweredQuestions: row.unanswered_questions,
    accuracyPercent: row.accuracy_percent,
    averageResponseMs: row.average_response_ms,
    totalTimeMs: row.total_time_ms,
    performanceLabel: row.performance_label as PerformanceLabel,
    completedAt: row.completed_at,
  };
}

function determineChallengeWinner(
  creatorAttempt: ChallengeAttemptRow | undefined,
  opponentAttempt: ChallengeAttemptRow | undefined,
): 'creator' | 'opponent' | 'tie' | null {
  if (!creatorAttempt || !opponentAttempt) return null;
  if (creatorAttempt.final_score > opponentAttempt.final_score) return 'creator';
  if (opponentAttempt.final_score > creatorAttempt.final_score) return 'opponent';
  return 'tie';
}

function buildQuestionComparison(
  presentedQuestions: PresentedQuestion[],
  creatorAttempt: ChallengeAttemptRow,
  opponentAttempt: ChallengeAttemptRow,
): ChallengeQuestionComparison[] {
  const creatorRecords = JSON.parse(creatorAttempt.records_json) as AnswerRecord[];
  const opponentRecords = JSON.parse(
    opponentAttempt.records_json,
  ) as AnswerRecord[];

  return presentedQuestions.map((pq, idx) => {
    const cRec = creatorRecords[idx];
    const oRec = opponentRecords[idx];

    return {
      index: idx,
      questionId: pq.id,
      questionText: cRec?.questionText ?? pq.question,
      category: cRec?.category ?? pq.category,
      difficulty: cRec?.difficulty ?? pq.difficulty,
      correctLabel: cRec?.correctLabel ?? oRec?.correctLabel ?? 'A',
      correctText: cRec?.correctText ?? oRec?.correctText ?? '',
      explanation: cRec?.explanation ?? oRec?.explanation ?? '',
      sourceUrl: cRec?.sourceUrl ?? oRec?.sourceUrl ?? 'https://docs.sui.io/',
      creatorAnswer: {
        selectedLabel: cRec?.selectedLabel ?? null,
        selectedText: cRec?.selectedText ?? null,
        outcome: (cRec?.outcome ?? 'timeout') as AnswerOutcome,
        pointsEarned: cRec?.pointsEarned ?? 0,
        responseTimeMs: cRec?.responseTimeMs ?? 5000,
      },
      opponentAnswer: {
        selectedLabel: oRec?.selectedLabel ?? null,
        selectedText: oRec?.selectedText ?? null,
        outcome: (oRec?.outcome ?? 'timeout') as AnswerOutcome,
        pointsEarned: oRec?.pointsEarned ?? 0,
        responseTimeMs: oRec?.responseTimeMs ?? 5000,
      },
    };
  });
}

function buildChallengeSummaryAndDetail(
  db: DatabaseSync,
  row: ChallengeRow,
  viewerPlayerId: string | null,
): ChallengeDetail {
  const creator = getPublicIdentityById(db, row.creator_player_id);
  if (!creator) {
    throw new Error(`Challenge creator ${row.creator_player_id} not found.`);
  }
  const opponent = row.opponent_player_id
    ? getPublicIdentityById(db, row.opponent_player_id)
    : null;

  const attempts = db
    .prepare('SELECT * FROM challenge_attempts WHERE challenge_id = ?')
    .all(row.id) as unknown as ChallengeAttemptRow[];

  const creatorAttempt = attempts.find(
    (a) => a.player_id === row.creator_player_id,
  );
  const opponentAttempt = row.opponent_player_id
    ? attempts.find((a) => a.player_id === row.opponent_player_id)
    : undefined;

  const presentedQuestions = JSON.parse(
    row.presented_questions_json || '[]',
  ) as PresentedQuestion[];
  const questionIds = JSON.parse(row.question_ids_json || '[]') as string[];

  const status = row.status as ChallengeStatus;
  const bothCompleted =
    status === 'completed' && Boolean(creatorAttempt && opponentAttempt);

  const viewerRole: ChallengeSummary['viewerRole'] = !viewerPlayerId
    ? 'guest'
    : viewerPlayerId === row.creator_player_id
      ? 'creator'
      : viewerPlayerId === row.opponent_player_id
        ? 'opponent'
        : 'prospective_opponent';

  const viewerActiveSession = viewerPlayerId
    ? (db
        .prepare(
          `SELECT id, completed FROM active_game_sessions
           WHERE challenge_id = ? AND player_id = ?`,
        )
        .get(row.id, viewerPlayerId) as
        | { id: string; completed: number }
        | undefined)
    : undefined;

  const viewerCompleted =
    (viewerRole === 'creator' && Boolean(creatorAttempt)) ||
    (viewerRole === 'opponent' && Boolean(opponentAttempt));
  const viewerStarted = Boolean(viewerActiveSession) || viewerCompleted;

  // CRITICAL FAIRNESS & PRIVACY RULE:
  // Never reveal one player's score or answers to the other participant until BOTH complete!
  const creatorSummary = creatorAttempt
    ? bothCompleted || viewerRole === 'creator'
      ? toChallengeAttemptSummary(creatorAttempt)
      : null
    : null;

  const opponentSummary = opponentAttempt
    ? bothCompleted || viewerRole === 'opponent'
      ? toChallengeAttemptSummary(opponentAttempt)
      : null
    : null;

  const canAccept =
    Boolean(viewerPlayerId) &&
    status === 'pending' &&
    row.opponent_player_id === null &&
    viewerRole === 'prospective_opponent' &&
    (!row.target_player_id || row.target_player_id === viewerPlayerId);

  const canPlay =
    Boolean(viewerPlayerId) &&
    status !== 'expired' &&
    status !== 'declined' &&
    status !== 'completed' &&
    (viewerRole === 'creator' || viewerRole === 'opponent') &&
    !viewerStarted;

  return {
    id: row.id,
    status,
    source: row.source === 'discord' ? 'discord' : 'web',
    targetPlayerId: row.target_player_id ?? null,
    declinedAt: row.declined_at ?? null,
    questionBankVersion: row.question_bank_version,
    questionCount: presentedQuestions.length || questionIds.length,
    createdAt: row.created_at,
    acceptedAt: row.accepted_at,
    completedAt: row.completed_at,
    expiresAt: row.expires_at,
    creator,
    opponent,
    creatorCompleted: Boolean(creatorAttempt),
    opponentCompleted: Boolean(opponentAttempt),
    viewerRole,
    viewerStarted,
    viewerCompleted,
    winner: bothCompleted
      ? determineChallengeWinner(creatorAttempt, opponentAttempt)
      : null,
    creatorSummary,
    opponentSummary,
    requiresAuth: !viewerPlayerId,
    canAccept,
    canPlay,
    questionComparison:
      bothCompleted && creatorAttempt && opponentAttempt
        ? buildQuestionComparison(
            presentedQuestions,
            creatorAttempt,
            opponentAttempt,
          )
        : null,
  };
}

export function createChallenge(params: {
  creatorPlayerId: string;
  presentedQuestions: PresentedQuestion[];
  questionBankVersion: string;
  expiresAtIso?: string;
}): ChallengeDetail {
  const db = getDb();
  const id = `chl_${crypto.randomBytes(6).toString('hex')}`;
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt =
    params.expiresAtIso ?? new Date(now + CHALLENGE_TTL_MS).toISOString();
  const questionIds = params.presentedQuestions.map((q) => q.id);

  db.prepare(
    `INSERT INTO challenges (
      id, creator_player_id, opponent_player_id, question_ids_json,
      presented_questions_json, question_bank_version, status, created_at,
      accepted_at, completed_at, expires_at
    ) VALUES (?, ?, NULL, ?, ?, ?, 'pending', ?, NULL, NULL, ?)`,
  ).run(
    id,
    params.creatorPlayerId,
    JSON.stringify(questionIds),
    JSON.stringify(params.presentedQuestions),
    params.questionBankVersion,
    createdAt,
    expiresAt,
  );

  const row = db
    .prepare('SELECT * FROM challenges WHERE id = ?')
    .get(id) as unknown as ChallengeRow;
  return buildChallengeSummaryAndDetail(db, row, params.creatorPlayerId);
}

export function getChallengeDetailForViewer(
  challengeId: string,
  viewerPlayerId: string | null,
):
  | { found: false }
  | { found: true; forbidden: true }
  | { found: true; forbidden: false; challenge: ChallengeDetail } {
  const db = getDb();
  const nowIso = new Date().toISOString();
  expireStaleChallenges(db, nowIso);

  const row = db
    .prepare('SELECT * FROM challenges WHERE id = ?')
    .get(challengeId) as ChallengeRow | undefined;

  if (!row) {
    return { found: false };
  }

  if (
    viewerPlayerId &&
    ((row.opponent_player_id &&
      viewerPlayerId !== row.creator_player_id &&
      viewerPlayerId !== row.opponent_player_id) ||
      (row.target_player_id &&
        viewerPlayerId !== row.creator_player_id &&
        viewerPlayerId !== row.target_player_id &&
        viewerPlayerId !== row.opponent_player_id))
  ) {
    return { found: true, forbidden: true };
  }

  return {
    found: true,
    forbidden: false,
    challenge: buildChallengeSummaryAndDetail(db, row, viewerPlayerId),
  };
}

export function listPlayerChallenges(
  playerId: string,
  limit = 30,
): ChallengeSummary[] {
  const db = getDb();
  const nowIso = new Date().toISOString();
  expireStaleChallenges(db, nowIso);

  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = db
    .prepare(
      `SELECT * FROM challenges
       WHERE creator_player_id = ? OR opponent_player_id = ? OR target_player_id = ?
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(playerId, playerId, playerId, safeLimit) as unknown as ChallengeRow[];

  return rows.map((row) => buildChallengeSummaryAndDetail(db, row, playerId));
}

export function acceptChallenge(
  challengeId: string,
  playerId: string,
):
  | { ok: true; challenge: ChallengeDetail }
  | {
      ok: false;
      reason:
        | 'not_found'
        | 'expired'
        | 'declined'
        | 'own_challenge'
        | 'already_taken'
        | 'already_completed';
    } {
  const db = getDb();
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    expireStaleChallenges(db, nowIso);
    const row = db
      .prepare('SELECT * FROM challenges WHERE id = ?')
      .get(challengeId) as ChallengeRow | undefined;

    if (!row) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'not_found' };
    }

    if (row.status === 'expired') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'expired' };
    }

    if (row.status === 'declined') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'declined' };
    }

    if (row.creator_player_id === playerId) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'own_challenge' };
    }

    if (row.opponent_player_id === playerId) {
      db.exec('COMMIT;');
      return {
        ok: true,
        challenge: buildChallengeSummaryAndDetail(db, row, playerId),
      };
    }

    if (
      row.opponent_player_id !== null ||
      (row.target_player_id !== null && row.target_player_id !== playerId)
    ) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'already_taken' };
    }

    if (row.status === 'completed') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'already_completed' };
    }

    const updated = db
      .prepare(
        `UPDATE challenges
         SET opponent_player_id = ?,
             status = 'accepted',
             accepted_at = ?
         WHERE id = ? AND opponent_player_id IS NULL AND status = 'pending'`,
      )
      .run(playerId, nowIso, challengeId);

    if (Number(updated.changes) === 0) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'already_taken' };
    }

    const refreshed = db
      .prepare('SELECT * FROM challenges WHERE id = ?')
      .get(challengeId) as unknown as ChallengeRow;
    db.exec('COMMIT;');
    return {
      ok: true,
      challenge: buildChallengeSummaryAndDetail(db, refreshed, playerId),
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}

export function startChallengeAttempt(
  challengeId: string,
  playerId: string,
):
  | { ok: true; session: ActiveGameSessionRow }
  | {
      ok: false;
      reason:
        | 'not_found'
        | 'expired'
        | 'declined'
        | 'forbidden'
        | 'already_completed'
        | 'already_attempted';
    } {
  const db = getDb();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    expireStaleChallenges(db, nowIso);
    const row = db
      .prepare('SELECT * FROM challenges WHERE id = ?')
      .get(challengeId) as ChallengeRow | undefined;

    if (!row) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'not_found' };
    }

    if (row.status === 'expired') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'expired' };
    }

    if (row.status === 'declined') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'declined' };
    }

    if (row.status === 'completed') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'already_completed' };
    }

    if (
      playerId !== row.creator_player_id &&
      playerId !== row.opponent_player_id
    ) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'forbidden' };
    }

    const existingAttempt = db
      .prepare(
        'SELECT id FROM challenge_attempts WHERE challenge_id = ? AND player_id = ?',
      )
      .get(challengeId, playerId) as { id: string } | undefined;

    if (existingAttempt) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'already_attempted' };
    }

    const existingSession = db
      .prepare(
        'SELECT id FROM active_game_sessions WHERE challenge_id = ? AND player_id = ?',
      )
      .get(challengeId, playerId) as { id: string } | undefined;

    if (existingSession) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'already_attempted' };
    }

    const presentedQuestions = JSON.parse(
      row.presented_questions_json || '[]',
    ) as PresentedQuestion[];
    const questionIds = presentedQuestions.map((q) => q.id);

    const sessionId = `game_${crypto.randomUUID()}`;
    const expiresAt = new Date(now + 1000 * 60 * 15).toISOString();

    db.prepare(
      `INSERT INTO active_game_sessions (
        id, player_id, challenge_id, question_ids_json, presented_questions_json, question_bank_version, started_at, expires_at, completed
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    ).run(
      sessionId,
      playerId,
      challengeId,
      JSON.stringify(questionIds),
      JSON.stringify(presentedQuestions),
      row.question_bank_version,
      nowIso,
      expiresAt,
    );

    db.exec('COMMIT;');
    return {
      ok: true,
      session: {
        id: sessionId,
        playerId,
        challengeId,
        questionIds,
        presentedQuestions,
        questionBankVersion: row.question_bank_version,
        startedAt: nowIso,
        expiresAt,
        completed: false,
      },
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}

export function completeChallengeAttempt(params: {
  challengeId: string;
  sessionId: string;
  playerId: string;
  startedAt: string;
  roundResult: RoundResult;
  questionIds: string[];
  validatedRecords: AnswerRecord[];
  questionBankVersion: string;
}):
  | { ok: true; challenge: ChallengeDetail }
  | {
      ok: false;
      reason:
        | 'not_found'
        | 'expired'
        | 'declined'
        | 'already_completed'
        | 'forbidden';
    } {
  const db = getDb();
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    expireStaleChallenges(db, nowIso);
    const challengeRow = db
      .prepare('SELECT * FROM challenges WHERE id = ?')
      .get(params.challengeId) as ChallengeRow | undefined;

    if (!challengeRow) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'not_found' };
    }

    if (challengeRow.status === 'expired') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'expired' };
    }

    if (challengeRow.status === 'declined') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'declined' };
    }

    if (challengeRow.status === 'completed') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'already_completed' };
    }

    if (
      params.playerId !== challengeRow.creator_player_id &&
      params.playerId !== challengeRow.opponent_player_id
    ) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'forbidden' };
    }

    const updatedActive = db
      .prepare(
        `UPDATE active_game_sessions
         SET completed = 1
         WHERE id = ? AND player_id = ? AND challenge_id = ? AND completed = 0`,
      )
      .run(params.sessionId, params.playerId, params.challengeId);

    if (Number(updatedActive.changes) === 0) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'already_completed' };
    }

    const existingAttempt = db
      .prepare(
        'SELECT id FROM challenge_attempts WHERE challenge_id = ? AND player_id = ?',
      )
      .get(params.challengeId, params.playerId) as { id: string } | undefined;

    if (existingAttempt) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'already_completed' };
    }

    const selectedAnswers = params.validatedRecords.map((r) => r.selectedLabel);
    const correctAnswersList = params.validatedRecords.map((r) => r.correctLabel);

    db.prepare(
      `INSERT INTO challenge_attempts (
        id, challenge_id, player_id, session_id, final_score,
        correct_answers, incorrect_answers, unanswered_questions,
        accuracy_percent, average_response_ms, total_time_ms,
        performance_label, selected_answers_json, records_json,
        started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `chla_${crypto.randomUUID()}`,
      params.challengeId,
      params.playerId,
      params.sessionId,
      params.roundResult.score,
      params.roundResult.correctCount,
      params.roundResult.incorrectCount,
      params.roundResult.unansweredCount,
      params.roundResult.accuracyPercent,
      params.roundResult.averageResponseMs,
      params.roundResult.totalTimeMs,
      params.roundResult.performance.label,
      JSON.stringify(selectedAnswers),
      JSON.stringify(params.validatedRecords),
      params.startedAt,
      params.roundResult.completedAt,
    );

    // Also record as a verified authenticated game session so profile stats, history, and leaderboards update
    db.prepare(
      `INSERT OR IGNORE INTO game_sessions (
        id, player_id, client_record_id, challenge_id, started_at, completed_at,
        final_score, total_questions, correct_answers, incorrect_answers,
        unanswered_questions, accuracy_percent, average_response_ms, total_time_ms,
        performance_label, question_ids_json, selected_answers_json,
        correct_answers_json, records_json, question_bank_version,
        record_origin, verification_status, season_key, created_at
      ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'authenticated', 'verified_server', NULL, ?)`,
    ).run(
      params.sessionId,
      params.playerId,
      params.challengeId,
      params.startedAt,
      params.roundResult.completedAt,
      params.roundResult.score,
      params.validatedRecords.length,
      params.roundResult.correctCount,
      params.roundResult.incorrectCount,
      params.roundResult.unansweredCount,
      params.roundResult.accuracyPercent,
      params.roundResult.averageResponseMs,
      params.roundResult.totalTimeMs,
      params.roundResult.performance.label,
      JSON.stringify(params.questionIds),
      JSON.stringify(selectedAnswers),
      JSON.stringify(correctAnswersList),
      JSON.stringify(params.validatedRecords),
      params.questionBankVersion,
      nowIso,
    );

    // Transition challenge to completed once both creator and opponent have completed
    if (challengeRow.opponent_player_id) {
      const attemptCountRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM challenge_attempts
           WHERE challenge_id = ? AND player_id IN (?, ?)`,
        )
        .get(
          params.challengeId,
          challengeRow.creator_player_id,
          challengeRow.opponent_player_id,
        ) as { cnt: number };

      if (Number(attemptCountRow.cnt) >= 2) {
        db.prepare(
          `UPDATE challenges
           SET status = 'completed',
               completed_at = ?
           WHERE id = ?`,
        ).run(params.roundResult.completedAt, params.challengeId);
      }
    }

    const refreshed = db
      .prepare('SELECT * FROM challenges WHERE id = ?')
      .get(params.challengeId) as unknown as ChallengeRow;
    db.exec('COMMIT;');

    return {
      ok: true,
      challenge: buildChallengeSummaryAndDetail(db, refreshed, params.playerId),
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Phase 5: Player Invites & Genuine Attribution
// ---------------------------------------------------------------------------

const INVITE_CODE_REGEX = /^[a-zA-Z0-9_-]{4,32}$/;
const NEW_ACCOUNT_ATTRIBUTION_WINDOW_MS = 1000 * 60 * 15; // 15 minutes

export function isValidInviteCodeFormat(code: string): boolean {
  return INVITE_CODE_REGEX.test(code);
}

function generateInviteCode(): string {
  // URL-safe short unambiguous code (10 hex/base36 chars prefixed cleanly)
  return `sq_${crypto.randomBytes(4).toString('hex')}`;
}

export function getOrCreatePlayerInvite(playerId: string): PlayerInviteSummary {
  const db = getDb();
  let existing = db
    .prepare('SELECT code FROM invites WHERE inviter_player_id = ?')
    .get(playerId) as { code: string } | undefined;

  if (!existing) {
    const nowIso = new Date().toISOString();
    const candidateCode = generateInviteCode();
    db.prepare(
      `INSERT OR IGNORE INTO invites (code, inviter_player_id, created_at)
       VALUES (?, ?, ?)`,
    ).run(candidateCode, playerId, nowIso);

    existing = db
      .prepare('SELECT code FROM invites WHERE inviter_player_id = ?')
      .get(playerId) as { code: string } | undefined;
  }

  if (!existing) {
    throw new Error('Unable to create personal invite code.');
  }

  const countRow = db
    .prepare(
      'SELECT COUNT(*) AS cnt FROM invite_attributions WHERE inviter_player_id = ?',
    )
    .get(playerId) as { cnt: number };

  const recentRows = db
    .prepare(
      `SELECT p.id, p.discord_username, p.discord_global_name, p.discord_avatar_url,
              p.custom_display_name, p.custom_avatar_preset
       FROM invite_attributions ia
       INNER JOIN players p ON p.id = ia.invited_player_id
       WHERE ia.inviter_player_id = ?
       ORDER BY ia.attributed_at DESC
       LIMIT 10`,
    )
    .all(playerId) as Array<{
    id: string;
    discord_username: string;
    discord_global_name: string | null;
    discord_avatar_url: string | null;
    custom_display_name: string | null;
    custom_avatar_preset: string;
  }>;

  return {
    inviteCode: existing.code,
    invitePath: `/?invite=${encodeURIComponent(existing.code)}`,
    joinedPlayersCount: Number(countRow?.cnt ?? 0),
    recentJoined: recentRows.map((row) => toPublicPlayerIdentity(row)),
  };
}

export function getInvitePreview(inviteCode: string): InvitePreview | null {
  if (!isValidInviteCodeFormat(inviteCode)) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT i.code, p.id, p.discord_username, p.discord_global_name,
              p.discord_avatar_url, p.custom_display_name, p.custom_avatar_preset
       FROM invites i
       INNER JOIN players p ON p.id = i.inviter_player_id
       WHERE i.code = ?`,
    )
    .get(inviteCode) as
    | {
        code: string;
        id: string;
        discord_username: string;
        discord_global_name: string | null;
        discord_avatar_url: string | null;
        custom_display_name: string | null;
        custom_avatar_preset: string;
      }
    | undefined;

  if (!row) return null;

  return {
    inviteCode: row.code,
    inviter: toPublicPlayerIdentity(row),
  };
}

export function attributeInviteSignup(
  inviteCode: string,
  invitedPlayerId: string,
): {
  attributed: boolean;
  reason?:
    | 'not_found'
    | 'self_invite'
    | 'already_attributed'
    | 'existing_account';
  inviter?: PublicPlayerIdentity;
} {
  if (!isValidInviteCodeFormat(inviteCode)) {
    return { attributed: false, reason: 'not_found' };
  }

  const db = getDb();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    const inviteRow = db
      .prepare('SELECT code, inviter_player_id FROM invites WHERE code = ?')
      .get(inviteCode) as
      | { code: string; inviter_player_id: string }
      | undefined;

    if (!inviteRow) {
      db.exec('ROLLBACK;');
      return { attributed: false, reason: 'not_found' };
    }

    const inviter = getPublicIdentityById(db, inviteRow.inviter_player_id);
    if (!inviter) {
      db.exec('ROLLBACK;');
      return { attributed: false, reason: 'not_found' };
    }

    if (inviteRow.inviter_player_id === invitedPlayerId) {
      db.exec('ROLLBACK;');
      return { attributed: false, reason: 'self_invite', inviter };
    }

    const existingAttribution = db
      .prepare(
        'SELECT id FROM invite_attributions WHERE invited_player_id = ?',
      )
      .get(invitedPlayerId) as { id: string } | undefined;

    if (existingAttribution) {
      db.exec('ROLLBACK;');
      return { attributed: false, reason: 'already_attributed', inviter };
    }

    const invitedRow = db
      .prepare('SELECT created_at, last_login_at FROM players WHERE id = ?')
      .get(invitedPlayerId) as
      | { created_at: string; last_login_at: string }
      | undefined;

    if (!invitedRow) {
      db.exec('ROLLBACK;');
      return { attributed: false, reason: 'not_found' };
    }

    // Only attribute brand-new Discord signups (never retroactively count established returning accounts)
    const createdMs = Date.parse(invitedRow.created_at);
    const lastLoginMs = Date.parse(invitedRow.last_login_at);
    const isFreshSignup =
      Number.isFinite(createdMs) &&
      Number.isFinite(lastLoginMs) &&
      Math.abs(lastLoginMs - createdMs) <= 5000 &&
      now - createdMs <= NEW_ACCOUNT_ATTRIBUTION_WINDOW_MS;

    if (!isFreshSignup) {
      db.exec('ROLLBACK;');
      return { attributed: false, reason: 'existing_account', inviter };
    }

    const insertResult = db
      .prepare(
        `INSERT OR IGNORE INTO invite_attributions (
          id, invite_code, inviter_player_id, invited_player_id, attributed_at
        ) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        `inva_${crypto.randomUUID()}`,
        inviteRow.code,
        inviteRow.inviter_player_id,
        invitedPlayerId,
        nowIso,
      );

    db.exec('COMMIT;');
    return {
      attributed: Number(insertResult.changes) > 0,
      inviter,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Head-to-Head Challenge Decline Handler
// ---------------------------------------------------------------------------

export function declineChallenge(
  challengeId: string,
  playerId: string,
):
  | { ok: true; challenge: ChallengeDetail }
  | {
      ok: false;
      reason: 'not_found' | 'expired' | 'forbidden' | 'not_pending';
    } {
  const db = getDb();
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    expireStaleChallenges(db, nowIso);
    const row = db
      .prepare('SELECT * FROM challenges WHERE id = ?')
      .get(challengeId) as ChallengeRow | undefined;

    if (!row) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'not_found' };
    }

    if (row.status === 'expired') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'expired' };
    }

    if (row.creator_player_id === playerId) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'forbidden' };
    }

    if (row.target_player_id && row.target_player_id !== playerId) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'forbidden' };
    }

    if (row.status !== 'pending') {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'not_pending' };
    }

    const updated = db
      .prepare(
        `UPDATE challenges
         SET status = 'declined',
             declined_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(nowIso, challengeId);

    if (Number(updated.changes) === 0) {
      db.exec('ROLLBACK;');
      return { ok: false, reason: 'not_pending' };
    }

    const refreshed = db
      .prepare('SELECT * FROM challenges WHERE id = ?')
      .get(challengeId) as unknown as ChallengeRow;
    const challenge = buildChallengeSummaryAndDetail(db, refreshed, playerId);
    db.exec('COMMIT;');
    return { ok: true, challenge };
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}
