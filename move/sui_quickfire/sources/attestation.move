module sui_quickfire::attestation;

use std::string::String;
use sui::bcs;
use sui::ed25519;

// === Domain Separators ===
const DOMAIN_ROUND_V1: vector<u8> = b"SUI_QUICKFIRE_ROUND_V1";
const DOMAIN_DISCORD_V1: vector<u8> = b"SUI_QUICKFIRE_DISCORD_V1";
const DOMAIN_CHALLENGE_V1: vector<u8> = b"SUI_QUICKFIRE_CHALLENGE_V1";

// === Constants ===
const MAX_CLOCK_SKEW_MS: u64 = 60_000;
const ED25519_PUBKEY_LEN: u64 = 32;
const ED25519_SIG_LEN: u64 = 64;

// === Error Codes ===
const EInvalidPubkeyLength: u64 = 100;
const EInvalidSignatureLength: u64 = 101;
const EInvalidSignature: u64 = 102;
const EAttestationFutureTimestamp: u64 = 103;
const EAttestationExpired: u64 = 104;

// === Canonical BCS Attestation Payloads ===

public struct RoundAttestation has copy, drop {
    domain: vector<u8>,
    config_id: address,
    round_id: vector<u8>,
    player: address,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    bank_version: vector<u8>,
    answers_digest: vector<u8>,
    issued_at_ms: u64,
}

public struct DiscordLinkAttestation has copy, drop {
    domain: vector<u8>,
    config_id: address,
    player: address,
    discord_id_hash: vector<u8>,
    discord_handle: String,
    discord_avatar_hash: String,
    issued_at_ms: u64,
}

public struct ChallengeScoreAttestation has copy, drop {
    domain: vector<u8>,
    config_id: address,
    challenge_id: address,
    round_id: vector<u8>,
    player: address,
    question_ids_digest: vector<u8>,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    answers_digest: vector<u8>,
    issued_at_ms: u64,
}

// === Public Verification Helpers ===

public fun assert_valid_pubkey(pubkey: &vector<u8>) {
    assert!(pubkey.length() == ED25519_PUBKEY_LEN, EInvalidPubkeyLength);
}

public fun assert_fresh_timestamp(issued_at_ms: u64, now_ms: u64, ttl_ms: u64) {
    assert!(issued_at_ms <= now_ms + MAX_CLOCK_SKEW_MS, EAttestationFutureTimestamp);
    assert!(now_ms <= issued_at_ms + ttl_ms, EAttestationExpired);
}

public fun round_attestation_bytes(
    config_id: address,
    round_id: vector<u8>,
    player: address,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    bank_version: vector<u8>,
    answers_digest: vector<u8>,
    issued_at_ms: u64,
): vector<u8> {
    let payload = RoundAttestation {
        domain: DOMAIN_ROUND_V1,
        config_id,
        round_id,
        player,
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        bank_version,
        answers_digest,
        issued_at_ms,
    };
    bcs::to_bytes(&payload)
}

public fun verify_round_attestation(
    verifier_pubkey: &vector<u8>,
    signature: &vector<u8>,
    config_id: address,
    round_id: vector<u8>,
    player: address,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    bank_version: vector<u8>,
    answers_digest: vector<u8>,
    issued_at_ms: u64,
    now_ms: u64,
    ttl_ms: u64,
) {
    assert_fresh_timestamp(issued_at_ms, now_ms, ttl_ms);
    let msg = round_attestation_bytes(
        config_id,
        round_id,
        player,
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        bank_version,
        answers_digest,
        issued_at_ms,
    );
    assert_ed25519_valid(signature, verifier_pubkey, &msg);
}

public fun discord_attestation_bytes(
    config_id: address,
    player: address,
    discord_id_hash: vector<u8>,
    discord_handle: String,
    discord_avatar_hash: String,
    issued_at_ms: u64,
): vector<u8> {
    let payload = DiscordLinkAttestation {
        domain: DOMAIN_DISCORD_V1,
        config_id,
        player,
        discord_id_hash,
        discord_handle,
        discord_avatar_hash,
        issued_at_ms,
    };
    bcs::to_bytes(&payload)
}

public fun verify_discord_attestation(
    verifier_pubkey: &vector<u8>,
    signature: &vector<u8>,
    config_id: address,
    player: address,
    discord_id_hash: vector<u8>,
    discord_handle: String,
    discord_avatar_hash: String,
    issued_at_ms: u64,
    now_ms: u64,
    ttl_ms: u64,
) {
    assert_fresh_timestamp(issued_at_ms, now_ms, ttl_ms);
    let msg = discord_attestation_bytes(
        config_id,
        player,
        discord_id_hash,
        discord_handle,
        discord_avatar_hash,
        issued_at_ms,
    );
    assert_ed25519_valid(signature, verifier_pubkey, &msg);
}

public fun challenge_attestation_bytes(
    config_id: address,
    challenge_id: address,
    round_id: vector<u8>,
    player: address,
    question_ids_digest: vector<u8>,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    answers_digest: vector<u8>,
    issued_at_ms: u64,
): vector<u8> {
    let payload = ChallengeScoreAttestation {
        domain: DOMAIN_CHALLENGE_V1,
        config_id,
        challenge_id,
        round_id,
        player,
        question_ids_digest,
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        answers_digest,
        issued_at_ms,
    };
    bcs::to_bytes(&payload)
}

public fun verify_challenge_attestation(
    verifier_pubkey: &vector<u8>,
    signature: &vector<u8>,
    config_id: address,
    challenge_id: address,
    round_id: vector<u8>,
    player: address,
    question_ids_digest: vector<u8>,
    score: u64,
    correct_count: u8,
    accuracy_pct: u8,
    total_time_ms: u64,
    answers_digest: vector<u8>,
    issued_at_ms: u64,
    now_ms: u64,
    ttl_ms: u64,
) {
    assert_fresh_timestamp(issued_at_ms, now_ms, ttl_ms);
    let msg = challenge_attestation_bytes(
        config_id,
        challenge_id,
        round_id,
        player,
        question_ids_digest,
        score,
        correct_count,
        accuracy_pct,
        total_time_ms,
        answers_digest,
        issued_at_ms,
    );
    assert_ed25519_valid(signature, verifier_pubkey, &msg);
}

fun assert_ed25519_valid(
    signature: &vector<u8>,
    verifier_pubkey: &vector<u8>,
    msg: &vector<u8>,
) {
    assert!(verifier_pubkey.length() == ED25519_PUBKEY_LEN, EInvalidPubkeyLength);
    assert!(signature.length() == ED25519_SIG_LEN, EInvalidSignatureLength);
    assert!(ed25519::ed25519_verify(signature, verifier_pubkey, msg), EInvalidSignature);
}
