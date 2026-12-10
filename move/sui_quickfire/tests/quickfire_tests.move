#[test_only]
module sui_quickfire::quickfire_tests;

use std::string;
use sui::clock;
use sui::test_scenario::{Self as ts, Scenario};
use sui_quickfire::challenge::{Self, Challenge};
use sui_quickfire::quickfire::{Self, AdminCap, GameConfig, LeaderboardRegistry, PlayerProfile};

const ADMIN: address = @0xA11CE;
const PLAYER_1: address = @0xB0B1;
const PLAYER_2: address = @0xCA72;
const PLAYER_3: address = @0xD00D;

// 2026-12-05T00:00:00.000Z (Saturday)
const NOW_MS: u64 = 1_796_428_800_000;

const VERIFIER_PUBKEY: vector<u8> = x"18f4593b308481b256ceeec70a736420d01d8af23726c5e2694e1e553c6c7e5a";

const D_P1_1: vector<u8> = x"187777c1a6c09d4e2da02f9d10b63ff8f87d91dfd7a831d4d69c228a920f8ed2";
const SIG_SOLO_P1_900: vector<u8> = x"74631f650ac4c22b5c6971dfdf0d1a479a278d331c24f5b09092c3d3454372618a90d3138ba68413af999167263bcf576c2e61516a96551963b970c6f7e33505";

const D_P2_1: vector<u8> = x"276b9797e291356d18a3e2e9d20cd0434d70347b0895b3b4cd640bdb46f1cca0";
const SIG_SOLO_P2_1000: vector<u8> = x"830ee60fc6e361157367456b56d5a3094c5d5f7c13ffe88dd3447025efd891189ae5b70a24c787719c8e99723bbb3f2bedea6c5f2972bb709b07cbdf63278e0a";

const D_P1_2: vector<u8> = x"2d55211801d171f84beb94b56f1a6bd11393a38a0a7f08561a449180100753b6";
const SIG_SOLO_P1_500: vector<u8> = x"f86ae1fb88d3a7e44de98d2a1e3909a0e016055d51f40e2904ac8c609bdc8bdf156433bf42af163ff9973928688173c2a10f73e60313653e7fd391ff218f750b";

const DISCORD_HASH: vector<u8> = x"fb96f3d6825232cca2153be7185e50579bdc6035872e019e342d25b5f5594cdd";
const SIG_DISCORD_P1: vector<u8> = x"b82814c90ac5329e86ad8613073755e226fcc2c4f38ac019d9d23c1e60786a31eb2c914a435f8aca50201e98bbc83ab46476ab8531cd380625f3b3bc80d35b0a";
const SIG_DISCORD_P2: vector<u8> = x"2e0b52a846e1d366208488af15c7e7ecee3d84ae468be206fc0299642afb349f468419fa4677cdadc6b9282568cc20eb3bdccdc964bce32d12068062bc8eb406";

const D_C_P1: vector<u8> = x"e9012f76d2977873fd18ffec02968807515e61de0e73db80e63a250581a99645";
const SIG_CHL_P1_900: vector<u8> = x"e5101714444bc7d829494784db73a3c4a6c2ad8a1baf4d245489cb32b96ade1237418d47a8d8a28eb60b7dfc5e1753af898a64d607befe2ee92eb9f95df9aa0a";

const D_C_P2: vector<u8> = x"f72b40cbcce87d9a9b28515349247bea862470bd1e1d2635663af1a5395f5df5";
const SIG_CHL_P2_700: vector<u8> = x"39bf51cbeebd4a5af3026ff4e516701275db58044ab29cd8127787287b8e5a13fa6c35ec5590653ca717ac0a196d9e403b33a7e3b30b9c88dc5e70430f803204";

const D_T_P1: vector<u8> = x"7e59d44d43cef63ad1261bc67677d0597a986307cf5f9bff1dc1ba2e2db89964";
const SIG_CHL_P1_800: vector<u8> = x"f900d7a767c4558849375e63d805b376e613b23a367e965b431cf555161c6de658a73bdbe56444800dc8e526ef857127ff1f56c009ea89faf0acfd37b1ca2202";

