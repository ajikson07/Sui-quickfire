module sui_quickfire::quickfire;

use std::string::String;
use sui::bcs;
use sui::clock::Clock;
use sui::event;
use sui::table::{Self, Table};
use sui_quickfire::attestation;

// === Game Rules (matching src/engine/scoring.ts and server/db.ts) ===
const QUESTIONS_PER_ROUND: u8 = 10;
const POINTS_PER_CORRECT: u64 = 100;
const MAX_ROUND_SCORE: u64 = 1000;
const MAX_LEADERBOARD_SIZE: u64 = 50;
const DEFAULT_ATTESTATION_TTL_MS: u64 = 900_000; // 15 minutes
const MIN_ATTESTATION_TTL_MS: u64 = 60_000;    // 1 minute
const MAX_ATTESTATION_TTL_MS: u64 = 3_600_000; // 1 hour

// Weekly UTC bucket aligned to Monday 00:00:00.000Z (1970-01-01 was Thursday)
const WEEK_MS: u64 = 604_800_000;
const THURSDAY_TO_MONDAY_OFFSET_MS: u64 = 259_200_000; // 3 * 86_400_000

// Field length bounds
const MAX_DISPLAY_NAME_BYTES: u64 = 40;
const MAX_AVATAR_PRESET_BYTES: u64 = 32;
const MAX_DISCORD_HANDLE_BYTES: u64 = 64;
const MAX_DISCORD_AVATAR_BYTES: u64 = 128;
const MIN_ROUND_ID_BYTES: u64 = 8;
const MAX_ROUND_ID_BYTES: u64 = 64;
const SHA256_LEN: u64 = 32;
const MAX_BANK_VERSION_BYTES: u64 = 32;
const MAX_ROUND_TIME_MS: u64 = 60_000; // 10 questions * 5s + clock tolerance

// === Achievement Bitflags ===
const ACH_FIRST_ROUND: u64 = 1 << 0;
const ACH_KNOWLEDGEABLE: u64 = 1 << 1; // >= 700
const ACH_EXPERT: u64 = 1 << 2;        // >= 900
const ACH_MASTER: u64 = 1 << 3;        // == 1000
const ACH_VETERAN_10: u64 = 1 << 4;    // >= 10 games
const ACH_VETERAN_50: u64 = 1 << 5;    // >= 50 games
const ACH_FIRST_CHALLENGE_WIN: u64 = 1 << 6;
const ACH_DISCORD_LINKED: u64 = 1 << 7;

// === Error Codes ===
const ENotProfileOwner: u64 = 200;
const EProfileAlreadyExists: u64 = 201;
const EInvalidInviter: u64 = 202;
const EInvalidDisplayName: u64 = 203;
const EInvalidAvatarPreset: u64 = 204;
const EInvalidRoundId: u64 = 205;
const EInvalidScore: u64 = 206;
const EInvalidCorrectCount: u64 = 207;
const EInvalidAccuracy: u64 = 208;
const EInvalidDigest: u64 = 209;
const EInvalidBankVersion: u64 = 210;
const EInvalidTotalTime: u64 = 211;
const ERoundAlreadyUsed: u64 = 212;
const EDiscordAlreadyLinkedToOther: u64 = 213;
const EInvalidDiscordFields: u64 = 214;
const ENotDiscordLinked: u64 = 215;
const EInvalidAttestationTtl: u64 = 216;

// === Objects ===

public struct AdminCap has key, store {
    id: UID,
}

public struct GameConfig has key {
    id: UID,
    verifier_pubkey: vector<u8>,
    attestation_ttl_ms: u64,
    used_rounds: Table<vector<u8>, bool>,
    discord_links: Table<vector<u8>, address>,
    registered_players: Table<address, ID>,
}

