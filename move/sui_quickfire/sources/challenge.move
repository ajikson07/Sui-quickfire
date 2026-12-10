module sui_quickfire::challenge;

use std::hash;
use std::string::String;
use sui::bcs;
use sui::clock::Clock;
use sui::event;
use sui_quickfire::attestation;
use sui_quickfire::quickfire::{Self, GameConfig, LeaderboardRegistry, PlayerProfile};

// === Constants ===
const QUESTIONS_PER_CHALLENGE: u64 = 10;
const CHALLENGE_TTL_MS: u64 = 604_800_000; // 7 days

// Challenge status codes
const STATUS_PENDING: u8 = 0;
const STATUS_ACCEPTED: u8 = 1;
const STATUS_DECLINED: u8 = 2;
const STATUS_COMPLETED: u8 = 3;

// Winner codes
const WINNER_NONE: u8 = 0;
const WINNER_CREATOR: u8 = 1;
const WINNER_OPPONENT: u8 = 2;
const WINNER_TIE: u8 = 3;

// === Error Codes ===
const EInvalidQuestionCount: u64 = 300;
const EInvalidQuestionId: u64 = 301;
const EInvalidBankVersion: u64 = 302;
const ECannotChallengeSelf: u64 = 303;
const ENotProfileOwner: u64 = 304;
const EChallengeNotPending: u64 = 305;
const EChallengeExpired: u64 = 306;
const ENotTargetedOpponent: u64 = 307;
const EOpponentAlreadySet: u64 = 308;
const ECannotDecline: u64 = 309;
const EChallengeNotPlayable: u64 = 310;
const ENotChallengeParticipant: u64 = 311;
const EAlreadySubmittedAttempt: u64 = 312;
const EChallengeNotCompleted: u64 = 313;
const ENotChallengeWinner: u64 = 314;

// === Structs ===

public struct ChallengeParticipantResult has copy, drop, store {
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    answers_digest: vector<u8>,
    completed_at_ms: u64,
}

public struct Challenge has key {
    id: UID,
    creator: address,
    target_opponent: Option<address>,
    opponent: Option<address>,
    question_ids: vector<String>,
    question_ids_digest: vector<u8>,
    bank_version: String,
    status: u8,
    created_at_ms: u64,
    expires_at_ms: u64,
    accepted_at_ms: Option<u64>,
    declined_at_ms: Option<u64>,
    completed_at_ms: Option<u64>,
    creator_result: Option<ChallengeParticipantResult>,
    opponent_result: Option<ChallengeParticipantResult>,
    winner: u8,
}

// === Events ===

public struct ChallengeCreatedEvent has copy, drop {
    challenge_id: ID,
    creator: address,
    target_opponent: Option<address>,
    question_ids_digest: vector<u8>,
    bank_version: String,
    created_at_ms: u64,
    expires_at_ms: u64,
}

public struct ChallengeAcceptedEvent has copy, drop {
    challenge_id: ID,
    creator: address,
    opponent: address,
    accepted_at_ms: u64,
}

public struct ChallengeDeclinedEvent has copy, drop {
    challenge_id: ID,
    declined_by: address,
    declined_at_ms: u64,
}

public struct ChallengeScoreSubmittedEvent has copy, drop {
    challenge_id: ID,
    player: address,
    score: u64,
    correct_count: u8,
    completed_at_ms: u64,
}

public struct ChallengeCompletedEvent has copy, drop {
    challenge_id: ID,
    creator: address,
    opponent: address,
    creator_score: u64,
    opponent_score: u64,
    winner: u8,
    completed_at_ms: u64,
}

// === Public Entry Functions ===