const D_T_P2: vector<u8> = x"bead5bb2cfa58b6d83c99f9f7c9224f8af10a25d8cfe1306d3af6374f96a8b8b";
const SIG_CHL_P2_800: vector<u8> = x"d6c05bcb650b0b2b7e4be7123b859ffa9338a29f21400ee010b3da41cfbba685e6e13a373c37a2b5a265e58a2868d14a1862e1b0a13a464252a4a0bbd1b0ee04";

fun sample_question_ids(): vector<string::String> {
    vector[
        string::utf8(b"q01"), string::utf8(b"q02"), string::utf8(b"q03"), string::utf8(b"q04"), string::utf8(b"q05"),
        string::utf8(b"q06"), string::utf8(b"q07"), string::utf8(b"q08"), string::utf8(b"q09"), string::utf8(b"q10"),
    ]
}

fun setup_world(): Scenario {
    let mut scenario = ts::begin(ADMIN);
    quickfire::init_for_testing(scenario.ctx());

    let ctx_b = scenario.ctx_builder().set_clock_timestamp(NOW_MS);
    scenario.next_with_context(ctx_b);

    let cap = scenario.take_from_sender<AdminCap>();
    let mut cfg = scenario.take_shared<GameConfig>();
    quickfire::set_verifier_pubkey(&cap, &mut cfg, VERIFIER_PUBKEY, clock::borrow());
    scenario.return_to_sender(cap);
    ts::return_shared(cfg);
    scenario
}

fun setup_two_profiles(scenario: &mut Scenario) {
    scenario.next_tx(PLAYER_1);
    let mut cfg1 = scenario.take_shared<GameConfig>();
    quickfire::create_profile(
        &mut cfg1,
        string::utf8(b"Alice"),
        string::utf8(b"preset_1"),
        option::none(),
        clock::borrow(),
        scenario.ctx(),
    );
    ts::return_shared(cfg1);

    scenario.next_tx(PLAYER_2);
    let mut cfg2 = scenario.take_shared<GameConfig>();
    quickfire::create_profile(
        &mut cfg2,
        string::utf8(b"Bob"),
        string::utf8(b"preset_2"),
        option::some(PLAYER_1),
        clock::borrow(),
        scenario.ctx(),
    );
    ts::return_shared(cfg2);
}

fun setup_challenge_world(): Scenario {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    scenario.next_tx(PLAYER_1);
    let p1 = scenario.take_from_sender<PlayerProfile>();
    challenge::create_challenge(
        &p1,
        sample_question_ids(),
        string::utf8(b"v1"),
        option::some(PLAYER_2),
        clock::borrow(),
        scenario.ctx(),
    );
    scenario.return_to_sender(p1);
    scenario
}

#[test]
fun test_utc_week_epoch_monday_boundary() {
    // 2026-12-06T23:59:59.999Z (Sunday) vs 2026-12-07T00:00:00.000Z (Monday)
    let sunday_end_ms = 1_796_601_599_999u64;
    let monday_start_ms = 1_796_601_600_000u64;
    let w_sun = quickfire::utc_week_epoch(sunday_end_ms);
    let w_mon = quickfire::utc_week_epoch(monday_start_ms);
    assert!(w_mon == w_sun + 1);
}

#[test]
fun test_profile_creation_and_preferences() {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    scenario.next_tx(PLAYER_1);
    let mut p1 = scenario.take_from_sender<PlayerProfile>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    assert!(quickfire::profile_owner(&p1) == PLAYER_1);

    quickfire::update_profile_preferences(
        &mut p1,
        &mut lb,
        string::utf8(b"AliceSui"),
        string::utf8(b"preset_4"),
        clock::borrow(),
        scenario.ctx(),
    );
    let (pts, games, correct, best, mask) = quickfire::profile_stats(&p1);
    assert!(pts == 0 && games == 0 && correct == 0 && best == 0 && mask == 0);

    scenario.return_to_sender(p1);
    ts::return_shared(lb);
    scenario.end();
}

#[test, expected_failure(abort_code = 201, location = sui_quickfire::quickfire)]
fun test_duplicate_profile_rejected() {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    quickfire::create_profile(
        &mut cfg,
        string::utf8(b"Alice2"),
        string::utf8(b"preset_1"),
        option::none(),
        clock::borrow(),
        scenario.ctx(),
    );
    ts::return_shared(cfg);
    scenario.end();
}