public struct PlayerProfile has key {
    id: UID,
    owner: address,
    display_name: String,
    avatar_preset: String,
    discord_handle: Option<String>,
    discord_avatar_hash: Option<String>,
    discord_id_hash: Option<vector<u8>>,
    total_points: u64,
    games_played: u64,
    total_correct: u64,
    best_score: u64,
    first_completed_ms: u64,
    weekly_epoch: u64,
    weekly_points: u64,
    weekly_games: u64,
    weekly_total_correct: u64,
    weekly_best: u64,
    weekly_first_completed_ms: u64,
    achievements_mask: u64,
    invited_by: Option<address>,
    created_at_ms: u64,
}

public struct LeaderboardEntry has copy, drop, store {
    player: address,
    display_name: String,
    avatar_preset: String,
    discord_handle: Option<String>,
    total_points: u64,
    games_played: u64,
    total_correct: u64,
    best_score: u64,
    first_completed_ms: u64,
}

public struct LeaderboardRegistry has key {
    id: UID,
    all_time_top: vector<LeaderboardEntry>,
    weekly_epoch: u64,
    weekly_top: vector<LeaderboardEntry>,
}

// === Events ===

public struct PackageInitializedEvent has copy, drop {
    config_id: ID,
    leaderboard_id: ID,
    admin_cap_id: ID,
}

public struct VerifierKeyRotatedEvent has copy, drop {
    old_pubkey: vector<u8>,
    new_pubkey: vector<u8>,
    updated_at_ms: u64,
}

public struct PlayerProfileCreatedEvent has copy, drop {
    profile_id: ID,
    owner: address,
    display_name: String,
    invited_by: Option<address>,
    created_at_ms: u64,
}

public struct RoundCompletedEvent has copy, drop {
    round_id: vector<u8>,
    player: address,
    is_challenge: bool,
    challenge_id: Option<address>,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    bank_version: vector<u8>,
    answers_digest: vector<u8>,
    completed_at_ms: u64,
}

public struct AchievementUnlockedEvent has copy, drop {
    player: address,
    newly_unlocked_mask: u64,
    total_mask: u64,
    unlocked_at_ms: u64,
}

public struct DiscordLinkedEvent has copy, drop {
    player: address,
    discord_id_hash: vector<u8>,
    linked_at_ms: u64,
}

public struct DiscordUnlinkedEvent has copy, drop {
    player: address,
    discord_id_hash: vector<u8>,
    unlinked_at_ms: u64,
}

// === Init ===

fun init(ctx: &mut TxContext) {
    // Placeholder all-zero 32-byte pubkey; AdminCap must call set_verifier_pubkey before verifying rounds.
    let zero_pubkey = x"0000000000000000000000000000000000000000000000000000000000000000";
    let admin_cap = AdminCap { id: object::new(ctx) };
    let config = GameConfig {
        id: object::new(ctx),
        verifier_pubkey: zero_pubkey,
        attestation_ttl_ms: DEFAULT_ATTESTATION_TTL_MS,
        used_rounds: table::new(ctx),
        discord_links: table::new(ctx),
        registered_players: table::new(ctx),
    };
    let leaderboard = LeaderboardRegistry {
        id: object::new(ctx),
        all_time_top: vector[],
        weekly_epoch: 0,
        weekly_top: vector[],
    };

    event::emit(PackageInitializedEvent {
        config_id: object::id(&config),
        leaderboard_id: object::id(&leaderboard),
        admin_cap_id: object::id(&admin_cap),
    });

    transfer::transfer(admin_cap, ctx.sender());
    transfer::share_object(config);
    transfer::share_object(leaderboard);
}

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(ctx);
}

// === Admin Configuration ===

public fun set_verifier_pubkey(
    _admin: &AdminCap,
    config: &mut GameConfig,
    new_pubkey: vector<u8>,
    clock: &Clock,
) {
    attestation::assert_valid_pubkey(&new_pubkey);
    let old_pubkey = config.verifier_pubkey;
    config.verifier_pubkey = new_pubkey;
    event::emit(VerifierKeyRotatedEvent {
        old_pubkey,
        new_pubkey: config.verifier_pubkey,
        updated_at_ms: clock.timestamp_ms(),
    });
}

