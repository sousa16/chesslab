"use client";

/**
 * Drill solving view — Woodpecker-style cycling of a fixed puzzle set.
 *
 * Auto-detect: user plays the move on the board, which validates against the
 * solution. Wrong drops flash red and let the user retry. Solving on the
 * first try with zero wrong drops counts as "correct"; needing the
 * solution or skipping counts as "incorrect" (the wall-clock matters more
 * than the binary anyway — the cycle-speedup curve is the point).
 *
 * Differs from TacticsClient in that there's no adaptive controller, no
 * motif blocking, no SRS rating — just play the same set faster each cycle.
 */

import { Chess } from "chess.js";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  ExternalLink,
  Eye,
  Lightbulb,
  SkipForward,
  Trophy,
} from "lucide-react";
import { BoardControls } from "@/components/BoardControls";
import { notifyPlanProgress } from "@/lib/planProgress";
import { useNavTransition } from "@/components/NavProgress";
import { Button } from "@/components/ui/button";
import { PuzzleBoard, type PuzzleBoardHandle } from "@/components/PuzzleBoard";
import { formatDrillLabel } from "@/lib/motifs";
import { parsePuzzleMoves } from "@/lib/puzzleMoves";
import { lichessAnalysisUrl } from "@/lib/lichessLink";

interface PuzzleData {
  id: string;
  lichessId: string | null;
  fen: string;
  moves: string;
  rating: number;
  themes: string[];
  categories: string[];
  // Set only for the user's own imported puzzles.
  setName?: string | null;
  notes?: string | null;
}

interface SessionData {
  id: string;
  motif: string;
  setName?: string | null;
  size: number;
  cycle: number;
  targetCycles: number;
  position: number;
  baselineMs: number | null;
  lastCycleMs: number | null;
  status: string;
  createdAt: string;
  completedAt: string | null;
}

interface SessionResponse {
  session: SessionData;
  currentPuzzle: PuzzleData | null;
}

interface AttemptResponse {
  session: SessionData;
  currentPuzzle: PuzzleData | null;
  cycleCompleted: boolean;
  graduated: boolean;
}

// Tiny pause so the green flash on the board lands before the next puzzle
// slides in. Anything longer reads as a "celebration screen" the user has
// to wait through; the next puzzle loading is itself the success signal.
const ADVANCE_DELAY_MS = 280;

