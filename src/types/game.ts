export type OptionLabel = 'A' | 'B' | 'C';

export type Difficulty = 'Beginner' | 'Intermediate' | 'Advanced';

export type CoreQuestionCategory =
  | 'Sui fundamentals'
  | 'Technology and architecture'
  | 'Developer ecosystem'
  | 'DeFi and financial applications'
  | 'Infrastructure and Sui Stack'
  | 'Gaming and entertainment'
  | 'NFTs, digital assets and marketplaces'
  | 'Wallets, identity and payments'
  | 'AI and emerging technologies'
  | 'Ecosystem projects and builders'
  | 'Ecosystem developments';

/**
 * Expandable category type supporting core categories and future additions.
 */
export type QuestionCategory = CoreQuestionCategory | (string & {});

export type QuestionStatus = 'approved' | 'draft' | 'retired';

export interface Question {
  id: string;
  question: string;
  options: [string, string, string];
  correctIndex: 0 | 1 | 2;
  category: QuestionCategory;
  subcategory: string;
  difficulty: Difficulty;
  explanation: string;
  sourceUrl: string;
  verifiedDate: string;
  projectName?: string;
  /** Admin lifecycle fields for future Phase 2 moderation workflows */
  status?: QuestionStatus;
  retiredReason?: string;
  reviewedBy?: string;
  tags?: string[];
}

/**
 * PresentedQuestion omits the answer key and post-round explanation
 * so active gameplay UI components never hold answer metadata directly.
 */
export interface PresentedOption {
  label: OptionLabel;
  text: string;
  originalIndex: 0 | 1 | 2;
}

export interface PresentedQuestion {
  id: string;
  question: string;
  category: QuestionCategory;
  subcategory: string;
  difficulty: Difficulty;
  projectName?: string;
  options: [PresentedOption, PresentedOption, PresentedOption];
}

export type AnswerOutcome = 'correct' | 'incorrect' | 'timeout';

export interface AnswerRecord {
  questionId: string;
  questionText: string;
  category: QuestionCategory;
  subcategory: string;
  difficulty: Difficulty;
  projectName?: string;
  selectedLabel: OptionLabel | null;
  selectedText: string | null;
  correctLabel: OptionLabel;
  correctText: string;
  outcome: AnswerOutcome;
  pointsEarned: number;
  responseTimeMs: number;
  explanation: string;
  sourceUrl: string;
  verifiedDate: string;
}

export type PerformanceLabel =
  | 'Sui Beginner'
  | 'Getting Familiar'
  | 'Sui Knowledgeable'
  | 'Sui Expert'
  | 'Sui Master';

export interface PerformanceTier {
  label: PerformanceLabel;
  summary: string;
}

export interface RoundResult {
  id: string;
  score: number;
  maxScore: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  accuracyPercent: number;
  averageResponseMs: number;
  totalTimeMs: number;
  performance: PerformanceTier;
  completedAt: string;
  records: AnswerRecord[];
}

export interface StoredGameSummary {
  id: string;
  score: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  accuracyPercent: number;
  averageResponseMs: number;
  totalTimeMs: number;
  performanceLabel: PerformanceLabel;
  startedAt?: string;
  completedAt: string;
  questionBankVersion?: string;
  records?: AnswerRecord[];
}

export interface LocalGameStats {
  gamesPlayed: number;
  personalBest: number;
  averageScore: number;
}

export type AvatarPresetId =
  | 'discord'
  | 'sui_droplet'
  | 'mysticeti_wave'
  | 'move_spark'
  | 'validator_node'
  | 'deepbook_pulse';

export type GameRecordOrigin = 'guest' | 'authenticated' | 'migrated_guest';

export type ScoreVerificationStatus =
  | 'local_guest'
  | 'verified_server'
  | 'unverified_migrated';

export interface PlayerStats {
  totalGamesPlayed: number;
  totalPoints: number;
  totalCorrectAnswers: number;
  overallAccuracy: number;
  highestScore: number;
  averageScore: number;
  verifiedGamesPlayed: number;
  verifiedTotalPoints: number;
  migratedGamesPlayed: number;
  globalRank: number | null;
  globalTotalPlayers: number;
  weeklyRank: number | null;
  weeklyTotalPlayers: number;
  weeklyPoints: number;
  weeklyGamesPlayed: number;
  weeklyAverageScore: number;
  weeklyBestScore: number;
}

export interface PlayerProfile {
  id: string;
  discordUserId: string;
  discordUsername: string;
  discordDisplayName: string;
  discordAvatarUrl: string | null;
  customDisplayName: string | null;
  customAvatarPreset: AvatarPresetId;
  effectiveDisplayName: string;
  discordServerVerified: boolean;
  createdAt: string;
  lastLoginAt: string;
  stats: PlayerStats;
}