public fun create_challenge(
    creator_profile: &PlayerProfile,
    question_ids: vector<String>,
    bank_version: String,
    target_opponent: Option<address>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    let sender = ctx.sender();
    assert!(quickfire::profile_owner(creator_profile) == sender, ENotProfileOwner);
    assert!(question_ids.length() == QUESTIONS_PER_CHALLENGE, EInvalidQuestionCount);
    let bv_len = bank_version.as_bytes().length();
    assert!(bv_len >= 1 && bv_len <= 32, EInvalidBankVersion);

    let mut i = 0;
    while (i < QUESTIONS_PER_CHALLENGE) {
        let qlen = question_ids[i].as_bytes().length();
        assert!(qlen >= 1 && qlen <= 64, EInvalidQuestionId);
        i = i + 1;
    };

    if (target_opponent.is_some()) {
        assert!(*target_opponent.borrow() != sender, ECannotChallengeSelf);
    };

    let question_ids_digest = hash::sha2_256(bcs::to_bytes(&question_ids));
    let now_ms = clock.timestamp_ms();
    let expires_at_ms = now_ms + CHALLENGE_TTL_MS;

    let challenge = Challenge {
        id: object::new(ctx),
        creator: sender,
        target_opponent,
        opponent: option::none(),
        question_ids,
        question_ids_digest,
        bank_version,
        status: STATUS_PENDING,
        created_at_ms: now_ms,
        expires_at_ms,
        accepted_at_ms: option::none(),
        declined_at_ms: option::none(),
        completed_at_ms: option::none(),
        creator_result: option::none(),
        opponent_result: option::none(),
        winner: WINNER_NONE,
    };

    event::emit(ChallengeCreatedEvent {
        challenge_id: object::id(&challenge),
        creator: sender,
        target_opponent: challenge.target_opponent,
        question_ids_digest: challenge.question_ids_digest,
        bank_version: challenge.bank_version,
        created_at_ms: now_ms,
        expires_at_ms,
    });

    transfer::share_object(challenge);
}

public fun accept_challenge(
    challenge: &mut Challenge,
    opponent_profile: &PlayerProfile,
    clock: &Clock,
    ctx: &TxContext,
) {
    let sender = ctx.sender();
    assert!(quickfire::profile_owner(opponent_profile) == sender, ENotProfileOwner);
    assert!(challenge.status == STATUS_PENDING, EChallengeNotPending);

    let now_ms = clock.timestamp_ms();
    assert!(now_ms < challenge.expires_at_ms, EChallengeExpired);
    assert!(sender != challenge.creator, ECannotChallengeSelf);
    assert!(challenge.opponent.is_none(), EOpponentAlreadySet);

    if (challenge.target_opponent.is_some()) {
        assert!(*challenge.target_opponent.borrow() == sender, ENotTargetedOpponent);
    };

    challenge.opponent = option::some(sender);
    challenge.status = STATUS_ACCEPTED;
    challenge.accepted_at_ms = option::some(now_ms);

    event::emit(ChallengeAcceptedEvent {
        challenge_id: object::id(challenge),
        creator: challenge.creator,
        opponent: sender,
        accepted_at_ms: now_ms,
    });
}

public fun decline_challenge(
    challenge: &mut Challenge,
    clock: &Clock,
    ctx: &TxContext,
) {
    let sender = ctx.sender();
    assert!(challenge.status == STATUS_PENDING, EChallengeNotPending);
    let now_ms = clock.timestamp_ms();
    assert!(now_ms < challenge.expires_at_ms, EChallengeExpired);

    let is_target = challenge.target_opponent.is_some() && *challenge.target_opponent.borrow() == sender;
    let is_creator = sender == challenge.creator;
    assert!(is_target || is_creator, ECannotDecline);

    challenge.status = STATUS_DECLINED;
    challenge.declined_at_ms = option::some(now_ms);

    event::emit(ChallengeDeclinedEvent {
        challenge_id: object::id(challenge),
        declined_by: sender,
        declined_at_ms: now_ms,
    });
}