function formatMs(ms: number | null): string {
  if (ms === null) return "—";
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function DrillSessionClient({ drillId }: { drillId: string }) {
  const [, navigate] = useNavTransition();
  const [session, setSession] = useState<SessionData | null>(null);
  const [puzzle, setPuzzle] = useState<PuzzleData | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [graduatedNotice, setGraduatedNotice] = useState(false);

  // Per-puzzle state
  const [wrongAttempts, setWrongAttempts] = useState(0);
  const [solutionShown, setSolutionShown] = useState(false);
  const [hintUsed, setHintUsed] = useState(false);
  // After "Show solution" the attempt is recorded (clock stopped) but the
  // server's next puzzle is held here until the user presses Next, so the
  // solution can be stepped through first.
  const [heldNext, setHeldNext] = useState<AttemptResponse | null>(null);

  const cardStartRef = useRef<number>(Date.now());
  const boardRef = useRef<PuzzleBoardHandle | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/drills/${drillId}`);
        if (!res.ok) {
          setError("Drill not found");
          return;
        }
        const d = (await res.json()) as SessionResponse;
        setSession(d.session);
        setPuzzle(d.currentPuzzle);
        cardStartRef.current = Date.now();
      } catch (err) {
        console.error(err);
        setError("Network error");
      } finally {
        setLoading(false);
      }
    })();
  }, [drillId]);

  const resetPuzzleState = useCallback(() => {
    setWrongAttempts(0);
    setSolutionShown(false);
    setHintUsed(false);
  }, []);

  const applyAttempt = useCallback(
    (d: AttemptResponse) => {
      setSession(d.session);
      setPuzzle(d.currentPuzzle);
      resetPuzzleState();
      cardStartRef.current = Date.now();
      if (d.graduated) setGraduatedNotice(true);
    },
    [resetPuzzleState],
  );

  const submitAttempt = useCallback(
    async (correct: boolean, waitForNext = false) => {
      if (!session || !puzzle || submitting) return;
      setSubmitting(true);
      const timeMs = Date.now() - cardStartRef.current;
      try {
        const res = await fetch(`/api/drills/${drillId}/attempt`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ correct, timeMs }),
        });
        if (!res.ok) {
          setError("Failed to record attempt");
          return;
        }
        const d = (await res.json()) as AttemptResponse;
        if (waitForNext) setHeldNext(d);
        else applyAttempt(d);
      } catch (err) {
        console.error(err);
        setError("Network error");
      } finally {
        setSubmitting(false);
      }
    },
    [drillId, session, puzzle, submitting, applyAttempt],
  );

  const handleBoardIncorrect = useCallback(() => {
    setWrongAttempts((n) => n + 1);
  }, []);

  const handleBoardSolved = useCallback(() => {
    if (submitting) return;
    // Solved counts as correct only if no wrong attempts and no solution shown.
    // That's the strict standard — the drill is about pattern fluency, and
    // any failure should be a "miss" that earns the puzzle another cycle.
    // The board's own green flash is the feedback; no interim UI needed.
    const wasClean = wrongAttempts === 0 && !solutionShown && !hintUsed;
    notifyPlanProgress();
    setTimeout(() => submitAttempt(wasClean), ADVANCE_DELAY_MS);
  }, [submitting, wrongAttempts, solutionShown, hintUsed, submitAttempt]);

  const handleShowSolution = () => {
    if (submitting || solutionShown || !boardRef.current) return;
    setSolutionShown(true);
    // Record now so the time spent studying the solution isn't counted.
    notifyPlanProgress();
    submitAttempt(false, true);
    void boardRef.current.revealRemaining();
  };

  const handleHint = () => {
    if (submitting || solutionShown || !boardRef.current) return;
    if (boardRef.current.showHint()) setHintUsed(true);
  };

  const handleNext = () => {
    if (!heldNext) return;
    setHeldNext(null);
    applyAttempt(heldNext);
  };

  const handleSkip = () => {
    if (submitting) return;
    submitAttempt(false);
  };

  // Keyboard shortcuts: Space = Show Solution, S = Skip.
  useEffect(() => {
    if (!puzzle) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (solutionShown) handleNext();
        else if (e.key === " ") handleShowSolution();
      } else if ((e.key === "s" || e.key === "S") && !solutionShown) {
        e.preventDefault();
        handleSkip();
      } else if ((e.key === "h" || e.key === "H") && !solutionShown) {
        e.preventDefault();
        handleHint();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puzzle?.id, solutionShown, submitting, wrongAttempts, hintUsed, heldNext]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <p className="text-muted-foreground">Loading drill…</p>
      </div>
    );
  }

  if (error || !session) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <p className="text-foreground">{error ?? "Drill not available"}</p>
          <Button onClick={() => navigate("/tactics/drills")}>
            Back to drills
          </Button>
        </div>
      </div>
    );
  }

  if (graduatedNotice || session.status === "completed") {
    const speedup =
      session.baselineMs && session.lastCycleMs && session.lastCycleMs > 0
        ? session.baselineMs / session.lastCycleMs
        : null;
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="glass-card rounded-2xl p-6 lg:p-8 max-w-md text-center space-y-4">
          <Trophy className="w-12 h-12 text-emerald-400 mx-auto" />
          <h2 className="text-xl font-semibold text-foreground">
            Drill complete
          </h2>
          <p className="text-sm text-muted-foreground leading-snug">
            Baseline {formatMs(session.baselineMs)} → final{" "}
            {formatMs(session.lastCycleMs)}
            {speedup && (
              <>
                {" "}
                <span className="text-emerald-400">
                  ({speedup.toFixed(1)}× faster)
                </span>
              </>
            )}
            . These puzzles will surface again in 14 days as anti-decay
            refreshers.
          </p>
          <Button
            onClick={() => navigate("/tactics/drills")}
            className="btn-primary-gradient">
            Back to drills
          </Button>
        </div>
      </div>
    );
  }

  if (!puzzle) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <p className="text-muted-foreground">No puzzle to show.</p>
      </div>
    );
  }

  const movesArr = parsePuzzleMoves(puzzle.moves);
  const lichessUrl = lichessAnalysisUrl(puzzle.fen, movesArr);
  const orientation = computeOrientation(puzzle.fen, movesArr[0]);
  const solutionSan = computeSolutionSan(puzzle.fen, movesArr);

  const baselineRatio =
    session.baselineMs && session.lastCycleMs && session.lastCycleMs > 0
      ? session.baselineMs / session.lastCycleMs
      : null;

  return (
    <div className="h-[100dvh] bg-background flex flex-col">
      <header className="border-b border-border/50 px-3 py-2.5 flex items-center justify-between gap-3 flex-shrink-0">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate("/tactics/drills")}
          className="-ml-2">
          <ChevronLeft size={18} className="mr-1" />
          Drills
        </Button>
        <div className="text-center min-w-0">
          <p className="text-sm font-medium text-foreground truncate">
            {formatDrillLabel(session.motif, session.setName)} drill
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            Cycle {session.cycle}/{session.targetCycles} · Puzzle{" "}
            {session.position + 1}/{session.size}
            {session.lastCycleMs && (
              <>
                {" "}
                · last {formatMs(session.lastCycleMs)}
                {baselineRatio && (
                  <span className="text-emerald-400/80">
                    {" "}
                    ({baselineRatio.toFixed(1)}×)
                  </span>
                )}
              </>
            )}
          </p>
        </div>
        <div className="w-[88px]" />
      </header>

      <div className="flex-1 flex flex-col items-center justify-center px-3 py-3 overflow-hidden">
        <div className="w-full max-w-xl flex flex-col items-center gap-2 min-h-0">
          <div className="flex items-center gap-2 flex-wrap justify-center">
            <div className="px-3 py-1.5 rounded-full bg-surface-2/60 border border-border/50">
              <span className="text-sm font-medium text-foreground">
                {orientation === "white" ? "White" : "Black"} to move
              </span>
            </div>
            {wrongAttempts > 0 && !solutionShown && (
              <div className="px-3 py-1.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-medium tabular-nums">
                {wrongAttempts} wrong
              </div>
            )}
          </div>

          <div
            className="flex-shrink-0 w-full"
            style={{ maxWidth: "min(100%, calc(100dvh - 240px))" }}>
            <PuzzleBoard
              ref={boardRef}
              key={puzzle.id}
              initialFen={puzzle.fen}
              moves={movesArr}
              revealSolution={false}
              playMode={!solutionShown}
              orientation={orientation}
              onIncorrect={handleBoardIncorrect}
              onSolved={handleBoardSolved}
            />
          </div>

          {!solutionShown ? (
            <div className="w-full flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSkip}
                disabled={submitting}
                className="flex-1 h-10 rounded-xl text-muted-foreground hover:text-foreground hover:bg-surface-2 border border-border/40">
                <SkipForward size={14} className="mr-1.5" />
                Skip
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleHint}
                disabled={submitting}
                title="Highlight the piece to move (H)"
                className="flex-1 h-10 rounded-xl text-muted-foreground hover:text-foreground hover:bg-surface-2 border border-border/40">
                <Lightbulb size={14} className="mr-1.5" />
                Hint
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleShowSolution}
                disabled={submitting}
                className="flex-1 h-10 rounded-xl border-border/50 hover:bg-surface-2">
                <Eye size={14} className="mr-1.5" />
                Show solution
              </Button>
            </div>
          ) : (
            <div className="w-full flex flex-col gap-2">
              <div className="flex items-center justify-center gap-2">
                <BoardControls
                  onFirstMove={() => boardRef.current?.goToFirst()}
                  onPreviousMove={() => boardRef.current?.goToPrevious()}
                  onNextMove={() => boardRef.current?.goToNext()}
                  onLastMove={() => boardRef.current?.goToLast()}
                  onReset={() => boardRef.current?.goToFirst()}
                />
                <Button
                  size="sm"
                  onClick={handleNext}
                  disabled={!heldNext}
                  title="Next puzzle (Space)"
                  className="h-9 px-4 rounded-lg btn-primary-gradient">
                  Next
                  <ArrowRight size={14} className="ml-1.5" />
                </Button>
                {lichessUrl && (
                  <a
                    href={lichessUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open this position on the lichess analysis board"
                    className="inline-flex items-center h-9 px-3 rounded-lg text-xs font-medium border bg-surface-2/60 border-border/50 text-muted-foreground hover:bg-surface-2 hover:text-foreground transition-colors">
                    <ExternalLink size={14} className="mr-1.5" />
                    Lichess
                  </a>
                )}
              </div>
              <div className="glass-card rounded-xl p-2.5 text-center w-full">
                <p className="text-xs text-muted-foreground mb-1">Solution</p>
                <p className="text-base font-mono font-bold text-foreground break-words">
                  {solutionSan.join(" ")}
                </p>
                {puzzle.notes && (
                  <p className="text-xs text-muted-foreground mt-1 break-words">
                    {puzzle.notes}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function computeOrientation(
  fen: string,
  setupUci: string | undefined,
): "white" | "black" {
  try {
    const game = new Chess(fen);
    if (setupUci) {
      const from = setupUci.slice(0, 2);
      const to = setupUci.slice(2, 4);
      const promotion = setupUci.length > 4 ? setupUci.slice(4, 5) : undefined;
      game.move({ from, to, promotion: promotion || "q" });
    }
    return game.turn() === "w" ? "white" : "black";
  } catch {
    return "white";
  }
}

function computeSolutionSan(fen: string, moves: string[]): string[] {
  try {
    const game = new Chess(fen);
    const sans: string[] = [];
    for (let i = 0; i < moves.length; i++) {
      const uci = moves[i];
      if (uci.length < 4) continue;
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      const promotion = uci.length > 4 ? uci.slice(4, 5) : undefined;
      const move = game.move({ from, to, promotion: promotion || "q" });
      if (i >= 1 && move) sans.push(move.san);
    }
    return sans;
  } catch {
    return [];
  }
}