export interface PersistedGameSummary {
  id: string;
  playerId: string;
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
  questionBankVersion: string;
  recordOrigin: GameRecordOrigin;
  verificationStatus: ScoreVerificationStatus;
  clientRecordId: string | null;
  challengeId?: string | null;
}

export interface PersistedGameDetail extends PersistedGameSummary {
  questionIds: string[];
  selectedAnswers: (OptionLabel | null)[];
  correctAnswersList: OptionLabel[];
  records: AnswerRecord[];
}

export interface DiscordAuthConfigStatus {
  configured: boolean;
  callbackPath: string;
  requiredScope: 'identify';
  missingEnvVars: string[];
}

export interface MigrationSummary {
  migratedCount: number;
  skippedDuplicateCount: number;
  rejectedCount: number;
}

export type LeaderboardScope = 'all_time' | 'weekly';

export interface UtcWeekWindow {
  startIso: string;
  endIso: string;
  label: string;
}

export interface LeaderboardEntry {
  rank: number;
  playerId: string;
  discordUsername: string;
  discordDisplayName: string;
  effectiveDisplayName: string;
  discordAvatarUrl: string | null;
  customAvatarPreset: AvatarPresetId;
  totalPoints: number;
  completedGames: number;
  averageScore: number;
  bestScore: number;
  overallAccuracy: number;
  isCurrentPlayer: boolean;
}

export interface LeaderboardResponse {
  scope: LeaderboardScope;
  weekWindow: UtcWeekWindow;
  tieBreakRule: string;
  totalRankedPlayers: number;
  entries: LeaderboardEntry[];
  myEntry: LeaderboardEntry | null;
}

export type ChallengeStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'completed'
  | 'expired';

export interface PublicPlayerIdentity {
  playerId: string;
  discordUsername: string;
  discordDisplayName: string;
  effectiveDisplayName: string;
  discordAvatarUrl: string | null;
  customAvatarPreset: AvatarPresetId;
}

export interface ChallengeAttemptSummary {
  playerId: string;
  finalScore: number;
  correctAnswers: number;
  incorrectAnswers: number;
  unansweredQuestions: number;
  accuracyPercent: number;
  averageResponseMs: number;
  totalTimeMs: number;
  performanceLabel: PerformanceLabel;
  completedAt: string;
}

export interface ChallengeQuestionComparison {
  index: number;
  questionId: string;
  questionText: string;
  category: QuestionCategory;
  difficulty: Difficulty;
  correctLabel: OptionLabel;
  correctText: string;
  explanation: string;
  sourceUrl: string;
  creatorAnswer: {
    selectedLabel: OptionLabel | null;
    selectedText: string | null;
    outcome: AnswerOutcome;
    pointsEarned: number;
    responseTimeMs: number;
  };
  opponentAnswer: {
    selectedLabel: OptionLabel | null;
    selectedText: string | null;
    outcome: AnswerOutcome;
    pointsEarned: number;
    responseTimeMs: number;
  };
}

export interface ChallengeSummary {
  id: string;
  status: ChallengeStatus;
  source?: 'web' | 'discord';
  targetPlayerId?: string | null;
  declinedAt?: string | null;
  questionBankVersion: string;
  questionCount: number;
  createdAt: string;
  acceptedAt: string | null;
  completedAt: string | null;
  expiresAt: string;
  creator: PublicPlayerIdentity;
  opponent: PublicPlayerIdentity | null;
  creatorCompleted: boolean;
  opponentCompleted: boolean;
  viewerRole: 'creator' | 'opponent' | 'guest' | 'prospective_opponent';
  viewerStarted: boolean;
  viewerCompleted: boolean;
  winner: 'creator' | 'opponent' | 'tie' | null;
  creatorSummary: ChallengeAttemptSummary | null;
  opponentSummary: ChallengeAttemptSummary | null;
}

export interface ChallengeDetail extends ChallengeSummary {
  requiresAuth: boolean;
  canAccept: boolean;
  canPlay: boolean;
  questionComparison: ChallengeQuestionComparison[] | null;
}

export interface InvitePreview {
  inviteCode: string;
  inviter: PublicPlayerIdentity;
}

export interface PlayerInviteSummary {
  inviteCode: string;
  invitePath: string;
  joinedPlayersCount: number;
  recentJoined: PublicPlayerIdentity[];
}

export type GameView =
  | 'HOME'
  | 'PLAYING'
  | 'RESULTS'
  | 'HOW_TO_PLAY'
  | 'HISTORY'
  | 'PROFILE'
  | 'LEADERBOARD'
  | 'CHALLENGES'
  | 'ABOUT';
