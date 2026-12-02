import { ArrowRight } from 'lucide-react';

interface HowToPlayScreenProps {
  onStartGame: () => void;
  onGoHome: () => void;
}

const RULES = [
  {
    step: '01',
    title: '10 Sui Questions Per Round',
    detail:
      'Every round pulls 10 randomized questions exclusively from the verified Sui blockchain question bank.',
  },
  {
    step: '02',
    title: 'Three Answer Options',
    detail:
      'Each question presents three options labelled A, B, and C. Option positions are shuffled every round.',
  },
  {
    step: '03',
    title: 'Five Seconds on the Clock',
    detail:
      'The five-second countdown begins immediately. Once time expires, the question locks automatically.',
  },
  {
    step: '04',
    title: '100 Points for Every Correct Answer',
    detail:
      'Correct answers earn a flat 100 points. Maximum round score is 1,000 points.',
  },
  {
    step: '05',
    title: 'Zero Points for Misses or Timeouts',
    detail:
      'Incorrect selections and unanswered timeouts earn 0 points and advance straight to the next question.',
  },
  {
    step: '06',
    title: 'Final Score & Review After Question 10',
    detail:
      'Your final score, accuracy, response times, explanations, and official references appear after question 10.',
  },
  {
    step: '07',
    title: 'Replay and Share Your Result Image',
    detail:
      'Run another round anytime or generate a 1080 × 1350 PNG result card to challenge the Sui community.',
  },
];

const TIERS = [
  { range: '1,000', label: 'Sui Master' },
  { range: '900', label: 'Sui Expert' },
  { range: '700 – 800', label: 'Sui Knowledgeable' },
  { range: '400 – 600', label: 'Getting Familiar' },
  { range: '0 – 300', label: 'Sui Beginner' },
];

export function HowToPlayScreen({
  onStartGame,
  onGoHome,
}: HowToPlayScreenProps) {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
      <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-b from-[#0A1428] to-[#060C1A] p-6 sm:p-8 shadow-[0_20px_56px_rgba(0,0,0,0.45)]">
        <div className="border-b border-white/[0.08] pb-5">
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50">
            How to Play
          </h1>
          <p className="mt-2 text-sm sm:text-base text-slate-300">
            Three options. Five seconds. Ten questions. Everything you need to know before the clock starts.
          </p>
        </div>

        <ol className="mt-6 divide-y divide-white/[0.07]">
          {RULES.map((rule) => (
            <li
              key={rule.step}
              className="flex items-start gap-4 py-4 first:pt-1 last:pb-1"
            >
              <span className="font-mono text-sm font-bold text-[#4DA2FF] tabular-nums pt-0.5 shrink-0">
                {rule.step}.
              </span>
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  {rule.title}
                </h2>
                <p className="mt-1 text-sm text-slate-400 leading-relaxed">
                  {rule.detail}
                </p>
              </div>
            </li>
          ))}
        </ol>

        {/* Scoring Tiers */}
        <div className="mt-8 border-t border-white/[0.08] pt-6">
          <h2 className="font-display text-lg font-bold text-slate-100">
            Round Performance Ranks
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Game ranks awarded based on total points out of 1,000. Response speed is tracked separately.
          </p>
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {TIERS.map((tier) => (
              <div
                key={tier.label}
                className="rounded-2xl border border-white/[0.07] bg-[#040812]/80 px-3 py-3"
              >
                <div className="font-mono text-sm font-bold text-[#4DA2FF] tabular-nums">
                  {tier.range}
                </div>
                <div className="mt-1 text-xs font-medium text-slate-200">
                  {tier.label}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3">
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
            onClick={onGoHome}
            className="inline-flex h-12 cursor-pointer items-center justify-center rounded-xl border border-white/[0.09] bg-[#040812]/80 px-5 text-sm font-semibold text-slate-300 hover:border-white/[0.2] hover:text-slate-100 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            Back to Home
          </button>
        </div>
      </section>
    </main>
  );
}