public fun set_attestation_ttl(
    _admin: &AdminCap,
    config: &mut GameConfig,
    ttl_ms: u64,
) {
    assert!(
        ttl_ms >= MIN_ATTESTATION_TTL_MS && ttl_ms <= MAX_ATTESTATION_TTL_MS,
        EInvalidAttestationTtl,
    );
    config.attestation_ttl_ms = ttl_ms;
}

// === Player Profiles ===

#[allow(lint(self_transfer))]
public fun create_profile(
    config: &mut GameConfig,
    display_name: String,
    avatar_preset: String,
    invited_by: Option<address>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    let sender = ctx.sender();
    assert!(!config.registered_players.contains(sender), EProfileAlreadyExists);
    validate_display_name(&display_name);
    validate_avatar_preset(&avatar_preset);

    if (invited_by.is_some()) {
        let inviter = *invited_by.borrow();
        assert!(inviter != sender, EInvalidInviter);
        assert!(config.registered_players.contains(inviter), EInvalidInviter);
    };

    let now_ms = clock.timestamp_ms();
    let profile = PlayerProfile {
        id: object::new(ctx),
        owner: sender,
        display_name,
        avatar_preset,
        discord_handle: option::none(),
        discord_avatar_hash: option::none(),
        discord_id_hash: option::none(),
        total_points: 0,
        games_played: 0,
        total_correct: 0,
        best_score: 0,
        first_completed_ms: 0,
        weekly_epoch: utc_week_epoch(now_ms),
        weekly_points: 0,
        weekly_games: 0,
        weekly_total_correct: 0,
        weekly_best: 0,
        weekly_first_completed_ms: 0,
        achievements_mask: 0,
        invited_by,
        created_at_ms: now_ms,
    };

    let profile_id = object::id(&profile);
    config.registered_players.add(sender, profile_id);

    event::emit(PlayerProfileCreatedEvent {
        profile_id,
        owner: sender,
        display_name: profile.display_name,
        invited_by: profile.invited_by,
        created_at_ms: now_ms,
    });

    transfer::transfer(profile, sender);
}

public fun update_profile_preferences(
    profile: &mut PlayerProfile,
    leaderboard: &mut LeaderboardRegistry,
    display_name: String,
    avatar_preset: String,
    clock: &Clock,
    ctx: &TxContext,
) {
    assert!(profile.owner == ctx.sender(), ENotProfileOwner);
    validate_display_name(&display_name);
    validate_avatar_preset(&avatar_preset);

    profile.display_name = display_name;
    profile.avatar_preset = avatar_preset;

    sync_leaderboard_identity(leaderboard, profile, clock.timestamp_ms());
}

// === Solo Verified Round Submission ===

public fun submit_verified_round(
    config: &mut GameConfig,
    profile: &mut PlayerProfile,
    leaderboard: &mut LeaderboardRegistry,
    round_id: vector<u8>,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    bank_version: vector<u8>,
    answers_digest: vector<u8>,
    issued_at_ms: u64,
    signature: vector<u8>,
    clock: &Clock,
    ctx: &TxContext,
) {
    let sender = ctx.sender();
    assert!(profile.owner == sender, ENotProfileOwner);
    validate_round_bounds(
        &round_id,
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        &bank_version,
        &answers_digest,
    );
    assert!(!config.used_rounds.contains(round_id), ERoundAlreadyUsed);

    let now_ms = clock.timestamp_ms();
    attestation::verify_round_attestation(
        &config.verifier_pubkey,
        &signature,
        object::id_address(config),
        round_id,
        sender,
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        bank_version,
        answers_digest,
        issued_at_ms,
        now_ms,
        config.attestation_ttl_ms,
    );

    config.used_rounds.add(round_id, true);
    apply_verified_round_stats(profile, leaderboard, score, correct_count, now_ms);

    event::emit(RoundCompletedEvent {
        round_id,
        player: sender,
        is_challenge: false,
        challenge_id: option::none(),
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        bank_version,
        answers_digest,
        completed_at_ms: now_ms,
    });
}