#[test, expected_failure(abort_code = 202, location = sui_quickfire::quickfire)]
fun test_self_invite_rejected() {
    let mut scenario = setup_world();
    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    quickfire::create_profile(
        &mut cfg,
        string::utf8(b"Alice"),
        string::utf8(b"preset_1"),
        option::some(PLAYER_1),
        clock::borrow(),
        scenario.ctx(),
    );
    ts::return_shared(cfg);
    scenario.end();
}

#[test]
fun test_verified_solo_round_leaderboard_and_achievements() {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    // P1 completes round with 900 -> First Round (1) | Knowledgeable (2) | Expert (4) = 7
    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();
    quickfire::submit_verified_round(
        &mut cfg,
        &mut p1,
        &mut lb,
        b"round_p1_0001",
        900,
        9,
        90,
        21500,
        b"v1",
        D_P1_1,
        NOW_MS,
        SIG_SOLO_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );
    assert!(quickfire::is_round_used(&cfg, b"round_p1_0001"));
    let (pts1, games1, corr1, best1, mask1) = quickfire::profile_stats(&p1);
    assert!(pts1 == 900 && games1 == 1 && corr1 == 9 && best1 == 900 && mask1 == 7);
    scenario.return_to_sender(p1);

    // P2 completes round with 1000 -> mask = 1 | 2 | 4 | 8 = 15, overtakes P1 on leaderboard
    scenario.next_tx(PLAYER_2);
    let mut p2 = scenario.take_from_sender<PlayerProfile>();
    quickfire::submit_verified_round(
        &mut cfg,
        &mut p2,
        &mut lb,
        b"round_p2_0001",
        1000,
        10,
        100,
        18200,
        b"v1",
        D_P2_1,
        NOW_MS,
        SIG_SOLO_P2_1000,
        clock::borrow(),
        scenario.ctx(),
    );
    let (_, _, _, _, mask2) = quickfire::profile_stats(&p2);
    assert!(mask2 == 15);
    assert!(quickfire::leaderboard_all_time_count(&lb) == 2);
    let (top_addr, top_pts, _, _) = quickfire::leaderboard_entry_at(&lb, false, 0);
    assert!(top_addr == PLAYER_2 && top_pts == 1000);
    scenario.return_to_sender(p2);

    // P1 submits second round (500) -> total 1400, overtakes P2 on both all-time and weekly
    scenario.next_tx(PLAYER_1);
    let mut p1_again = scenario.take_from_sender<PlayerProfile>();
    quickfire::submit_verified_round(
        &mut cfg,
        &mut p1_again,
        &mut lb,
        b"round_p1_0002",
        500,
        5,
        50,
        32000,
        b"v1",
        D_P1_2,
        NOW_MS,
        SIG_SOLO_P1_500,
        clock::borrow(),
        scenario.ctx(),
    );
    let (new_top_addr, new_top_pts, new_games, new_best) = quickfire::leaderboard_entry_at(&lb, false, 0);
    assert!(new_top_addr == PLAYER_1 && new_top_pts == 1400 && new_games == 2 && new_best == 900);
    let (w_top_addr, w_top_pts, _, _) = quickfire::leaderboard_entry_at(&lb, true, 0);
    assert!(w_top_addr == PLAYER_1 && w_top_pts == 1400);

    scenario.return_to_sender(p1_again);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test, expected_failure(abort_code = 102, location = sui_quickfire::attestation)]
fun test_invalid_signature_rejected() {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();

    // Claim score 1000 / 10 correct with signature for 900 / 9 correct
    quickfire::submit_verified_round(
        &mut cfg,
        &mut p1,
        &mut lb,
        b"round_p1_0001",
        1000,
        10,
        100,
        21500,
        b"v1",
        D_P1_1,
        NOW_MS,
        SIG_SOLO_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );

    scenario.return_to_sender(p1);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test, expected_failure(abort_code = 212, location = sui_quickfire::quickfire)]
