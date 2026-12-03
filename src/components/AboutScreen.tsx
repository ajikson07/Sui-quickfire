import { ArrowRight } from 'lucide-react';
import { GameLogo } from './GameLogo';

interface AboutScreenProps {
  questionBankCount: number;
  onStartGame: () => void;
  onGoHowToPlay: () => void;
}

export function AboutScreen({
  questionBankCount,
  onStartGame,
  onGoHowToPlay,
}: AboutScreenProps) {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
      <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 space-y-6 shadow-[0_20px_56px_rgba(0,0,0,0.45)]">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 border-b border-white/[0.08] pb-5">
          <GameLogo size="md" alt="SUI QUICKFIRE logo" />
          <div>
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50">
              About SUI QUICKFIRE
            </h1>
            <p className="mt-1.5 text-sm sm:text-base text-slate-300 leading-relaxed">
              A Sui-exclusive speed knowledge competition built for the wider Sui community, holders, collectors, DeFi users, and builders.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm text-slate-300 leading-relaxed">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">
              100% Sui Ecosystem Curriculum
            </h2>
            <p className="mt-2 text-slate-400">
              Every question in the {questionBankCount}-question bank spans 5 balanced categories—covering Sui fundamentals, ecosystem projects &amp; apps (Walrus, DeepBook, Cetus, Suilend, NAVI, Scallop, Bluefin, SuiNS, Seal, and more), everyday DeFi &amp; digital assets, community developments, and accessible technical knowledge—with source citations on every round.
            </p>
          </div>

          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">
              Transparent Scoring &amp; Clock Integrity
            </h2>
            <p className="mt-2 text-slate-400">
              Each answer window uses an exact 5,000-millisecond timestamp deadline rather than frame counts. Correct answers score 100 points each up to 1,000 points, with response times tracked separately so scoring remains clear and predictable.
            </p>
          </div>

          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">
              Discord Identity &amp; Persistent Records
            </h2>
            <p className="mt-2 text-slate-400">
              Visitors can play immediately as guests with local history, or connect Discord using minimal `identify` permissions to create a persistent player profile, store server-verified round records across devices, and optionally migrate local guest history.
            </p>
          </div>

          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">
              Leaderboards &amp; 1v1 Challenges
            </h2>
            <p className="mt-2 text-slate-400">
              Server-verified rounds feed directly into live all-time and weekly leaderboards as well as head-to-head 1v1 friend challenges with locked shared question sets and side-by-side result comparisons.
            </p>
          </div>
        </div>

        <div className="border-t border-white/[0.08] pt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onStartGame}
            className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold tracking-wide text-[#040812] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
          >
            <span>START QUICKFIRE</span>
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onGoHowToPlay}
            className="inline-flex h-12 cursor-pointer items-center justify-center rounded-xl border border-white/[0.09] bg-[#040812]/80 px-5 text-sm font-semibold text-slate-300 hover:border-white/[0.2] hover:text-slate-100 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            Read Rules
          </button>
        </div>
      </section>
    </main>
  );
}