// === Discord Salted-Hash Account Linking ===

public fun link_discord(
    config: &mut GameConfig,
    profile: &mut PlayerProfile,
    leaderboard: &mut LeaderboardRegistry,
    discord_id_hash: vector<u8>,
    discord_handle: String,
    discord_avatar_hash: String,
    issued_at_ms: u64,
    signature: vector<u8>,
    clock: &Clock,
    ctx: &TxContext,
) {
    let sender = ctx.sender();
    assert!(profile.owner == sender, ENotProfileOwner);
    assert!(discord_id_hash.length() == SHA256_LEN, EInvalidDigest);
    assert!(discord_handle.as_bytes().length() <= MAX_DISCORD_HANDLE_BYTES, EInvalidDiscordFields);
    assert!(
        discord_avatar_hash.as_bytes().length() <= MAX_DISCORD_AVATAR_BYTES,
        EInvalidDiscordFields,
    );

    if (config.discord_links.contains(discord_id_hash)) {
        let existing_owner = *config.discord_links.borrow(discord_id_hash);
        assert!(existing_owner == sender, EDiscordAlreadyLinkedToOther);
    };

    let now_ms = clock.timestamp_ms();
    attestation::verify_discord_attestation(
        &config.verifier_pubkey,
        &signature,
        object::id_address(config),
        sender,
        discord_id_hash,
        discord_handle,
        discord_avatar_hash,
        issued_at_ms,
        now_ms,
        config.attestation_ttl_ms,
    );

    // If switching to a different Discord account on this same profile, remove the prior hash first.
    if (profile.discord_id_hash.is_some()) {
        let prev_hash = *profile.discord_id_hash.borrow();
        if (prev_hash != discord_id_hash && config.discord_links.contains(prev_hash)) {
            config.discord_links.remove(prev_hash);
        };
    };

    if (!config.discord_links.contains(discord_id_hash)) {
        config.discord_links.add(discord_id_hash, sender);
    };

    profile.discord_id_hash = option::some(discord_id_hash);
    profile.discord_handle = if (discord_handle.as_bytes().length() > 0) {
        option::some(discord_handle)
    } else {
        option::none()
    };
    profile.discord_avatar_hash = if (discord_avatar_hash.as_bytes().length() > 0) {
        option::some(discord_avatar_hash)
    } else {
        option::none()
    };

    unlock_achievements(profile, ACH_DISCORD_LINKED, now_ms);
    sync_leaderboard_identity(leaderboard, profile, now_ms);

    event::emit(DiscordLinkedEvent {
        player: sender,
        discord_id_hash,
        linked_at_ms: now_ms,
    });
}

public fun unlink_discord(
    config: &mut GameConfig,
    profile: &mut PlayerProfile,
    leaderboard: &mut LeaderboardRegistry,
    clock: &Clock,
    ctx: &TxContext,
) {
    let sender = ctx.sender();
    assert!(profile.owner == sender, ENotProfileOwner);
    assert!(profile.discord_id_hash.is_some(), ENotDiscordLinked);

    let prev_hash = profile.discord_id_hash.extract();
    if (config.discord_links.contains(prev_hash)) {
        config.discord_links.remove(prev_hash);
    };
    profile.discord_handle = option::none();
    profile.discord_avatar_hash = option::none();

    let now_ms = clock.timestamp_ms();
    sync_leaderboard_identity(leaderboard, profile, now_ms);

    event::emit(DiscordUnlinkedEvent {
        player: sender,
        discord_id_hash: prev_hash,
        unlinked_at_ms: now_ms,
    });
}

// === Package-Internal Helpers for Challenge Module ===

public(package) fun consume_round_id(config: &mut GameConfig, round_id: vector<u8>) {
    assert!(!config.used_rounds.contains(round_id), ERoundAlreadyUsed);
    config.used_rounds.add(round_id, true);
}

