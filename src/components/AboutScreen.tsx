import { ArrowRight } from 'lucide-react';
import { GameLogo } from './GameLogo';
import { StatBar, SurfacePanel } from './ui/QuickfireUI';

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
    <main className="qf-animate-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10">
      <SurfacePanel accent className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-5 border-b border-white/[0.08] pb-6">
          <GameLogo size="md" alt="SUI QUICKFIRE logo" />
          <div className="min-w-0">
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50 text-balance">
              About Sui Quickfire
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm sm:text-base text-slate-300 leading-relaxed">
              A fast-paced Sui ecosystem knowledge competition for community members, holders, and builders.
            </p>
          </div>
        </div>

        <StatBar
          columnsClassName="grid-cols-2 sm:grid-cols-4"
          items={[
            {
              label: 'Question Bank',
              value: questionBankCount,
              sublabel: 'verified Sui prompts',
              valueClassName: 'text-[#4DA2FF]',
            },
            {
              label: 'Round Format',
              value: '10 × 5s',
              sublabel: 'timestamp-locked',
            },
            {
              label: 'Sign-In',
              value: 'zkLogin / Discord',
              sublabel: 'or play as guest',
              valueClassName: 'text-sky-300',
            },
            {
              label: 'Rankings',
              value: 'Sui On-Chain',
              sublabel: 'verified results',
              valueClassName: 'text-emerald-400',
            },
          ]}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5 text-sm text-slate-300 leading-relaxed">
          <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5">
            <h2 className="font-display text-lg font-bold text-slate-100">
              100% Sui Ecosystem Curriculum
            </h2>
            <p className="mt-2 text-slate-400 leading-relaxed">
              {questionBankCount} questions across 5 categories—covering Sui fundamentals, DeFi, ecosystem protocols (Walrus, DeepBook, Cetus, Suilend, NAVI, Scallop, Bluefin, SuiNS, Seal), digital assets, and technical concepts—with source links on every review.
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5">
            <h2 className="font-display text-lg font-bold text-slate-100">
              Fair Scoring &amp; Clock Integrity
            </h2>
            <p className="mt-2 text-slate-400 leading-relaxed">
              Each prompt uses a strict 5-second window. Correct answers score 100 points each up to 1,000 points, with response speed tracked separately.
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5">
            <h2 className="font-display text-lg font-bold text-slate-100">
              Seamless Sign-In
            </h2>
            <p className="mt-2 text-slate-400 leading-relaxed">
              Play immediately as a guest, sign in with zkLogin for a dedicated Sui address and automatic on-chain score recording, or connect Discord to sync rounds across devices.
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#040915]/85 p-5">
            <h2 className="font-display text-lg font-bold text-slate-100">
              Leaderboards &amp; 1v1 Duels
            </h2>
            <p className="mt-2 text-slate-400 leading-relaxed">
              Verified rounds feed directly into live all-time and weekly leaderboards, plus 1v1 duels with identical question sets.
            </p>
          </div>
        </div>

        <div className="border-t border-white/[0.08] pt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onStartGame}
            className="inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold tracking-wide text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
          >
            <span>START QUICKFIRE</span>
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onGoHowToPlay}
            className="inline-flex min-h-[48px] cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-[#040915]/85 px-5 text-sm font-semibold text-slate-200 hover:border-white/[0.22] hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            Read Rules
          </button>
        </div>
      </SurfacePanel>
    </main>
  );
}
