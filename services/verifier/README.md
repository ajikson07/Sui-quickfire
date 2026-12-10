# SUI QUICKFIRE — Stateless Answer-Verification Service (`services/verifier`)

Independent, database-free Express service that keeps quiz answer keys on the server, issues HMAC-signed round tokens, grades player submissions, and signs canonical BCS Ed25519 attestations compatible with the deployed Phase A Sui Move contracts (`sui_quickfire::attestation`, `quickfire`, `challenge`).

## Endpoints
- `GET /health` — Service status, deployed Testnet package/config IDs, active question bank version/counts, and active Ed25519 `verifierPubkeyHex`.
- `GET /v1/questions/public` — Sanitized public question catalog (`id`, `question`, `options`, `category`, `subcategory`, `difficulty`, `projectName`). Strips `correctIndex`, `explanation`, `sourceUrl`, `verifiedDate`.
- `POST /v1/rounds/issue` — Issues a 10-question round and an HMAC-SHA256 `roundToken` bound to `roundId`, `questionIds`, per-question `optionOrders`, `bankVersion`, `mode`, `playerAddress`, `challengeId`, `iat`, and `exp`. Omits `originalIndex` and answers from the response.
- `POST /v1/rounds/verify` — Validates `roundToken`, player/challenge bindings, and submitted answers; computes the authoritative score (`100` pts/correct, `5000ms` cutoff) using private server answers; returns the `RoundResult` and (for `solo_ranked` / `challenge`) a Move-ready BCS Ed25519 `attestation`.

## Question Bank Migration Path (Phase 3–4)
The existing 340-question bank (`src/data/suiQuestions.ts` + `src/data/questions/*.ts`) remains untouched during Phase 2 so current gameplay keeps working. In Phase 3–4:
1. Build scripts / frontend bundles will consume only `getPublicQuestionCatalog()` output (or fetch issued questions directly from `POST /v1/rounds/issue`).
2. `src/data/questions/*` (`correctIndex`, `explanation`, `sourceUrl`) will be imported only server-side inside `services/verifier/`, eliminating answer keys from client JS bundles and source maps.
3. Guest practice can either continue grading via `POST /v1/rounds/verify` (`mode: "solo_practice"`, `attestation: null`) or keep local offline practice as configured in Phase 3.

## Replay Protection & Stateless Limitation
- **On-chain enforcement:** `GameConfig.used_rounds` rejects duplicate `round_id` submissions (`ERoundAlreadyUsed`), and `Challenge` rejects double submissions per participant (`EAlreadySubmittedAttempt`).
- **Challenge `roundId` binding:** Challenge tokens deterministically derive `roundId = "chl_" + sha256("sui_quickfire_chl_round_v1:" + challengeId + ":" + playerAddress).slice(0, 12 bytes)`, so issuing multiple tokens for the same `(challengeId, player)` always yields the same on-chain `round_id`.
- **Stateless verifier limitation:** Without a persistent database, a multi-instance verifier cannot globally block two `/v1/rounds/verify` calls with the same `roundToken` before the first attestation is committed on-chain. Single-instance deployments mitigate immediate re-grading via `EphemeralTokenReplayGuard`, while Phase 3 should pair `/v1/rounds/verify` directly with sponsored submission (or require a pre-reveal answer commitment) so players cannot cherry-pick across multiple instances before submitting.