public(package) fun verifier_pubkey(config: &GameConfig): &vector<u8> {
    &config.verifier_pubkey
}

public(package) fun attestation_ttl_ms(config: &GameConfig): u64 {
    config.attestation_ttl_ms
}

public(package) fun validate_challenge_score_bounds(
    round_id: &vector<u8>,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    answers_digest: &vector<u8>,
) {
    let dummy_bank = b"challenge";
    validate_round_bounds(
        round_id,
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        &dummy_bank,
        answers_digest,
    );
}

public(package) fun record_challenge_round(
    profile: &mut PlayerProfile,
    leaderboard: &mut LeaderboardRegistry,
    round_id: vector<u8>,
    challenge_id: address,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    bank_version: vector<u8>,
    answers_digest: vector<u8>,
    completed_at_ms: u64,
) {
    apply_verified_round_stats(profile, leaderboard, score, correct_count, completed_at_ms);
    event::emit(RoundCompletedEvent {
        round_id,
        player: profile.owner,
        is_challenge: true,
        challenge_id: option::some(challenge_id),
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        bank_version,
        answers_digest,
        completed_at_ms,
    });
}

public(package) fun grant_challenge_win_achievement(
    profile: &mut PlayerProfile,
    now_ms: u64,
) {
    unlock_achievements(profile, ACH_FIRST_CHALLENGE_WIN, now_ms);
}

// === View Helpers ===

public fun utc_week_epoch(timestamp_ms: u64): u64 {
    (timestamp_ms + THURSDAY_TO_MONDAY_OFFSET_MS) / WEEK_MS
}

public fun profile_owner(profile: &PlayerProfile): address {
    profile.owner
}

public fun profile_stats(profile: &PlayerProfile): (u64, u64, u64, u64, u64) {
    (
        profile.total_points,
        profile.games_played,
        profile.total_correct,
        profile.best_score,
        profile.achievements_mask,
    )
}

public fun profile_weekly_stats(profile: &PlayerProfile): (u64, u64, u64, u64) {
    (
        profile.weekly_epoch,
        profile.weekly_points,
        profile.weekly_games,
        profile.weekly_best,
    )
}

public fun profile_discord_info(
    profile: &PlayerProfile,
): (Option<vector<u8>>, Option<String>, Option<String>) {
    (profile.discord_id_hash, profile.discord_handle, profile.discord_avatar_hash)
}

public fun is_round_used(config: &GameConfig, round_id: vector<u8>): bool {
    config.used_rounds.contains(round_id)
}

public fun discord_owner(config: &GameConfig, discord_id_hash: vector<u8>): Option<address> {
    if (config.discord_links.contains(discord_id_hash)) {
        option::some(*config.discord_links.borrow(discord_id_hash))
    } else {
        option::none()
    }
}

public fun leaderboard_all_time_count(leaderboard: &LeaderboardRegistry): u64 {
    leaderboard.all_time_top.length()
}

public fun leaderboard_weekly_info(leaderboard: &LeaderboardRegistry): (u64, u64) {
    (leaderboard.weekly_epoch, leaderboard.weekly_top.length())
}

public fun leaderboard_entry_at(
    leaderboard: &LeaderboardRegistry,
    weekly: bool,
    idx: u64,
): (address, u64, u64, u64) {
    let entry = if (weekly) {
        &leaderboard.weekly_top[idx]
    } else {
        &leaderboard.all_time_top[idx]
    };
    (entry.player, entry.total_points, entry.games_played, entry.best_score)
}

// === Internal Logic ===

fun validate_display_name(display_name: &String) {
    let len = display_name.as_bytes().length();
    assert!(len >= 1 && len <= MAX_DISPLAY_NAME_BYTES, EInvalidDisplayName);
}

fun validate_avatar_preset(avatar_preset: &String) {
    let len = avatar_preset.as_bytes().length();
    assert!(len >= 1 && len <= MAX_AVATAR_PRESET_BYTES, EInvalidAvatarPreset);
}