fun test_round_replay_rejected() {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();

    quickfire::submit_verified_round(
        &mut cfg,
        &mut p1,
        &mut lb,
        b"round_p1_0001",
        900,
        9,
        90,
        21500,
        b"v1",
        D_P1_1,
        NOW_MS,
        SIG_SOLO_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );

    // Replay same round_id + valid signature
    quickfire::submit_verified_round(
        &mut cfg,
        &mut p1,
        &mut lb,
        b"round_p1_0001",
        900,
        9,
        90,
        21500,
        b"v1",
        D_P1_1,
        NOW_MS,
        SIG_SOLO_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );

    scenario.return_to_sender(p1);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test, expected_failure(abort_code = 104, location = sui_quickfire::attestation)]
fun test_expired_attestation_rejected() {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    // Advance clock past 15-min TTL (900_000 ms)
    scenario.next_tx(PLAYER_1);
    let ctx_b = scenario.ctx_builder().set_clock_timestamp(NOW_MS + 900_001);
    scenario.next_with_context(ctx_b);

    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();

    quickfire::submit_verified_round(
        &mut cfg,
        &mut p1,
        &mut lb,
        b"round_p1_0001",
        900,
        9,
        90,
        21500,
        b"v1",
        D_P1_1,
        NOW_MS,
        SIG_SOLO_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );

    scenario.return_to_sender(p1);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test, expected_failure(abort_code = 206, location = sui_quickfire::quickfire)]
fun test_tampered_score_math_rejected() {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();

    quickfire::submit_verified_round(
        &mut cfg,
        &mut p1,
        &mut lb,
        b"round_p1_0001",
        950,
        9,
        90,
        21500,
        b"v1",
        D_P1_1,
        NOW_MS,
        SIG_SOLO_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );

    scenario.return_to_sender(p1);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test]
fun test_discord_link_conflict_and_unlink() {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();

    quickfire::link_discord(
        &mut cfg,
        &mut p1,
        &mut lb,
        DISCORD_HASH,
        string::utf8(b"alice_sui"),
        string::utf8(b"av_1"),
        NOW_MS,
        SIG_DISCORD_P1,
        clock::borrow(),
        scenario.ctx(),
    );
    assert!(quickfire::discord_owner(&cfg, DISCORD_HASH) == option::some(PLAYER_1));
    let (_, _, _, _, mask) = quickfire::profile_stats(&p1);
    assert!((mask & (1 << 7)) != 0);

    quickfire::unlink_discord(&mut cfg, &mut p1, &mut lb, clock::borrow(), scenario.ctx());
    assert!(quickfire::discord_owner(&cfg, DISCORD_HASH).is_none());
    scenario.return_to_sender(p1);

    // After P1 unlinks, P2 can link the same Discord hash cleanly
    scenario.next_tx(PLAYER_2);
    let mut p2 = scenario.take_from_sender<PlayerProfile>();
    quickfire::link_discord(
        &mut cfg,
        &mut p2,
        &mut lb,
        DISCORD_HASH,
        string::utf8(b"alice_sui"),
        string::utf8(b"av_1"),
        NOW_MS,
        SIG_DISCORD_P2,
        clock::borrow(),
        scenario.ctx(),
    );
    assert!(quickfire::discord_owner(&cfg, DISCORD_HASH) == option::some(PLAYER_2));

    scenario.return_to_sender(p2);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test, expected_failure(abort_code = 213, location = sui_quickfire::quickfire)]
fun test_discord_duplicate_link_rejected() {
    let mut scenario = setup_world();
    setup_two_profiles(&mut scenario);

    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();
    quickfire::link_discord(
        &mut cfg,
        &mut p1,
        &mut lb,
        DISCORD_HASH,
        string::utf8(b"alice_sui"),
        string::utf8(b"av_1"),
        NOW_MS,
        SIG_DISCORD_P1,
        clock::borrow(),
        scenario.ctx(),
    );
    scenario.return_to_sender(p1);

    scenario.next_tx(PLAYER_2);
    let mut p2 = scenario.take_from_sender<PlayerProfile>();
    quickfire::link_discord(
        &mut cfg,
        &mut p2,
        &mut lb,
        DISCORD_HASH,
        string::utf8(b"alice_sui"),
        string::utf8(b"av_1"),
        NOW_MS,
        SIG_DISCORD_P2,
        clock::borrow(),
        scenario.ctx(),
    );

    scenario.return_to_sender(p2);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test]
