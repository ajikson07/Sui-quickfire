import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  LogOut,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  QUESTION_DURATION_MS,
  TRANSITION_DELAY_MS,
  createDeadline,
  formatSeconds,
  getCountdownSnapshot,
} from '../engine/countdown';
import { QUESTIONS_PER_ROUND } from '../engine/scoring';
import type {
  OptionLabel,
  PresentedQuestion,
  RoundAnswerSubmission,
  VerifierRoundQuestion,
} from '../types/game';
import { soundFx } from '../utils/audio';
import { GameLogo } from './GameLogo';

interface GameplayArenaProps {
  roundKey: number;
  questions: Array<VerifierRoundQuestion | PresentedQuestion>;
  isChallengeMatch?: boolean;
  isRankedMatch?: boolean;
  isMuted: boolean;
  onToggleMute: () => void;
  onCompleteRound: (submissions: RoundAnswerSubmission[]) => void;
  onExit: () => void;
}

interface LockedQuestionState {
  questionId: string;
  selectedLabel: OptionLabel | null;
  elapsedMs: number;
  timedOut: boolean;
}

const RING_RADIUS = 42;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const PRE_GAME_COUNTDOWN_MS = 5000;
const PRE_GAME_RING_RADIUS = 92;
const PRE_GAME_RING_CIRCUMFERENCE = 2 * Math.PI * PRE_GAME_RING_RADIUS;

const KEYCAP_NUMBER: Record<OptionLabel, string> = {
  A: '1',
  B: '2',
  C: '3',
};

