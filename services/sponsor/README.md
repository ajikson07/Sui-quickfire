# SUI QUICKFIRE — Stateless Gas Sponsor Boundary (`services/sponsor`)

**Phase 2 Status:** Policy scaffolding and dry-run validation only. **No sponsor private keys are generated, stored, or funded in Phase 2.**

## Approved Move Targets & Gas Caps (Anchored to Phase A Testnet Benchmarks)

Deployed Testnet Package: `0x3ba1f51930a76edad480dc0aca9b27d214240587db41369f22a1b4e9a3841088`

| Entry Function | Measured Testnet Net (MIST) | Sponsor Cap (MIST) | Canonical Shared Objects Required |
|---|---:|---:|---|
| `quickfire::create_profile` | 5,727,456 – 5,978,256 | 12,000,000 | `GameConfig`, `Clock (0x6)` |
| `quickfire::update_profile_preferences` | 1,023,205 | 8,000,000 | `LeaderboardRegistry`, `Clock (0x6)` |
| `quickfire::submit_verified_round` | 2,551,349 – 3,995,063 | 15,000,000 | `GameConfig`, `LeaderboardRegistry`, `Clock (0x6)` |
| `quickfire::link_discord` | 3,387,349 | 15,000,000 | `GameConfig`, `LeaderboardRegistry`, `Clock (0x6)` |
| `quickfire::unlink_discord` | -1,385,212 (rebate) | 12,000,000 | `GameConfig`, `LeaderboardRegistry`, `Clock (0x6)` |
| `challenge::create_challenge` | 3,591,859 | 10,000,000 | `Clock (0x6)` |
| `challenge::accept_challenge` | 1,304,541 | 10,000,000 | `Clock (0x6)` |
| `challenge::decline_challenge` | 1,061,059 | 8,000,000 | `Clock (0x6)` |
| `challenge::submit_challenge_score` | 3,000,039 – 3,060,906 | 15,000,000 | `GameConfig`, `LeaderboardRegistry`, `Clock (0x6)` |
| `challenge::claim_challenge_win_badge` | 1,000,259 | 8,000,000 | `Clock (0x6)` |

## Blocked Operations
- Admin functions (`set_verifier_pubkey`, `set_attestation_ttl`).
- Multi-command PTBs or any `SplitCoins`, `MergeCoins`, `TransferObjects`, `Publish`, or `Upgrade` commands.
- Unlisted Move packages or mismatched `GameConfig` / `LeaderboardRegistry` object IDs.
- Gas budgets exceeding per-function caps or global `15,000,000 MIST` (`0.015 SUI`).

## Requirements for Phase 3 Activation
1. Inspect serialized PTB `TransactionKind` bytes server-side (never trust client-submitted summaries).
2. Require verified Google zkLogin session / Turnstile check and enforce stateless per-address + per-IP sliding-window quotas.
3. Fund dedicated Testnet sponsor coin objects only after approval, keeping `SPONSOR_PRIVATE_KEY` strictly in server `process.env`.