fun test_challenge_full_lifecycle_creator_wins() {
    let mut scenario = setup_challenge_world();

    scenario.next_tx(PLAYER_2);
    let mut ch = scenario.take_shared<Challenge>();
    let p2 = scenario.take_from_sender<PlayerProfile>();
    challenge::accept_challenge(&mut ch, &p2, clock::borrow(), scenario.ctx());
    let (st_after_accept, _, opp_opt) = challenge::challenge_status(&ch);
    assert!(st_after_accept == 1 && opp_opt == option::some(PLAYER_2));
    scenario.return_to_sender(p2);
    ts::return_shared(ch);

    // Creator submits 900
    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut ch1 = scenario.take_shared<Challenge>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();
    challenge::submit_challenge_score(
        &mut cfg,
        &mut ch1,
        &mut p1,
        &mut lb,
        b"chl_round_p1",
        900,
        9,
        90,
        20000,
        D_C_P1,
        NOW_MS,
        SIG_CHL_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );
    scenario.return_to_sender(p1);
    ts::return_shared(ch1);

    // Opponent submits 700 -> Completed, Creator wins (1)
    scenario.next_tx(PLAYER_2);
    let mut ch2 = scenario.take_shared<Challenge>();
    let mut p2_play = scenario.take_from_sender<PlayerProfile>();
    challenge::submit_challenge_score(
        &mut cfg,
        &mut ch2,
        &mut p2_play,
        &mut lb,
        b"chl_round_p2",
        700,
        7,
        70,
        25000,
        D_C_P2,
        NOW_MS,
        SIG_CHL_P2_700,
        clock::borrow(),
        scenario.ctx(),
    );
    let (st_done, winner, _) = challenge::challenge_status(&ch2);
    assert!(st_done == 3 && winner == 1);
    let (c_score, o_score) = challenge::challenge_scores(&ch2);
    assert!(c_score == option::some(900) && o_score == option::some(700));
    scenario.return_to_sender(p2_play);

    // Creator claims challenge win badge (bit 6 = 64)
    scenario.next_tx(PLAYER_1);
    let mut p1_claim = scenario.take_from_sender<PlayerProfile>();
    challenge::claim_challenge_win_badge(&ch2, &mut p1_claim, clock::borrow(), scenario.ctx());
    let (_, _, _, _, mask1) = quickfire::profile_stats(&p1_claim);
    assert!((mask1 & (1 << 6)) != 0);
    scenario.return_to_sender(p1_claim);

    ts::return_shared(ch2);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test]
fun test_challenge_tie() {
    let mut scenario = setup_challenge_world();

    scenario.next_tx(PLAYER_2);
    let mut ch = scenario.take_shared<Challenge>();
    let p2 = scenario.take_from_sender<PlayerProfile>();
    challenge::accept_challenge(&mut ch, &p2, clock::borrow(), scenario.ctx());
    scenario.return_to_sender(p2);
    ts::return_shared(ch);

    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut ch1 = scenario.take_shared<Challenge>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();
    challenge::submit_challenge_score(
        &mut cfg,
        &mut ch1,
        &mut p1,
        &mut lb,
        b"chl_tie_p1",
        800,
        8,
        80,
        22000,
        D_T_P1,
        NOW_MS,
        SIG_CHL_P1_800,
        clock::borrow(),
        scenario.ctx(),
    );
    scenario.return_to_sender(p1);
    ts::return_shared(ch1);

    scenario.next_tx(PLAYER_2);
    let mut ch2 = scenario.take_shared<Challenge>();
    let mut p2_play = scenario.take_from_sender<PlayerProfile>();
    challenge::submit_challenge_score(
        &mut cfg,
        &mut ch2,
        &mut p2_play,
        &mut lb,
        b"chl_tie_p2",
        800,
        8,
        80,
        24000,
        D_T_P2,
        NOW_MS,
        SIG_CHL_P2_800,
        clock::borrow(),
        scenario.ctx(),
    );
    let (st_done, winner, _) = challenge::challenge_status(&ch2);
    assert!(st_done == 3 && winner == 3); // WINNER_TIE = 3

    scenario.return_to_sender(p2_play);
    ts::return_shared(ch2);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test, expected_failure(abort_code = 303, location = sui_quickfire::challenge)]