fun validate_round_bounds(
    round_id: &vector<u8>,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    bank_version: &vector<u8>,
    answers_digest: &vector<u8>,
) {
    let rid_len = round_id.length();
    assert!(rid_len >= MIN_ROUND_ID_BYTES && rid_len <= MAX_ROUND_ID_BYTES, EInvalidRoundId);
    assert!(correct_count <= QUESTIONS_PER_ROUND, EInvalidCorrectCount);
    assert!(score <= MAX_ROUND_SCORE, EInvalidScore);
    assert!(score == (correct_count as u64) * POINTS_PER_CORRECT, EInvalidScore);
    assert!(accuracy_pct <= 100, EInvalidAccuracy);
    assert!(total_time_ms <= MAX_ROUND_TIME_MS, EInvalidTotalTime);
    let bv_len = bank_version.length();
    assert!(bv_len >= 1 && bv_len <= MAX_BANK_VERSION_BYTES, EInvalidBankVersion);
    assert!(answers_digest.length() == SHA256_LEN, EInvalidDigest);
}

fun apply_verified_round_stats(
    profile: &mut PlayerProfile,
    leaderboard: &mut LeaderboardRegistry,
    score: u64,
    correct_count: u8,
    now_ms: u64,
) {
    let current_week = utc_week_epoch(now_ms);

    // Update all-time stats
    profile.total_points = profile.total_points + score;
    profile.games_played = profile.games_played + 1;
    profile.total_correct = profile.total_correct + (correct_count as u64);
    if (score > profile.best_score) {
        profile.best_score = score;
    };
    if (profile.first_completed_ms == 0) {
        profile.first_completed_ms = now_ms;
    };

    // Update weekly stats (reset if profile moved into a new UTC week)
    if (profile.weekly_epoch != current_week) {
        profile.weekly_epoch = current_week;
        profile.weekly_points = score;
        profile.weekly_games = 1;
        profile.weekly_total_correct = (correct_count as u64);
        profile.weekly_best = score;
        profile.weekly_first_completed_ms = now_ms;
    } else {
        profile.weekly_points = profile.weekly_points + score;
        profile.weekly_games = profile.weekly_games + 1;
        profile.weekly_total_correct = profile.weekly_total_correct + (correct_count as u64);
        if (score > profile.weekly_best) {
            profile.weekly_best = score;
        };
        if (profile.weekly_first_completed_ms == 0) {
            profile.weekly_first_completed_ms = now_ms;
        };
    };

    // Evaluate milestone achievements
    let mut earned = ACH_FIRST_ROUND;
    if (score >= 700) {
        earned = earned | ACH_KNOWLEDGEABLE;
    };
    if (score >= 900) {
        earned = earned | ACH_EXPERT;
    };
    if (score == MAX_ROUND_SCORE) {
        earned = earned | ACH_MASTER;
    };
    if (profile.games_played >= 10) {
        earned = earned | ACH_VETERAN_10;
    };
    if (profile.games_played >= 50) {
        earned = earned | ACH_VETERAN_50;
    };
    unlock_achievements(profile, earned, now_ms);

    // Update all-time & weekly top-50 leaderboards
    let all_time_entry = LeaderboardEntry {
        player: profile.owner,
        display_name: profile.display_name,
        avatar_preset: profile.avatar_preset,
        discord_handle: profile.discord_handle,
        total_points: profile.total_points,
        games_played: profile.games_played,
        total_correct: profile.total_correct,
        best_score: profile.best_score,
        first_completed_ms: profile.first_completed_ms,
    };
    upsert_leaderboard_list(&mut leaderboard.all_time_top, all_time_entry);

    if (leaderboard.weekly_epoch != current_week) {
        leaderboard.weekly_epoch = current_week;
        leaderboard.weekly_top = vector[];
    };
    let weekly_entry = LeaderboardEntry {
        player: profile.owner,
        display_name: profile.display_name,
        avatar_preset: profile.avatar_preset,
        discord_handle: profile.discord_handle,
        total_points: profile.weekly_points,
        games_played: profile.weekly_games,
        total_correct: profile.weekly_total_correct,
        best_score: profile.weekly_best,
        first_completed_ms: profile.weekly_first_completed_ms,
    };
    upsert_leaderboard_list(&mut leaderboard.weekly_top, weekly_entry);
}

