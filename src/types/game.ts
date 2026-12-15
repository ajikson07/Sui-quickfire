export type OptionLabel = 'A' | 'B' | 'C';

export type Difficulty = 'Beginner' | 'Intermediate' | 'Advanced';

export type CoreQuestionCategory =
  | 'Sui fundamentals and everyday ecosystem knowledge'
  | 'Sui projects, products and applications'
  | 'Everyday usage, DeFi and digital assets'
  | 'Community, culture and ecosystem developments'
  | 'Technical knowledge';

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
  auditOrigin?: 'kept' | 'rewritten' | 'replaced' | 'new';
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
  | 'deepbook_pulse'
  | 'custom';

export type GameRecordOrigin = 'guest' | 'authenticated' | 'migrated_guest';

export type ScoreVerificationStatus =
  | 'local_guest'
  | 'verified_server'
  | 'unverified_migrated';

export type OnChainRecordStatus =
  | 'not_eligible'
  | 'pending'
  | 'recording'
  | 'confirmed'
  | 'delayed'
  | 'failed';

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
  onChainConfirmedGames: number;
  offChainVerifiedGames: number;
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
  discordUserId: string | null;
  discordUsername: string | null;
  discordDisplayName: string | null;
  discordAvatarUrl: string | null;
  suiAddress: string | null;
  zkLoginLinked: boolean;
  discordLinked: boolean;
  customDisplayName: string | null;
  customAvatarPreset: AvatarPresetId;
  avatarUrl?: string | null;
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
  suiAddress?: string | null;
  onChainRoundId?: string | null;
  onChainStatus: OnChainRecordStatus;
  onChainTxDigest?: string | null;
  onChainError?: string | null;
  onChainVerifiedAt?: string | null;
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
  discordUsername: string | null;
  discordDisplayName: string | null;
  suiAddress: string | null;
  effectiveDisplayName: string;
  discordAvatarUrl: string | null;
  avatarUrl?: string | null;
  customAvatarPreset: AvatarPresetId;
  totalPoints: number;
  completedGames: number;
  onChainGames: number;
  offChainGames: number;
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
  discordUsername: string | null;
  discordDisplayName: string | null;
  suiAddress?: string | null;
  effectiveDisplayName: string;
  discordAvatarUrl: string | null;
  avatarUrl?: string | null;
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
  scheduledAt?: string | null;
  scheduledWindowEndsAt?: string | null;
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
  forfeitWinner?: 'creator' | 'opponent' | null;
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

export type RoundMode = 'solo_practice' | 'solo_ranked' | 'challenge';

export interface VerifierPresentedOption {
  label: OptionLabel;
  text: string;
}

export interface VerifierRoundQuestion {
  id: string;
  question: string;
  category: QuestionCategory;
  subcategory: string;
  difficulty: Difficulty;
  projectName?: string;
  options: [
    VerifierPresentedOption,
    VerifierPresentedOption,
    VerifierPresentedOption,
  ];
}

export interface RoundAnswerSubmission {
  questionId: string;
  selectedLabel: OptionLabel | null;
  elapsedMs: number;
}

export interface IssuedVerifierRound {
  roundToken: string;
  roundId: string;
  mode: RoundMode;
  bankVersion: string;
  issuedAtMs: number;
  expiresAtMs: number;
  roundConfig: {
    questionsCount: number;
    questionDurationMs: number;
    pointsPerCorrect: number;
  };
  playerAddress: string | null;
  challengeId: string | null;
  questionIdsDigestHex: string | null;
  questions: VerifierRoundQuestion[];
}

export interface RoundAttestationPayload {
  kind: 'RoundAttestation';
  configId: string;
  verifierPubkeyHex: string;
  bcsHex: string;
  signatureHex: string;
  payload: {
    roundIdHex: string;
    player: string;
    score: number;
    correctCount: number;
    accuracyPct: number;
    totalTimeMs: number;
    bankVersionHex: string;
    answersDigestHex: string;
    issuedAtMs: number;
  };
}

export interface ChallengeScoreAttestationPayload {
  kind: 'ChallengeScoreAttestation';
  configId: string;
  challengeId: string;
  verifierPubkeyHex: string;
  bcsHex: string;
  signatureHex: string;
  payload: {
    challengeId: string;
    roundIdHex: string;
    player: string;
    questionIdsDigestHex: string;
    score: number;
    correctCount: number;
    accuracyPct: number;
    totalTimeMs: number;
    answersDigestHex: string;
    issuedAtMs: number;
  };
}