fun test_challenge_self_accept_rejected() {
    let mut scenario = setup_challenge_world();
    scenario.next_tx(PLAYER_1);
    let mut ch = scenario.take_shared<Challenge>();
    let p1 = scenario.take_from_sender<PlayerProfile>();
    challenge::accept_challenge(&mut ch, &p1, clock::borrow(), scenario.ctx());
    scenario.return_to_sender(p1);
    ts::return_shared(ch);
    scenario.end();
}

#[test, expected_failure(abort_code = 312, location = sui_quickfire::challenge)]
fun test_challenge_double_submit_rejected() {
    let mut scenario = setup_challenge_world();

    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut ch = scenario.take_shared<Challenge>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();

    challenge::submit_challenge_score(
        &mut cfg,
        &mut ch,
        &mut p1,
        &mut lb,
        b"chl_round_p1",
        900,
        9,
        90,
        20000,
        D_C_P1,
        NOW_MS,
        SIG_CHL_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );

    // Double submit by creator
    challenge::submit_challenge_score(
        &mut cfg,
        &mut ch,
        &mut p1,
        &mut lb,
        b"chl_round_p1",
        900,
        9,
        90,
        20000,
        D_C_P1,
        NOW_MS,
        SIG_CHL_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );

    scenario.return_to_sender(p1);
    ts::return_shared(ch);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test, expected_failure(abort_code = 307, location = sui_quickfire::challenge)]
fun test_challenge_wrong_target_rejected() {
    let mut scenario = setup_challenge_world();

    scenario.next_tx(PLAYER_3);
    let mut cfg = scenario.take_shared<GameConfig>();
    quickfire::create_profile(
        &mut cfg,
        string::utf8(b"Mallory"),
        string::utf8(b"preset_3"),
        option::none(),
        clock::borrow(),
        scenario.ctx(),
    );
    ts::return_shared(cfg);

    scenario.next_tx(PLAYER_3);
    let mut ch = scenario.take_shared<Challenge>();
    let p3 = scenario.take_from_sender<PlayerProfile>();
    challenge::accept_challenge(&mut ch, &p3, clock::borrow(), scenario.ctx());

    scenario.return_to_sender(p3);
    ts::return_shared(ch);
    scenario.end();
}

#[test, expected_failure(abort_code = 310, location = sui_quickfire::challenge)]
fun test_challenge_decline_blocks_play() {
    let mut scenario = setup_challenge_world();

    scenario.next_tx(PLAYER_2);
    let mut ch = scenario.take_shared<Challenge>();
    challenge::decline_challenge(&mut ch, clock::borrow(), scenario.ctx());
    ts::return_shared(ch);

    scenario.next_tx(PLAYER_1);
    let mut cfg = scenario.take_shared<GameConfig>();
    let mut lb = scenario.take_shared<LeaderboardRegistry>();
    let mut ch1 = scenario.take_shared<Challenge>();
    let mut p1 = scenario.take_from_sender<PlayerProfile>();
    challenge::submit_challenge_score(
        &mut cfg,
        &mut ch1,
        &mut p1,
        &mut lb,
        b"chl_round_p1",
        900,
        9,
        90,
        20000,
        D_C_P1,
        NOW_MS,
        SIG_CHL_P1_900,
        clock::borrow(),
        scenario.ctx(),
    );

    scenario.return_to_sender(p1);
    ts::return_shared(ch1);
    ts::return_shared(cfg);
    ts::return_shared(lb);
    scenario.end();
}

#[test, expected_failure(abort_code = 306, location = sui_quickfire::challenge)]
fun test_challenge_expired_rejected() {
    let mut scenario = setup_challenge_world();

    // Advance past 7-day challenge TTL (604_800_000 ms + prior tx ms increments)
    scenario.next_tx(PLAYER_2);
    let ctx_b = scenario.ctx_builder().set_clock_timestamp(NOW_MS + 604_800_010);
    scenario.next_with_context(ctx_b);

    let mut ch = scenario.take_shared<Challenge>();
    let p2 = scenario.take_from_sender<PlayerProfile>();
    challenge::accept_challenge(&mut ch, &p2, clock::borrow(), scenario.ctx());

    scenario.return_to_sender(p2);
    ts::return_shared(ch);
    scenario.end();
}