fun sync_leaderboard_identity(
    leaderboard: &mut LeaderboardRegistry,
    profile: &PlayerProfile,
    now_ms: u64,
) {
    sync_entry_identity(&mut leaderboard.all_time_top, profile);
    let current_week = utc_week_epoch(now_ms);
    if (leaderboard.weekly_epoch == current_week) {
        sync_entry_identity(&mut leaderboard.weekly_top, profile);
    };
}

fun sync_entry_identity(entries: &mut vector<LeaderboardEntry>, profile: &PlayerProfile) {
    let len = entries.length();
    let mut i = 0;
    while (i < len) {
        let entry = &mut entries[i];
        if (entry.player == profile.owner) {
            entry.display_name = profile.display_name;
            entry.avatar_preset = profile.avatar_preset;
            entry.discord_handle = profile.discord_handle;
            break
        };
        i = i + 1;
    };
}

fun unlock_achievements(profile: &mut PlayerProfile, mask_to_add: u64, now_ms: u64) {
    let newly_unlocked = mask_to_add & (profile.achievements_mask ^ mask_to_add);
    if (newly_unlocked != 0) {
        profile.achievements_mask = profile.achievements_mask | newly_unlocked;
        event::emit(AchievementUnlockedEvent {
            player: profile.owner,
            newly_unlocked_mask: newly_unlocked,
            total_mask: profile.achievements_mask,
            unlocked_at_ms: now_ms,
        });
    };
}

fun upsert_leaderboard_list(entries: &mut vector<LeaderboardEntry>, candidate: LeaderboardEntry) {
    // Remove existing entry for this player if present
    let len = entries.length();
    let mut i = 0;
    while (i < len) {
        if (entries[i].player == candidate.player) {
            entries.remove(i);
            break
        };
        i = i + 1;
    };

    // Find sorted insertion index
    let new_len = entries.length();
    let mut insert_idx = 0;
    while (insert_idx < new_len) {
        if (is_higher_ranked(&candidate, &entries[insert_idx])) {
            break
        };
        insert_idx = insert_idx + 1;
    };

    if (insert_idx < MAX_LEADERBOARD_SIZE) {
        entries.insert(candidate, insert_idx);
        if (entries.length() > MAX_LEADERBOARD_SIZE) {
            entries.pop_back();
        };
    };
}

// Exact match to SQL ranking:
//   total_points DESC, exact_average_score DESC, best_score DESC, first_completed_ms ASC, player ASC
fun is_higher_ranked(a: &LeaderboardEntry, b: &LeaderboardEntry): bool {
    if (a.total_points != b.total_points) {
        return a.total_points > b.total_points
    };

    // Compare (a.total_points / a.games_played) > (b.total_points / b.games_played) cleanly in u128
    let a_avg_num = (a.total_points as u128) * (b.games_played as u128);
    let b_avg_num = (b.total_points as u128) * (a.games_played as u128);
    if (a_avg_num != b_avg_num) {
        return a_avg_num > b_avg_num
    };

    if (a.best_score != b.best_score) {
        return a.best_score > b.best_score
    };

    if (a.first_completed_ms != b.first_completed_ms) {
        return a.first_completed_ms < b.first_completed_ms
    };

    address_lt(a.player, b.player)
}

fun address_lt(a: address, b: address): bool {
    let a_bytes = bcs::to_bytes(&a);
    let b_bytes = bcs::to_bytes(&b);
    let mut i = 0;
    while (i < 32) {
        let ab = a_bytes[i];
        let bb = b_bytes[i];
        if (ab != bb) {
            return ab < bb
        };
        i = i + 1;
    };
    false
}
