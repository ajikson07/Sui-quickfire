import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  LogOut,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import {
  QUESTION_DURATION_MS,
  TRANSITION_DELAY_MS,
  createDeadline,
  formatSeconds,
  getCountdownSnapshot,
} from '../engine/countdown';
import { QUESTIONS_PER_ROUND } from '../engine/scoring';
import { validateAnswerSubmission } from '../engine/validator';
import type {
  AnswerRecord,
  OptionLabel,
  PresentedQuestion,
} from '../types/game';
import { soundFx } from '../utils/audio';
import { GameLogo } from './GameLogo';

interface GameplayArenaProps {
  roundKey: number;
  questions: PresentedQuestion[];
  isChallengeMatch?: boolean;
  isMuted: boolean;
  onToggleMute: () => void;
  onCompleteRound: (records: AnswerRecord[]) => void;
  onExit: () => void;
}

const RING_RADIUS = 38;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function GameplayArena({
  roundKey,
  questions,
  isChallengeMatch = false,
  isMuted,
  onToggleMute,
  onCompleteRound,
  onExit,
}: GameplayArenaProps) {
  const [questionIndex, setQuestionIndex] = useState(0);
  const [records, setRecords] = useState<AnswerRecord[]>([]);
  const [remainingMs, setRemainingMs] = useState(QUESTION_DURATION_MS);
  const [isUrgent, setIsUrgent] = useState(false);
  const [activeFeedback, setActiveFeedback] = useState<AnswerRecord | null>(
    null,
  );
  const [confirmQuitChallenge, setConfirmQuitChallenge] = useState(false);

  // Refs for timestamp accuracy, duplicate-submission locks, and timer cleanup
  const startTimeRef = useRef<number>(0);
  const deadlineRef = useRef<number>(0);
  const lockedRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const expiryTimerRef = useRef<number | null>(null);
  const transitionTimerRef = useRef<number | null>(null);
  const recordsRef = useRef<AnswerRecord[]>([]);
  const lastUrgentSecondRef = useRef<number>(-1);
  const isMountedRef = useRef<boolean>(true);

  const currentQuestion = questions[questionIndex];
  const currentScore = records.reduce((sum, r) => sum + r.pointsEarned, 0);

  const clearAllTimers = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (expiryTimerRef.current !== null) {
      window.clearTimeout(expiryTimerRef.current);
      expiryTimerRef.current = null;
    }
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearAllTimers();
    };
  }, [clearAllTimers]);

  useEffect(() => {
    clearAllTimers();
    recordsRef.current = [];
    setRecords([]);
    setQuestionIndex(0);
    setActiveFeedback(null);
    setRemainingMs(QUESTION_DURATION_MS);
    setIsUrgent(false);
    lockedRef.current = false;
    lastUrgentSecondRef.current = -1;
  }, [roundKey, clearAllTimers]);

  useEffect(() => {
    const isRoundInProgress =
      isChallengeMatch &&
      questions.length > 0 &&
      !(activeFeedback && questionIndex >= questions.length - 1);
    if (!isRoundInProgress) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [activeFeedback, isChallengeMatch, questionIndex, questions.length]);

  const finalizeQuestion = useCallback(
    (selectedLabel: OptionLabel | null, submissionTimestamp: number) => {
      if (lockedRef.current || !isMountedRef.current) return;
      lockedRef.current = true;

      clearAllTimers();

      const q = questions[questionIndex];
      if (!q) return;

      const elapsedMs = submissionTimestamp - startTimeRef.current;

      const record = validateAnswerSubmission({
        presentedQuestion: q,
        selectedLabel,
        elapsedMs,
      });

      if (record.outcome === 'correct') {
        soundFx.playCorrect();
      } else if (record.outcome === 'incorrect') {
        soundFx.playIncorrect();
      } else {
        soundFx.playTimeout();
      }

      const nextRecords = [...recordsRef.current, record];
      recordsRef.current = nextRecords;
      setRecords(nextRecords);
      setActiveFeedback(record);

      if (record.outcome === 'timeout') {
        setRemainingMs(0);
        setIsUrgent(true);
      }

      transitionTimerRef.current = window.setTimeout(() => {
        if (!isMountedRef.current) return;

        const nextIndex = questionIndex + 1;
        if (nextIndex >= questions.length) {
          soundFx.playRoundComplete();
          onCompleteRound(nextRecords);
        } else {
          setActiveFeedback(null);
          setRemainingMs(QUESTION_DURATION_MS);
          setIsUrgent(false);
          setQuestionIndex(nextIndex);
        }
      }, TRANSITION_DELAY_MS);
    },
    [clearAllTimers, onCompleteRound, questionIndex, questions],
  );

  // Strict timestamp-driven 5.0s countdown
  useEffect(() => {
    if (!currentQuestion) return;

    clearAllTimers();
    lockedRef.current = false;
    lastUrgentSecondRef.current = -1;

    const now = performance.now();
    const deadline = createDeadline(now);
    startTimeRef.current = now;
    deadlineRef.current = deadline;
    setRemainingMs(QUESTION_DURATION_MS);
    setIsUrgent(false);

    expiryTimerRef.current = window.setTimeout(() => {
      finalizeQuestion(null, deadline + 1);
    }, QUESTION_DURATION_MS);

    const tick = () => {
      if (lockedRef.current || !isMountedRef.current) return;
      const currentNow = performance.now();
      const snapshot = getCountdownSnapshot(
        startTimeRef.current,
        deadlineRef.current,
        currentNow,
      );

      setRemainingMs(snapshot.remainingMs);
      setIsUrgent(snapshot.isUrgent);

      // Subtle tick on entering final 2 seconds and final 1 second
      if (snapshot.isUrgent) {
        const secondBucket = snapshot.remainingMs <= 1000 ? 1 : 2;
        if (secondBucket !== lastUrgentSecondRef.current) {
          lastUrgentSecondRef.current = secondBucket;
          soundFx.playTick();
        }
      }

      if (snapshot.isExpired) {
        finalizeQuestion(null, currentNow);
        return;
      }

      rafIdRef.current = requestAnimationFrame(tick);
    };

    rafIdRef.current = requestAnimationFrame(tick);

    return () => {
      clearAllTimers();
    };
  }, [questionIndex, roundKey, currentQuestion, clearAllTimers, finalizeQuestion]);

  const handleSelectOption = useCallback(
    (label: OptionLabel) => {
      if (lockedRef.current) return;
      const now = performance.now();
      if (now > deadlineRef.current) {
        finalizeQuestion(null, now);
        return;
      }
      finalizeQuestion(label, now);
    },
    [finalizeQuestion],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        if (isChallengeMatch) {
          setConfirmQuitChallenge((prev) => !prev);
          return;
        }
        clearAllTimers();
        onExit();
        return;
      }

      if (lockedRef.current) return;

      const key = event.key.toUpperCase();
      if (key === 'A' || key === '1') {
        event.preventDefault();
        handleSelectOption('A');
      } else if (key === 'B' || key === '2') {
        event.preventDefault();
        handleSelectOption('B');
      } else if (key === 'C' || key === '3') {
        event.preventDefault();
        handleSelectOption('C');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [clearAllTimers, handleSelectOption, isChallengeMatch, onExit]);

  if (!currentQuestion) {
    return null;
  }

  const progressRatio = Math.max(
    0,
    Math.min(1, remainingMs / QUESTION_DURATION_MS),
  );
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progressRatio);
  const isLocked = activeFeedback !== null;
  const isFinalSecond = remainingMs > 0 && remainingMs <= 1000;

  const ringStrokeColor = activeFeedback
    ? activeFeedback.outcome === 'correct'
      ? '#10B981'
      : activeFeedback.outcome === 'incorrect'
        ? '#F43F5E'
        : '#F59E0B'
    : isFinalSecond
      ? '#F43F5E'
      : isUrgent
        ? '#F59E0B'
        : '#4DA2FF';

  return (
    <div className="relative min-h-[100dvh] flex flex-col bg-[#040812] text-slate-50 select-none overflow-hidden">
      {/* Subtle top Sui ambient radial light */}
      <div className="pointer-events-none absolute -top-28 left-1/2 -translate-x-1/2 h-80 w-[640px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(77,162,255,0.12)_0%,transparent_70%)]" />

      {/* Top Gameplay HUD */}
      <header className="relative z-10 mx-auto w-full max-w-3xl px-4 pt-4 pb-2 sm:px-6 sm:pt-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <GameLogo size="xs" decorative />
            <span className="font-mono text-sm sm:text-base font-bold text-slate-100 tabular-nums shrink-0">
              {questionIndex + 1} / {QUESTIONS_PER_ROUND}
            </span>
            <span className="text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="text-xs sm:text-sm text-slate-400 truncate">
              {isChallengeMatch
                ? `Challenge · ${currentQuestion.category}`
                : currentQuestion.category}
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <div className="rounded-xl border border-white/[0.08] bg-[#081020] px-3 py-1.5 text-right">
              <span className="text-[11px] text-slate-400 mr-1.5">Score</span>
              <span className="font-mono text-sm sm:text-base font-bold text-[#4DA2FF] tabular-nums">
                {currentScore}
              </span>
            </div>

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute sound effects' : 'Mute sound effects'}
              className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-white/[0.08] bg-[#081020] text-slate-300 hover:border-[#4DA2FF]/40 hover:text-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
            >
              {isMuted ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (isChallengeMatch) {
                  setConfirmQuitChallenge((prev) => !prev);
                  return;
                }
                clearAllTimers();
                onExit();
              }}
              aria-label="Quit current round"
              title="Quit round (Esc)"
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#081020] px-3 text-xs font-medium text-slate-300 hover:border-[#4DA2FF]/40 hover:text-slate-50 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Quit</span>
            </button>
          </div>
        </div>

        {confirmQuitChallenge && isChallengeMatch && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
            <span>
              Leaving forfeits your single attempt for this challenge.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmQuitChallenge(false)}
                className="cursor-pointer rounded-lg border border-white/[0.15] bg-[#081020] px-2.5 py-1 font-semibold text-slate-100"
              >
                Keep Playing
              </button>
              <button
                type="button"
                onClick={() => {
                  clearAllTimers();
                  onExit();
                }}
                className="cursor-pointer rounded-lg bg-rose-500 px-2.5 py-1 font-bold text-white"
              >
                Forfeit &amp; Exit
              </button>
            </div>
          </div>
        )}

        {/* 10-step Question Progress Indicators */}
        <div
          className="mt-3.5 grid grid-cols-10 gap-1.5"
          aria-label={`Question ${questionIndex + 1} of ${QUESTIONS_PER_ROUND}`}
        >
          {Array.from({ length: QUESTIONS_PER_ROUND }).map((_, idx) => {
            const pastRecord = records[idx];
            let barClass = 'bg-slate-800/80';

            if (pastRecord) {
              if (pastRecord.outcome === 'correct') {
                barClass = 'bg-emerald-500';
              } else if (pastRecord.outcome === 'incorrect') {
                barClass = 'bg-rose-500';
              } else {
                barClass = 'bg-amber-500';
              }
            } else if (idx === questionIndex) {
              barClass = isFinalSecond
                ? 'bg-rose-400'
                : isUrgent
                  ? 'bg-amber-400'
                  : 'bg-[#4DA2FF]';
            }

            return (
              <div
                key={idx}
                className={`h-1.5 rounded-full transition-colors duration-150 ${barClass}`}
              />
            );
          })}
        </div>
      </header>

      {/* Main Playfield */}
      <main className="relative z-10 mx-auto flex w-full max-w-3xl flex-1 flex-col justify-between px-4 py-3 sm:px-6 sm:py-5">
        {/* Integrated 5-Second Circular Countdown & Linear Bar */}
        <div className="flex flex-col items-center justify-center pt-1">
          <div
            className={`relative flex h-24 w-24 sm:h-28 sm:w-28 items-center justify-center ${
              isUrgent && !isLocked ? 'animate-subtle-urgency' : ''
            }`}
          >
            <svg
              className="h-full w-full -rotate-90"
              viewBox="0 0 92 92"
              aria-hidden="true"
            >
              <circle
                cx="46"
                cy="46"
                r={RING_RADIUS}
                fill="rgba(8, 16, 32, 0.75)"
                stroke="rgba(255, 255, 255, 0.08)"
                strokeWidth="5.5"
              />
              <circle
                cx="46"
                cy="46"
                r={RING_RADIUS}
                fill="none"
                stroke={ringStrokeColor}
                strokeWidth="5.5"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span
                className={`font-mono text-2xl sm:text-3xl font-bold tabular-nums leading-none ${
                  activeFeedback
                    ? activeFeedback.outcome === 'correct'
                      ? 'text-emerald-400'
                      : activeFeedback.outcome === 'incorrect'
                        ? 'text-rose-400'
                        : 'text-amber-400'
                    : isFinalSecond
                      ? 'text-rose-400'
                      : isUrgent
                        ? 'text-amber-300'
                        : 'text-slate-50'
                }`}
              >
                {formatSeconds(remainingMs)}
              </span>
              <span className="mt-1 text-[11px] font-medium text-slate-400">
                sec
              </span>
            </div>
          </div>

          {/* Synchronized Countdown Progress Bar */}
          <div className="mt-3 w-full max-w-xs h-1 overflow-hidden rounded-full bg-white/[0.07]">
            <div
              className="h-full rounded-full transition-colors duration-150"
              style={{
                transform: `scaleX(${progressRatio})`,
                transformOrigin: 'left center',
                backgroundColor: ringStrokeColor,
              }}
            />
          </div>

          {/* Fixed-height status line */}
          <div className="mt-2.5 h-6 flex items-center justify-center">
            {activeFeedback ? (
              <div
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 text-sm font-semibold tabular-nums ${
                  activeFeedback.outcome === 'correct'
                    ? 'text-emerald-400'
                    : activeFeedback.outcome === 'incorrect'
                      ? 'text-rose-400'
                      : 'text-amber-400'
                }`}
              >
                {activeFeedback.outcome === 'correct' && (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      Correct · +100 pts (
                      {(activeFeedback.responseTimeMs / 1000).toFixed(2)}s)
                    </span>
                  </>
                )}
                {activeFeedback.outcome === 'incorrect' && (
                  <>
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span>
                      Incorrect · +0 pts · Answer: {activeFeedback.correctLabel}
                    </span>
                  </>
                )}
                {activeFeedback.outcome === 'timeout' && (
                  <>
                    <Clock className="h-4 w-4 shrink-0" />
                    <span>
                      Time&apos;s Up · +0 pts · Answer:{' '}
                      {activeFeedback.correctLabel}
                    </span>
                  </>
                )}
              </div>
            ) : (
              <span
                className={`text-xs font-medium ${
                  isFinalSecond
                    ? 'text-rose-400'
                    : isUrgent
                      ? 'text-amber-300'
                      : 'text-slate-400'
                }`}
              >
                {isUrgent ? 'Final seconds — choose A, B, or C' : 'Select A, B, or C'}
              </span>
            )}
          </div>
        </div>

        {/* Question Container */}
        <div className="my-auto py-3">
          <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-b from-[#0B152A] to-[#070E1D] px-5 py-6 sm:px-8 sm:py-7 shadow-[0_18px_48px_rgba(0,0,0,0.45)] text-center">
            <h2 className="font-display text-xl sm:text-2xl md:text-[27px] font-bold tracking-tight text-slate-50 text-balance leading-snug">
              {currentQuestion.question}
            </h2>
          </div>
        </div>

        {/* Three Tactile Answer Options */}
        <div
          className="flex flex-col gap-3 pb-3 sm:pb-5"
          role="group"
          aria-label="Answer options"
        >
          {currentQuestion.options.map((option) => {
            const isSelected = activeFeedback?.selectedLabel === option.label;
            const isTrueOption = activeFeedback?.correctLabel === option.label;

            let cardStyle =
              'border-white/[0.08] bg-[#081020] hover:border-[#4DA2FF]/65 hover:bg-[#0D1932] text-slate-100 shadow-[0_6px_20px_rgba(0,0,0,0.28)]';
            let badgeStyle =
              'border-white/[0.1] bg-[#040812] text-[#4DA2FF]';

            if (activeFeedback) {
              if (isSelected && activeFeedback.outcome === 'correct') {
                cardStyle =
                  'border-emerald-500 bg-emerald-500/15 text-emerald-50';
                badgeStyle =
                  'border-emerald-400 bg-emerald-500 text-slate-950';
              } else if (isSelected && activeFeedback.outcome === 'incorrect') {
                cardStyle = 'border-rose-500 bg-rose-500/15 text-rose-50';
                badgeStyle = 'border-rose-400 bg-rose-500 text-slate-950';
              } else if (isTrueOption) {
                cardStyle =
                  'border-emerald-500/70 bg-emerald-500/10 text-emerald-100';
                badgeStyle =
                  'border-emerald-500/70 bg-emerald-500/20 text-emerald-300';
              } else {
                cardStyle =
                  'border-white/[0.04] bg-[#060B16] text-slate-500 opacity-60';
                badgeStyle =
                  'border-white/[0.06] bg-[#040812] text-slate-600';
              }
            }

            return (
              <button
                key={option.label}
                type="button"
                disabled={isLocked}
                onClick={() => handleSelectOption(option.label)}
                className={`flex min-h-[60px] sm:min-h-[66px] w-full items-center gap-3.5 rounded-2xl border px-4 py-3 text-left transition-all duration-150 ${
                  isLocked ? 'cursor-default' : 'cursor-pointer active:scale-[0.988]'
                } ${cardStyle} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border font-mono text-sm font-bold ${badgeStyle}`}
                >
                  {option.label}
                </span>
                <span className="flex-1 text-sm sm:text-base font-medium leading-snug">
                  {option.text}
                </span>
                {activeFeedback &&
                  isSelected &&
                  activeFeedback.outcome === 'correct' && (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
                  )}
                {activeFeedback &&
                  isSelected &&
                  activeFeedback.outcome === 'incorrect' && (
                    <XCircle className="h-5 w-5 shrink-0 text-rose-400" />
                  )}
              </button>
            );
          })}
        </div>
      </main>
    </div>
  );
}