export function GameplayArena({
  roundKey,
  questions,
  isChallengeMatch = false,
  isRankedMatch = false,
  isMuted,
  onToggleMute,
  onCompleteRound,
  onExit,
}: GameplayArenaProps) {
  const [questionIndex, setQuestionIndex] = useState(0);
  const [submissions, setSubmissions] = useState<RoundAnswerSubmission[]>([]);
  const [remainingMs, setRemainingMs] = useState(QUESTION_DURATION_MS);
  const [isUrgent, setIsUrgent] = useState(false);
  const [activeLocked, setActiveLocked] = useState<LockedQuestionState | null>(
    null,
  );
  const [confirmQuitChallenge, setConfirmQuitChallenge] = useState(false);
  const [isPreGameCountdown, setIsPreGameCountdown] = useState(
    questions.length > 0,
  );
  const [preGameRemainingMs, setPreGameRemainingMs] = useState(
    PRE_GAME_COUNTDOWN_MS,
  );

  // Refs for timestamp accuracy, duplicate-submission locks, and timer cleanup
  const startTimeRef = useRef<number>(0);
  const deadlineRef = useRef<number>(0);
  const lockedRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const expiryTimerRef = useRef<number | null>(null);
  const transitionTimerRef = useRef<number | null>(null);
  const preGameEndRef = useRef<number>(0);
  const preGameRafRef = useRef<number | null>(null);
  const preGameTimerRef = useRef<number | null>(null);
  const preGameDoneRef = useRef<boolean>(false);
  const lastPreGameSecondRef = useRef<number>(-1);
  const submissionsRef = useRef<RoundAnswerSubmission[]>([]);
  const lastUrgentSecondRef = useRef<number>(-1);
  const isMountedRef = useRef<boolean>(true);

  const currentQuestion = questions[questionIndex];
  const answeredCount = submissions.filter((s) => s.selectedLabel !== null).length;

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
    if (preGameRafRef.current !== null) {
      cancelAnimationFrame(preGameRafRef.current);
      preGameRafRef.current = null;
    }
    if (preGameTimerRef.current !== null) {
      window.clearTimeout(preGameTimerRef.current);
      preGameTimerRef.current = null;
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
    submissionsRef.current = [];
    setSubmissions([]);
    setQuestionIndex(0);
    setActiveLocked(null);
    setRemainingMs(QUESTION_DURATION_MS);
    setIsUrgent(false);
    setConfirmQuitChallenge(false);
    setIsPreGameCountdown(questions.length > 0);
    setPreGameRemainingMs(PRE_GAME_COUNTDOWN_MS);
    lockedRef.current = false;
    lastUrgentSecondRef.current = -1;
    preGameDoneRef.current = false;
    lastPreGameSecondRef.current = -1;
  }, [roundKey, questions.length, clearAllTimers]);

  useEffect(() => {
    const isRoundInProgress =
      isChallengeMatch &&
      questions.length > 0 &&
      !(activeLocked && questionIndex >= questions.length - 1);
    if (!isRoundInProgress) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [activeLocked, isChallengeMatch, questionIndex, questions.length]);

  const finalizeQuestion = useCallback(
    (selectedLabel: OptionLabel | null, submissionTimestamp: number) => {
      if (lockedRef.current || !isMountedRef.current) return;
      lockedRef.current = true;

      clearAllTimers();

      const q = questions[questionIndex];
      if (!q) return;

      const rawElapsed = submissionTimestamp - startTimeRef.current;
      const timedOut =
        selectedLabel === null || rawElapsed > QUESTION_DURATION_MS;
      const clampedElapsedMs = timedOut
        ? QUESTION_DURATION_MS
        : Math.max(0, Math.min(QUESTION_DURATION_MS, Math.round(rawElapsed)));

      const submission: RoundAnswerSubmission = {
        questionId: q.id,
        selectedLabel: timedOut ? null : selectedLabel,
        elapsedMs: clampedElapsedMs,
      };

      if (timedOut) {
        soundFx.playTimeout();
        setRemainingMs(0);
        setIsUrgent(true);
      } else {
        soundFx.playCorrect();
      }

      const nextSubmissions = [...submissionsRef.current, submission];
      submissionsRef.current = nextSubmissions;
      setSubmissions(nextSubmissions);
      setActiveLocked({
        questionId: q.id,
        selectedLabel: submission.selectedLabel,
        elapsedMs: submission.elapsedMs,
        timedOut,
      });

      transitionTimerRef.current = window.setTimeout(() => {
        if (!isMountedRef.current) return;

        const nextIndex = questionIndex + 1;
        if (nextIndex >= questions.length) {
          soundFx.playRoundComplete();
          onCompleteRound(nextSubmissions);
        } else {
          setActiveLocked(null);
          setRemainingMs(QUESTION_DURATION_MS);
          setIsUrgent(false);
          setQuestionIndex(nextIndex);
        }
      }, TRANSITION_DELAY_MS);
    },
    [clearAllTimers, onCompleteRound, questionIndex, questions],
  );

  // Water-themed 5.0s pre-game countdown before Question 1 begins
  useEffect(() => {
    if (!isPreGameCountdown || questions.length === 0) return;

    clearAllTimers();
    preGameDoneRef.current = false;
    lastPreGameSecondRef.current = 5;
    setPreGameRemainingMs(PRE_GAME_COUNTDOWN_MS);
    soundFx.playCountdownDrop(5);

    const start = performance.now();
    const end = start + PRE_GAME_COUNTDOWN_MS;
    preGameEndRef.current = end;

    const finishPreGame = () => {
      if (preGameDoneRef.current || !isMountedRef.current) return;
      preGameDoneRef.current = true;
      clearAllTimers();
      setPreGameRemainingMs(0);
      setIsPreGameCountdown(false);
      soundFx.playRoundStart();
    };

    preGameTimerRef.current = window.setTimeout(
      finishPreGame,
      PRE_GAME_COUNTDOWN_MS,
    );

    const tickPreGame = () => {
      if (preGameDoneRef.current || !isMountedRef.current) return;
      const now = performance.now();
      const rem = Math.max(0, preGameEndRef.current - now);
      setPreGameRemainingMs(rem);

      if (rem <= 0) {
        finishPreGame();
        return;
      }

      const currentSecond = Math.max(1, Math.min(5, Math.ceil(rem / 1000)));
      if (currentSecond !== lastPreGameSecondRef.current) {
        lastPreGameSecondRef.current = currentSecond;
        soundFx.playCountdownDrop(currentSecond);
      }

      preGameRafRef.current = requestAnimationFrame(tickPreGame);
    };

    preGameRafRef.current = requestAnimationFrame(tickPreGame);

    return () => {
      clearAllTimers();
    };
  }, [isPreGameCountdown, roundKey, questions.length, clearAllTimers]);

  // Strict timestamp-driven 5.0s countdown per question (paused until pre-game finishes)
  useEffect(() => {
    if (!currentQuestion || isPreGameCountdown) return;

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
  }, [
    questionIndex,
    roundKey,
    currentQuestion,
    isPreGameCountdown,
    clearAllTimers,
    finalizeQuestion,
  ]);

  const handleSelectOption = useCallback(
    (label: OptionLabel) => {
      if (isPreGameCountdown || lockedRef.current) return;
      const now = performance.now();
      if (now > deadlineRef.current) {
        finalizeQuestion(null, now);
        return;
      }
      finalizeQuestion(label, now);
    },
    [finalizeQuestion, isPreGameCountdown],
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

      if (isPreGameCountdown || lockedRef.current) return;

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
  }, [
    clearAllTimers,
    handleSelectOption,
    isChallengeMatch,
    isPreGameCountdown,
    onExit,
  ]);

  if (!currentQuestion) {
    return null;
  }

  const progressRatio = Math.max(
    0,
    Math.min(1, remainingMs / QUESTION_DURATION_MS),
  );
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progressRatio);
  const isLocked = activeLocked !== null;
  const isFinalSecond = remainingMs > 0 && remainingMs <= 1000;

  const ringStrokeColor = activeLocked
    ? activeLocked.timedOut
      ? '#F59E0B'
      : '#22D3EE'
    : isFinalSecond
      ? '#FB7185'
      : isUrgent
        ? '#FBBF24'
        : '#4DA2FF';

  const preGameSecond = Math.max(
    1,
    Math.min(5, Math.ceil(preGameRemainingMs / 1000)),
  );
  const preGameProgress = Math.max(
    0,
    Math.min(1, 1 - preGameRemainingMs / PRE_GAME_COUNTDOWN_MS),
  );
  const preGameDashoffset = PRE_GAME_RING_CIRCUMFERENCE * (1 - preGameProgress);
  const waterFillTranslateY = 92 - preGameProgress * 100;

  return (
    <div className="qf-arena-backdrop relative min-h-[100dvh] flex flex-col bg-[#030712] text-slate-50 select-none overflow-hidden">
      {/* Compositor-only reactive urgency lighting layers */}
      <div
        className={`pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 h-96 w-[720px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(77,162,255,0.16)_0%,transparent_70%)] transition-opacity duration-200 ${
          !isPreGameCountdown && isUrgent && !isLocked ? 'opacity-0' : 'opacity-100'
        }`}
      />
      <div
        className={`pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 h-96 w-[720px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(251,191,36,0.18)_0%,transparent_70%)] transition-opacity duration-150 ${
          !isPreGameCountdown && isUrgent && !isFinalSecond && !isLocked
            ? 'opacity-100'
            : 'opacity-0'
        }`}
      />
      <div
        className={`pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 h-96 w-[720px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(251,113,133,0.22)_0%,transparent_70%)] transition-opacity duration-150 ${
          !isPreGameCountdown && isFinalSecond && !isLocked
            ? 'opacity-100'
            : 'opacity-0'
        }`}
      />

      {/* Top Arena HUD */}
      <header className="relative z-10 mx-auto w-full max-w-4xl px-4 pt-4 pb-2 sm:px-6 sm:pt-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <GameLogo size="xs" decorative />
            {isPreGameCountdown ? (
              <>
                <span className="font-mono text-sm sm:text-base font-extrabold text-[#60B4FF] tabular-nums shrink-0">
                  0<span className="text-slate-500 font-semibold">/{QUESTIONS_PER_ROUND}</span>
                </span>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs sm:text-sm font-medium text-slate-300 truncate">
                  {isChallengeMatch
                    ? '1v1 Duel · Get Ready'
                    : isRankedMatch
                      ? 'Ranked Round · Get Ready'
                      : 'Quickfire · Get Ready'}
                </span>
              </>
            ) : (
              <>
                <span className="font-mono text-sm sm:text-base font-extrabold text-slate-50 tabular-nums shrink-0">
                  {questionIndex + 1}
                  <span className="text-slate-500 font-semibold">/{QUESTIONS_PER_ROUND}</span>
                </span>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs sm:text-sm font-medium text-slate-300 truncate">
                  {isChallengeMatch
                    ? `1v1 Duel · ${currentQuestion.category}`
                    : isRankedMatch
                      ? `Ranked · ${currentQuestion.category}`
                      : currentQuestion.category}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="rounded-xl border border-white/[0.1] bg-[#071124]/90 px-3 py-1.5 text-right">
              <span className="text-[11px] font-medium text-slate-400 mr-1.5">
                Locked
              </span>
              <span className="font-mono text-sm font-extrabold text-[#60B4FF] tabular-nums">
                {answeredCount}/{QUESTIONS_PER_ROUND}
              </span>
            </div>

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute sound effects' : 'Mute sound effects'}
              className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-[#071124]/90 text-slate-300 hover:border-[#4DA2FF]/45 hover:text-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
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
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#071124]/90 px-3 text-xs font-semibold text-slate-300 hover:border-[#4DA2FF]/45 hover:text-slate-50 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Quit</span>
            </button>
          </div>
        </div>

        {confirmQuitChallenge && isChallengeMatch && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/12 px-3.5 py-2 text-xs text-amber-100">
            <span>
              Leaving forfeits your single attempt for this 1v1 challenge.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmQuitChallenge(false)}
                className="cursor-pointer rounded-lg border border-white/[0.15] bg-[#071124] px-3 py-1 font-semibold text-slate-100"
              >
                Keep Playing
              </button>
              <button
                type="button"
                onClick={() => {
                  clearAllTimers();
                  onExit();
                }}
                className="cursor-pointer rounded-lg bg-rose-500 px-3 py-1 font-bold text-white"
              >
                Forfeit &amp; Exit
              </button>
            </div>
          </div>
        )}

        {/* 10-Step Telemetry Progress Rail */}
        <div
          className="mt-4 grid grid-cols-10 gap-1.5"
          aria-label={
            isPreGameCountdown
              ? 'Round starting soon'
              : `Question ${questionIndex + 1} of ${QUESTIONS_PER_ROUND}`
          }
        >
          {Array.from({ length: QUESTIONS_PER_ROUND }).map((_, idx) => {
            const pastSub = submissions[idx];
            let barClass = 'bg-white/[0.08]';

            if (!isPreGameCountdown) {
              if (pastSub) {
                barClass =
                  pastSub.selectedLabel !== null
                    ? 'bg-[#22D3EE]'
                    : 'bg-amber-500';
              } else if (idx === questionIndex) {
                barClass = isFinalSecond
                  ? 'bg-rose-400 shadow-[0_0_12px_rgba(251,113,133,0.65)]'
                  : isUrgent
                    ? 'bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.55)]'
                    : 'bg-[#4DA2FF] shadow-[0_0_12px_rgba(77,162,255,0.55)]';
              }
            }

            return (
              <div
                key={idx}
                className={`h-2 rounded-full transition-colors duration-150 ${barClass}`}
              />
            );
          })}
        </div>
      </header>

      {isPreGameCountdown ? (
        <main
          className="relative z-10 mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-4 py-6 sm:px-6"
          aria-live="polite"
        >
          <div className="qf-animate-enter flex w-full max-w-md flex-col items-center text-center">
            {/* Water-themed Sui Countdown Orb */}
            <div className="relative flex h-56 w-56 sm:h-64 sm:w-64 items-center justify-center">
              {/* Concentric expanding water ripples */}
              <div
                aria-hidden="true"
                className="qf-water-ripple pointer-events-none absolute inset-3 rounded-full border border-[#4DA2FF]/45"
              />
              <div
                aria-hidden="true"
                className="qf-water-ripple-delay pointer-events-none absolute inset-3 rounded-full border border-[#22D3EE]/35"
              />

              {/* Outer sweeping tide ring */}
              <svg
                className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                viewBox="0 0 200 200"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient
                    id="qf-tide-ring-grad"
                    x1="0%"
                    y1="0%"
                    x2="100%"
                    y2="100%"
                  >
                    <stop offset="0%" stopColor="#4DA2FF" />
                    <stop offset="100%" stopColor="#22D3EE" />
                  </linearGradient>
                </defs>
                <circle
                  cx="100"
                  cy="100"
                  r={PRE_GAME_RING_RADIUS}
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.08)"
                  strokeWidth="5"
                />
                <circle
                  cx="100"
                  cy="100"
                  r={PRE_GAME_RING_RADIUS}
                  fill="none"
                  stroke="url(#qf-tide-ring-grad)"
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  strokeDasharray={PRE_GAME_RING_CIRCUMFERENCE}
                  strokeDashoffset={preGameDashoffset}
                />
              </svg>

              {/* Circular clipped water basin */}
              <div className="relative flex h-44 w-44 sm:h-52 sm:w-52 items-center justify-center overflow-hidden rounded-full border border-[#4DA2FF]/40 bg-[#050D1E] shadow-[inset_0_0_32px_rgba(3,7,18,0.88),0_0_44px_rgba(77,162,255,0.2)]">
                {/* Rising liquid surge driven by compositor-only translate3d */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex flex-col will-change-transform"
                  style={{
                    transform: `translate3d(0, ${waterFillTranslateY}%, 0)`,
                  }}
                >
                  {/* Back wave crest */}
                  <div className="relative h-6 w-full shrink-0 overflow-visible">
                    <svg
                      viewBox="0 0 240 24"
                      preserveAspectRatio="none"
                      className="qf-water-wave-back absolute left-0 -top-3 h-7 w-[200%] opacity-50"
                    >
                      <path
                        d="M0,12 Q30,2 60,12 T120,12 Q150,2 180,12 T240,12 L240,24 L0,24 Z"
                        fill="#4DA2FF"
                      />
                    </svg>
                    {/* Front wave crest */}
                    <svg
                      viewBox="0 0 240 24"
                      preserveAspectRatio="none"
                      className="qf-water-wave-front absolute left-0 -top-2 h-7 w-[200%] opacity-85"
                    >
                      <defs>
                        <linearGradient
                          id="qf-wave-front-grad"
                          x1="0%"
                          y1="0%"
                          x2="0%"
                          y2="100%"
                        >
                          <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.88" />
                          <stop offset="100%" stopColor="#4DA2FF" stopOpacity="0.72" />
                        </linearGradient>
                      </defs>
                      <path
                        d="M0,12 Q30,2 60,12 T120,12 Q150,2 180,12 T240,12 L240,24 L0,24 Z"
                        fill="url(#qf-wave-front-grad)"
                      />
                    </svg>
                  </div>
                  {/* Deep ocean body below wave crest */}
                  <div className="flex-1 w-full bg-gradient-to-b from-[#38BDF8]/70 via-[#4DA2FF]/75 to-[#0B4EA2]/95" />
                </div>

                {/* Specular glass reflection */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle_at_30%_22%,rgba(255,255,255,0.14)_0%,transparent_52%)]"
                />

                {/* Foreground droplet emblem & crisp countdown numeral */}
                <div className="relative z-10 flex flex-col items-center justify-center">
                  <svg
                    viewBox="0 0 24 30"
                    className="qf-droplet-float mb-1.5 h-6 w-5 text-[#7DD3FC] drop-shadow-[0_2px_10px_rgba(34,211,238,0.55)]"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M12 1.8C12 1.8 21 12.1 21 18.6C21 23.8 16.97 28 12 28C7.03 28 3 23.8 3 18.6C3 12.1 12 1.8 12 1.8Z"
                      fill="currentColor"
                      fillOpacity="0.22"
                      stroke="currentColor"
                      strokeWidth="2"
                    />
                    <path
                      d="M8.5 19.2C8.5 21.6 10.2 23.4 12.5 23.6"
                      stroke="#E0F2FE"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  </svg>

                  <span
                    key={preGameSecond}
                    className="qf-countdown-pop font-display text-6xl sm:text-7xl font-extrabold tabular-nums leading-none text-white drop-shadow-[0_4px_18px_rgba(3,7,18,0.85)]"
                  >
                    {preGameSecond}
                  </span>

                  <span className="mt-1.5 text-[11px] font-bold uppercase tracking-[0.22em] text-sky-100/90 drop-shadow-[0_1px_6px_rgba(3,7,18,0.8)]">
                    Get Ready
                  </span>
                </div>
              </div>
            </div>

            <h2 className="mt-7 font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-50">
              {isChallengeMatch
                ? '1v1 Duel Starting'
                : isRankedMatch
                  ? 'Ranked Round Starting'
                  : 'Dive Into Quickfire'}
            </h2>
            <p className="mt-2 text-sm text-slate-300">
              {QUESTIONS_PER_ROUND} questions · 5 seconds per question
            </p>

            {/* Smooth synchronized water fill bar */}
            <div className="mt-5 w-full max-w-xs h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE]"
                style={{
                  transform: `scaleX(${preGameProgress})`,
                  transformOrigin: 'left center',
                }}
              />
            </div>

            <p className="mt-4 text-xs font-medium text-slate-400">
              Answer fast with A, B, C or keys 1, 2, 3
            </p>
          </div>
        </main>
      ) : (
        /* Main Arena Stage */
        <main className="relative z-10 mx-auto flex w-full max-w-4xl flex-1 flex-col justify-between px-4 py-3 sm:px-6 sm:py-6">
        {/* Precision Countdown Dial & Lock Status */}
        <div className="flex flex-col items-center justify-center pt-1">
          <div
            className={`relative flex h-28 w-28 sm:h-32 sm:w-32 items-center justify-center ${
              isUrgent && !isLocked ? 'animate-subtle-urgency' : ''
            }`}
          >
            <svg
              className="h-full w-full -rotate-90"
              viewBox="0 0 100 100"
              aria-hidden="true"
            >
              <circle
                cx="50"
                cy="50"
                r={RING_RADIUS}
                fill="rgba(7, 16, 34, 0.85)"
                stroke="rgba(255, 255, 255, 0.08)"
                strokeWidth="6"
              />
              <circle
                cx="50"
                cy="50"
                r={RING_RADIUS}
                fill="none"
                stroke={ringStrokeColor}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span
                className={`font-mono text-3xl sm:text-4xl font-extrabold tabular-nums leading-none ${
                  activeLocked
                    ? activeLocked.timedOut
                      ? 'text-amber-400'
                      : 'text-cyan-300'
                    : isFinalSecond
                      ? 'text-rose-400'
                      : isUrgent
                        ? 'text-amber-300'
                        : 'text-slate-50'
                }`}
              >
                {formatSeconds(remainingMs)}
              </span>
              <span className="mt-1 text-[11px] font-semibold tracking-wider text-slate-400">
                SEC
              </span>
            </div>
          </div>

          {/* Synchronized Sweep Bar */}
          <div className="mt-3 w-full max-w-sm h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full transition-colors duration-150"
              style={{
                transform: `scaleX(${progressRatio})`,
                transformOrigin: 'left center',
                backgroundColor: ringStrokeColor,
              }}
            />
          </div>

          {/* Fixed-height Status Indicator */}
          <div className="mt-2.5 h-6 flex items-center justify-center">
            {activeLocked ? (
              <div
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 text-sm font-bold tabular-nums ${
                  activeLocked.timedOut ? 'text-amber-400' : 'text-cyan-300'
                }`}
              >
                {activeLocked.timedOut ? (
                  <>
                    <Clock className="h-4 w-4 shrink-0" />
                    <span>Time&apos;s Up · +0 pts</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      Choice {activeLocked.selectedLabel} locked (
                      {(activeLocked.elapsedMs / 1000).toFixed(2)}s)
                    </span>
                  </>
                )}
              </div>
            ) : (
              <span
                className={`text-xs font-semibold ${
                  isFinalSecond
                    ? 'text-rose-400'
                    : isUrgent
                      ? 'text-amber-300'
                      : 'text-slate-400'
                }`}
              >
                {isUrgent
                  ? 'Final seconds — choose A, B, or C'
                  : 'Choose A, B, or C · Keys 1, 2, 3'}
              </span>
            )}
          </div>
        </div>

        {/* Question Stage */}
        <div key={currentQuestion.id} className="qf-animate-question my-auto py-3">
          <div className="qf-surface-accent relative overflow-hidden rounded-3xl px-5 py-6 sm:px-10 sm:py-8 text-center">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 h-px w-40 bg-gradient-to-r from-transparent via-[#4DA2FF]/80 to-transparent"
            />
            <div className="text-xs font-medium text-slate-400 mb-2">
              Question {questionIndex + 1} · {currentQuestion.difficulty}
              {currentQuestion.projectName ? ` · ${currentQuestion.projectName}` : ''}
            </div>
            <h2 className="font-display text-xl sm:text-2xl md:text-[28px] font-bold tracking-tight text-slate-50 text-balance leading-snug">
              {currentQuestion.question}
            </h2>
          </div>
        </div>

        {/* Ergonomic Thumb-Zone Answer Cards */}
        <div
          className="flex flex-col gap-3 pb-3 sm:pb-6"
          role="group"
          aria-label="Answer options"
        >
          {currentQuestion.options.map((option) => {
            const isSelected = activeLocked?.selectedLabel === option.label;

            let cardStyle =
              'border-white/[0.1] bg-[#081328]/92 hover:-translate-y-0.5 hover:border-[#4DA2FF]/70 hover:bg-[#0D1C3A] text-slate-100 shadow-[0_8px_24px_rgba(2,6,18,0.35)]';
            let badgeStyle =
              'border-white/[0.12] bg-[#040915] text-[#60B4FF]';

            if (activeLocked) {
              if (isSelected) {
                cardStyle =
                  'border-[#22D3EE] bg-[#4DA2FF]/18 text-sky-50 shadow-[0_0_28px_rgba(34,211,238,0.22)]';
                badgeStyle =
                  'border-[#22D3EE] bg-[#22D3EE] text-[#030712]';
              } else {
                cardStyle =
                  'border-white/[0.04] bg-[#050B18]/75 text-slate-500 opacity-55';
                badgeStyle =
                  'border-white/[0.06] bg-[#030712] text-slate-600';
              }
            }

            return (
              <button
                key={option.label}
                type="button"
                disabled={isLocked}
                onClick={() => handleSelectOption(option.label)}
                className={`group flex min-h-[64px] sm:min-h-[70px] w-full items-center gap-3.5 rounded-2xl border px-4 py-3.5 text-left transition-all duration-150 ${
                  isLocked ? 'cursor-default' : 'cursor-pointer active:scale-[0.988]'
                } ${cardStyle} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF]`}
              >
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border font-mono text-sm font-extrabold transition-colors duration-150 ${badgeStyle}`}
                >
                  {option.label}
                </span>
                <span className="flex-1 text-sm sm:text-base font-semibold leading-snug">
                  {option.text}
                </span>
                {!activeLocked && (
                  <span className="hidden sm:inline-flex h-6 items-center rounded-md border border-white/[0.08] bg-[#040915] px-2 font-mono text-[11px] font-medium text-slate-500 group-hover:text-slate-300">
                    {KEYCAP_NUMBER[option.label]}
                  </span>
                )}
                {activeLocked && isSelected && (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-[#22D3EE]" />
                )}
              </button>
            );
          })}
        </div>
      </main>
      )}
    </div>
  );
}