export interface DiscordLinkAttestationPayload {
  kind: 'DiscordLinkAttestation';
  configId: string;
  verifierPubkeyHex: string;
  bcsHex: string;
  signatureHex: string;
  payload: {
    player: string;
    discordIdHashHex: string;
    discordHandle: string;
    discordAvatarHash: string;
    issuedAtMs: number;
  };
}

export type AnyRoundAttestation =
  | RoundAttestationPayload
  | ChallengeScoreAttestationPayload;

export interface ZkLoginSessionState {
  authenticated: boolean;
  suiAddress: string | null;
  userSalt?: string | null;
  maxEpoch: number | null;
  expiresAtMs: number | null;
}

export interface SuiNetworkStatus {
  network: 'testnet';
  packageId: string;
  gameConfigId: string;
  leaderboardId: string;
  clockId: string;
  chainIdentifier: string | null;
  epochId: number | null;
  referenceGasPrice: string | null;
  verifierPubkeyHex: string;
  onChainVerifierPubkeyHex: string | null;
  verifierKeyMatchesOnChain: boolean;
  ephemeralVerifierKeys: boolean;
  attestationTtlMs: number;
  registeredPlayersCount: number;
  usedRoundsCount: number;
  bankVersion: string;
  totalQuestionsCount: number;
  activeApprovedCount: number;
  zkLogin: {
    googleConfigured: boolean;
    proverConfigured: boolean;
    hasPersistentSaltSecret: boolean;
  };
  gasSponsorship?: {
    enabled: boolean;
    mode: 'wallet' | 'enoki' | 'none';
    sponsorAddress: string | null;
  };
}

export interface OnChainPlayerProfile {
  profileId: string;
  owner: string;
  displayName: string;
  avatarPreset: AvatarPresetId;
  rawAvatarPreset: string;
  discordHandle: string | null;
  totalPoints: number;
  gamesPlayed: number;
  totalCorrect: number;
  bestScore: number;
  averageScore: number;
  overallAccuracy: number;
  firstCompletedMs: number;
  weeklyEpoch: number;
  weeklyPoints: number;
  weeklyGames: number;
  weeklyBest: number;
  weeklyAverageScore: number;
  achievementsMask: number;
  unlockedAchievements: string[];
  createdAtMs: number;
}

export interface OnChainLeaderboardEntry {
  rank: number;
  player: string;
  displayName: string;
  avatarPreset: AvatarPresetId;
  rawAvatarPreset: string;
  avatarUrl?: string | null;
  discordAvatarUrl?: string | null;
  discordHandle: string | null;
  totalPoints: number;
  gamesPlayed: number;
  totalCorrect: number;
  averageScore: number;
  bestScore: number;
  overallAccuracy: number;
  firstCompletedMs: number;
  isCurrentPlayer: boolean;
}

export interface OnChainLeaderboardResponse {
  scope: LeaderboardScope;
  network: 'testnet';
  leaderboardId: string;
  weeklyEpoch: number;
  currentUtcWeekEpoch: number;
  weekWindow: UtcWeekWindow;
  tieBreakRule: string;
  totalRankedPlayers: number;
  entries: OnChainLeaderboardEntry[];
  myEntry: OnChainLeaderboardEntry | null;
}

export interface OnChainParticipantResult {
  score: number;
  correctCount: number;
  accuracyPct: number;
  totalTimeMs: number;
  answersDigestHex: string;
  completedAtMs: number;
}

export interface OnChainChallengeDetail {
  challengeId: string;
  creator: string;
  creatorDisplayName: string | null;
  creatorAvatarUrl?: string | null;
  creatorDiscordAvatarUrl?: string | null;
  creatorAvatarPreset?: AvatarPresetId;
  targetOpponent: string | null;
  opponent: string | null;
  opponentDisplayName: string | null;
  opponentAvatarUrl?: string | null;
  opponentDiscordAvatarUrl?: string | null;
  opponentAvatarPreset?: AvatarPresetId;
  questionIds: string[];
  questionIdsDigestHex: string;
  bankVersion: string;
  status: ChallengeStatus;
  rawStatus: number;
  createdAtMs: number;
  expiresAtMs: number;
  acceptedAtMs: number | null;
  declinedAtMs: number | null;
  completedAtMs: number | null;
  scheduledAtMs?: number | null;
  windowEndsAtMs?: number | null;
  scheduledForfeitWinner?: 'creator' | 'opponent' | null;
  creatorResult: OnChainParticipantResult | null;
  opponentResult: OnChainParticipantResult | null;
  winner: 'creator' | 'opponent' | 'tie' | null;
  viewerRole: 'creator' | 'opponent' | 'prospective_opponent' | 'spectator';
  canAccept: boolean;
  canDecline: boolean;
  canPlay: boolean;
  canClaimWinBadge: boolean;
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
