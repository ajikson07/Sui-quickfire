import { ArrowRight, BookOpen } from 'lucide-react';
import { PageHeader, StatBar, SurfacePanel } from './ui/QuickfireUI';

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
  { range: '1,000', label: 'Sui Master', color: 'text-[#4DA2FF]' },
  { range: '900', label: 'Sui Expert', color: 'text-emerald-400' },
  { range: '700 – 800', label: 'Sui Knowledgeable', color: 'text-sky-300' },
  { range: '400 – 600', label: 'Getting Familiar', color: 'text-amber-300' },
  { range: '0 – 300', label: 'Sui Beginner', color: 'text-slate-300' },
];

export function HowToPlayScreen({
  onStartGame,
  onGoHome,
}: HowToPlayScreenProps) {
  return (
    <main className="qf-animate-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10">
      <SurfacePanel accent className="space-y-6">
        <PageHeader
          kickerIcon={<BookOpen className="h-3.5 w-3.5 shrink-0" />}
          kickerText="ARENA RULES & SCORING"
          title="How to Play"
          description="Three options. Five seconds. Ten questions. Everything you need to know before the clock starts."
          actions={
            <button
              type="button"
              onClick={onStartGame}
              className="inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] px-6 text-sm font-extrabold tracking-wide text-[#030712] shadow-[0_8px_24px_rgba(77,162,255,0.28)] hover:brightness-110 transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
            >
              <span>START QUICKFIRE</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          }
        />

        <StatBar
          columnsClassName="grid-cols-3"
          items={[
            {
              label: 'Questions',
              value: '10',
              sublabel: 'per round',
              valueClassName: 'text-[#4DA2FF]',
            },
            {
              label: 'Choices',
              value: 'A · B · C',
              sublabel: 'shuffled options',
            },
            {
              label: 'Timer',
              value: '5.0s',
              sublabel: 'per question',
              valueClassName: 'text-sky-300',
            },
          ]}
        />

        <ol className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-[#040915]/80 px-5 sm:px-6">
          {RULES.map((rule) => (
            <li
              key={rule.step}
              className="flex items-start gap-4 py-4 sm:py-5"
            >
              <span className="font-mono text-sm font-bold text-[#4DA2FF] tabular-nums pt-0.5 shrink-0">
                {rule.step}.
              </span>
              <div className="min-w-0">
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
        <div className="space-y-3 pt-2">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">
              Round Performance Ranks
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Game ranks awarded based on total points out of 1,000. Response speed is tracked separately.
            </p>
          </div>
          <StatBar
            columnsClassName="grid-cols-2 sm:grid-cols-5"
            items={TIERS.map((tier) => ({
              label: tier.label,
              value: tier.range,
              sublabel: 'points',
              valueClassName: tier.color,
            }))}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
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
            onClick={onGoHome}
            className="inline-flex min-h-[48px] cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-[#040915]/85 px-5 text-sm font-semibold text-slate-200 hover:border-white/[0.22] hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
          >
            Back to Home
          </button>
        </div>
      </SurfacePanel>
    </main>
  );
}