public fun submit_challenge_score(
    config: &mut GameConfig,
    challenge: &mut Challenge,
    profile: &mut PlayerProfile,
    leaderboard: &mut LeaderboardRegistry,
    round_id: vector<u8>,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    answers_digest: vector<u8>,
    issued_at_ms: u64,
    signature: vector<u8>,
    clock: &Clock,
    ctx: &TxContext,
) {
    let sender = ctx.sender();
    assert!(quickfire::profile_owner(profile) == sender, ENotProfileOwner);
    assert!(
        challenge.status == STATUS_PENDING || challenge.status == STATUS_ACCEPTED,
        EChallengeNotPlayable,
    );

    let now_ms = clock.timestamp_ms();
    assert!(now_ms < challenge.expires_at_ms, EChallengeExpired);

    let is_creator = sender == challenge.creator;
    let is_opponent = challenge.opponent.is_some() && *challenge.opponent.borrow() == sender;
    assert!(is_creator || is_opponent, ENotChallengeParticipant);

    if (is_creator) {
        assert!(challenge.creator_result.is_none(), EAlreadySubmittedAttempt);
    } else {
        assert!(challenge.opponent_result.is_none(), EAlreadySubmittedAttempt);
    };

    quickfire::validate_challenge_score_bounds(
        &round_id,
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        &answers_digest,
    );

    attestation::verify_challenge_attestation(
        quickfire::verifier_pubkey(config),
        &signature,
        object::id_address(config),
        object::id_address(challenge),
        round_id,
        sender,
        challenge.question_ids_digest,
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        answers_digest,
        issued_at_ms,
        now_ms,
        quickfire::attestation_ttl_ms(config),
    );

    quickfire::consume_round_id(config, round_id);

    let participant_result = ChallengeParticipantResult {
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        answers_digest,
        completed_at_ms: now_ms,
    };

    if (is_creator) {
        challenge.creator_result = option::some(participant_result);
    } else {
        challenge.opponent_result = option::some(participant_result);
    };

    // Mirror SQLite behavior: challenge rounds count toward player profile stats & leaderboards
    quickfire::record_challenge_round(
        profile,
        leaderboard,
        round_id,
        object::id_address(challenge),
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        *challenge.bank_version.as_bytes(),
        answers_digest,
        now_ms,
    );

    event::emit(ChallengeScoreSubmittedEvent {
        challenge_id: object::id(challenge),
        player: sender,
        score,
        correct_count,
        completed_at_ms: now_ms,
    });

    if (challenge.creator_result.is_some() && challenge.opponent_result.is_some()) {
        let c_res = *challenge.creator_result.borrow();
        let o_res = *challenge.opponent_result.borrow();
        let winner = if (c_res.score > o_res.score) {
            WINNER_CREATOR
        } else if (o_res.score > c_res.score) {
            WINNER_OPPONENT
        } else {
            WINNER_TIE
        };

        challenge.status = STATUS_COMPLETED;
        challenge.completed_at_ms = option::some(now_ms);
        challenge.winner = winner;

        // If the completing player is the winner, unlock the win achievement immediately
        if ((winner == WINNER_CREATOR && is_creator) || (winner == WINNER_OPPONENT && is_opponent)) {
            quickfire::grant_challenge_win_achievement(profile, now_ms);
        };

        event::emit(ChallengeCompletedEvent {
            challenge_id: object::id(challenge),
            creator: challenge.creator,
            opponent: *challenge.opponent.borrow(),
            creator_score: c_res.score,
            opponent_score: o_res.score,
            winner,
            completed_at_ms: now_ms,
        });
    };
}

// Allows the player who submitted first to claim their win badge once the opponent completes.
public fun claim_challenge_win_badge(
    challenge: &Challenge,
    profile: &mut PlayerProfile,
    clock: &Clock,
    ctx: &TxContext,
) {
    let sender = ctx.sender();
    assert!(quickfire::profile_owner(profile) == sender, ENotProfileOwner);
    assert!(challenge.status == STATUS_COMPLETED, EChallengeNotCompleted);

    let won = (challenge.winner == WINNER_CREATOR && sender == challenge.creator) ||
        (challenge.winner == WINNER_OPPONENT && challenge.opponent.is_some() && sender == *challenge.opponent.borrow());
    assert!(won, ENotChallengeWinner);

    quickfire::grant_challenge_win_achievement(profile, clock.timestamp_ms());
}

// === View Helpers ===

public fun challenge_status(challenge: &Challenge): (u8, u8, Option<address>) {
    (challenge.status, challenge.winner, challenge.opponent)
}

public fun challenge_scores(challenge: &Challenge): (Option<u64>, Option<u64>) {
    let c = if (challenge.creator_result.is_some()) {
        option::some(challenge.creator_result.borrow().score)
    } else {
        option::none()
    };
    let o = if (challenge.opponent_result.is_some()) {
        option::some(challenge.opponent_result.borrow().score)
    } else {
        option::none()
    };
    (c, o)
}

public fun challenge_question_digest(challenge: &Challenge): vector<u8> {
    challenge.question_ids_digest
}
