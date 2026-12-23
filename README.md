# 🔥 Sui Quickfire — Know Sui. Beat the clock.

**Live:** https://suiquickfire.xyz · **Demo:** https://youtu.be/SDkzlFBbLUo

Sui Quickfire is a fast, competitive quiz game that turns learning the Sui ecosystem into a 50-second challenge. Built for **Clay Hackathon III**, hosted by Lofi the Yeti.

> What if learning about the Sui ecosystem felt less like studying and more like playing a game?

## 🎮 How it plays

- **10 questions, 3 options, 5 seconds each** — drawn from a 300-question bank spanning Move, DeFi, Walrus, DeepBook and Sui ecosystem milestones
- **+10 points per correct answer, 100 max** — no time bonus, answers lock in
- **Guest mode** — play a solo round instantly, no wallet, no sign-up
- **Review & learn** — final score, accuracy, response times, and a question-by-question answer review

## ⛓️ On-chain competition (Sui Testnet)

- **Google zkLogin** — sign in with a Google account, no wallet or seed phrase
- **On-chain leaderboard** — verified rounds settled directly on Sui; all-time, weekly and your position
- **Ranked 1v1 duels** — create an on-chain challenge, a rival joins from the Open Arena, both play the same 10 questions, winner takes the points
- **Gas sponsorship** — built into the ranked flow: the player signs with zkLogin while a sponsor covers the gas, so **the player pays zero SUI**. Verified live on testnet (`challenge::accept_challenge` succeeded at checkpoint 421003528; sponsor paid the full 0.001304527 SUI fee)

## 🧠 How it works

1. **Play instantly** — guest solo round, no account needed
2. **Beat the clock** — server-issued rounds (HMAC-signed tokens, answer keys stay server-side, grading is server-side)
3. **Review and learn** — score, accuracy and explanations after every round
4. **Compete on-chain** — zkLogin unlocks verified rounds, the leaderboard and 1v1 duels settled by Move contracts on Sui Testnet

## 🛠️ Tech stack

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS, Motion
- **Backend:** Express (`server.ts`), verifier service (round issuing/grading, Move-ready attestations), sponsor service (gas sponsorship)
- **Chain:** Sui Testnet, Move contracts (`move/`), `@mysten/sui`, Google zkLogin, Enoki gas sponsorship

## 📁 Repository structure

```
src/          React frontend
server.ts     Express server
services/     verifier + sponsor services
move/         Move contracts
data/         question bank
tests/        tests
public/       static assets
```

## 🚀 Run locally

Requires Node.js >= 22.18.

```bash
npm install
cp .env.example .env   # fill in your own values
npm run dev
```

```bash
npm run build   # production build
npm run lint    # type-check
```

## 🏆 Hackathon

Submitted to **Clay Hackathon III** (hosted by Lofi the Yeti, a Sui project).
Demo video: https://youtu.be/SDkzlFBbLUo

## 📄 License

All rights reserved unless otherwise stated.
