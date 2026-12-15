"use client";

/**
 * "My sets": import your own positions (book exercises, key endgames) and
 * drill them with the Woodpecker cycle.
 *
 * Two ways in: one position at a time (FEN + solution), or a bulk paste of
 * PGN games that each carry a [FEN "..."] header. Puzzles keep the order
 * they were imported in, so a drill can follow the book's order.
 */

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, Library, Play, Trash2, Upload } from "lucide-react";
import { useNavTransition } from "@/components/NavProgress";
import { Button } from "@/components/ui/button";

interface SetSummary {
  name: string;
  count: number;
}

interface ImportError {
  index: number;
  title: string | null;
  error: string;
}

type Mode = "single" | "pgn";

const inputClass =
  "w-full h-9 px-3 rounded-lg bg-surface-2 border border-border/50 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50";
const textareaClass =
  "w-full text-xs font-mono rounded-lg bg-surface-2 border border-border/50 p-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 resize-y";

export default function CustomSetsClient() {
  const [, navigate] = useNavTransition();
  const [sets, setSets] = useState<SetSummary[] | null>(null);

  const [mode, setMode] = useState<Mode>("single");
  const [setName, setSetName] = useState("");
  const [fen, setFen] = useState("");
  const [solution, setSolution] = useState("");
  const [notes, setNotes] = useState("");
  const [pgn, setPgn] = useState("");
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<ImportError[]>([]);

  const [drillStart, setDrillStart] = useState<Record<string, number>>({});
  const [drillSize, setDrillSize] = useState<Record<string, number>>({});
  const [startingSet, setStartingSet] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/custom-puzzles");
      if (res.ok) {
        const body = (await res.json()) as { sets: SetSummary[] };
        setSets(body.sets);
      }
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleImport = async () => {
    setImporting(true);
    setMessage(null);
    setError(null);
    setImportErrors([]);
    try {
      const payload =
        mode === "pgn"
          ? { setName, pgn }
          : { setName, fen, solution, notes };
      const res = await fetch("/api/custom-puzzles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      setImportErrors(body.errors ?? []);
      if (!res.ok) {
        setError(body.error ?? "Import failed");
        return;
      }
      setMessage(
        `Added ${body.created} puzzle${body.created === 1 ? "" : "s"} to “${setName.trim()}”.`,
      );
      if (mode === "single") {
        setFen("");
        setSolution("");
        setNotes("");
      } else {
        setPgn("");
      }
      refresh();
    } catch (err) {
      console.error(err);
      setError("Network error");
    } finally {
      setImporting(false);
    }
  };

  const handleStartDrill = async (name: string) => {
    setStartingSet(name);
    setError(null);
    try {
      const res = await fetch("/api/drills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setName: name,
          start: drillStart[name] ?? 1,
          size: drillSize[name] ?? 50,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "Failed to start drill");
        return;
      }
      navigate(`/tactics/drills/${body.id}`);
    } catch (err) {
      console.error(err);
      setError("Network error");
    } finally {
      setStartingSet(null);
    }
  };

  const handleDeleteSet = async (name: string, count: number) => {
    if (
      !window.confirm(
        `Delete “${name}” and its ${count} puzzles? Active drills on this set will be abandoned.`,
      )
    ) {
      return;
    }
    try {
      const res = await fetch(
        `/api/custom-puzzles?set=${encodeURIComponent(name)}`,
        { method: "DELETE" },
      );
      if (res.ok) refresh();
    } catch (err) {
      console.error(err);
    }
  };

  const canImport =
    setName.trim().length > 0 &&
    (mode === "pgn"
      ? pgn.trim().length > 0
      : fen.trim().length > 0 && solution.trim().length > 0);

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-4xl mx-auto px-4 py-6 lg:py-10 space-y-6">
        <div className="flex items-center justify-between">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate("/tactics/drills")}
            className="-ml-2">
            <ChevronLeft size={18} className="mr-1" />
            Drills
          </Button>
          <div className="flex items-center gap-2">
            <Library size={18} className="text-primary" />
            <h1 className="text-lg font-semibold text-foreground">My sets</h1>
          </div>
          <div className="w-[88px]" />
        </div>

        <p className="text-sm text-muted-foreground leading-snug">
          Add positions from your books — key endgames, exercises — and drill
          them in the book&apos;s order with Woodpecker cycles. They stay
          private to you and never change your tactics rating.
        </p>

        <section className="glass-card rounded-2xl p-4 lg:p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              Add positions
            </h2>
            <div className="flex gap-1 text-xs">
              <Button
                size="sm"
                variant={mode === "single" ? "default" : "outline"}
                onClick={() => setMode("single")}>
                One position
              </Button>
              <Button
                size="sm"
                variant={mode === "pgn" ? "default" : "outline"}
                onClick={() => setMode("pgn")}>
                Paste PGN
              </Button>
            </div>
          </div>

          <div>
            <label className="text-xs text-muted-foreground block mb-1.5">
              Set
            </label>
            <input
              value={setName}
              onChange={(e) => setSetName(e.target.value)}
              list="custom-set-names"
              placeholder="e.g. 100 Endgames – Rook endings"
              maxLength={80}
              className={inputClass}
            />
            <datalist id="custom-set-names">
              {sets?.map((s) => (
                <option key={s.name} value={s.name} />
              ))}
            </datalist>
          </div>

          {mode === "single" ? (
            <div className="space-y-3">
              <div>
                <label className="text-xs text-muted-foreground block mb-1.5">
                  Position (FEN) — the side to move is the side you play
                </label>
                <input
                  value={fen}
                  onChange={(e) => setFen(e.target.value)}
                  placeholder="8/8/8/4k3/8/8/4P3/4K3 w - - 0 1"
                  className={`${inputClass} font-mono text-xs`}
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground block mb-1.5">
                  Solution — your moves and the replies, e.g. 1. Kd2 Kd5 2. Kd3
                </label>
                <input
                  value={solution}
                  onChange={(e) => setSolution(e.target.value)}
                  placeholder="1. Kd2 Kd5 2. Kd3"
                  className={`${inputClass} font-mono text-xs`}
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground block mb-1.5">
                  Note (optional) — shown with the puzzle
                </label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Key idea: take the opposition"
                  maxLength={1000}
                  className={inputClass}
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="text-xs text-muted-foreground block mb-1.5">
                PGN — one game per puzzle, each with a [FEN &quot;...&quot;]
                header. Comments and side variations are ignored.
              </label>
              <textarea
                value={pgn}
                onChange={(e) => setPgn(e.target.value)}
                rows={10}
                placeholder={`[Event "Lucena position"]\n[FEN "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1"]\n\n1. Rd1+ Ke7 2. Kc7 Rc2+ 3. Kb6 Rb2+ 4. Kc6 *`}
                className={textareaClass}
              />
            </div>
          )}

          {error && (
            <p className="text-xs text-rose-400/90 leading-snug">{error}</p>
          )}
          {message && (
            <p className="text-xs text-emerald-400/90 leading-snug">{message}</p>
          )}
          {importErrors.length > 0 && (
            <div className="text-xs text-amber-300/90 space-y-0.5">
              <p className="font-medium">
                {importErrors.length} skipped:
              </p>
              <ul className="list-disc pl-5 space-y-0.5">
                {importErrors.slice(0, 20).map((e) => (
                  <li key={e.index}>
                    #{e.index}
                    {e.title ? ` (${e.title})` : ""}: {e.error}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Button
            onClick={handleImport}
            disabled={!canImport || importing}
            className="btn-primary-gradient">
            <Upload size={16} className="mr-2" />
            {importing ? "Adding…" : "Add to set"}
          </Button>
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            Your sets ({sets?.length ?? 0})
          </h2>
          {sets?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No sets yet. Add positions above.
            </p>
          )}
          <ul className="space-y-2">
            {sets?.map((s) => (
              <li
                key={s.name}
                className="glass-card rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">
                    {s.name}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {s.count} puzzle{s.count === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0 text-xs text-muted-foreground">
                  <label className="flex items-center gap-1">
                    From #
                    <input
                      type="number"
                      min={1}
                      max={s.count}
                      value={drillStart[s.name] ?? 1}
                      onChange={(e) =>
                        setDrillStart((d) => ({
                          ...d,
                          [s.name]: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="w-16 h-8 px-2 rounded-md bg-surface-2 border border-border/50 text-foreground"
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    Size
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={drillSize[s.name] ?? Math.min(50, s.count)}
                      onChange={(e) =>
                        setDrillSize((d) => ({
                          ...d,
                          [s.name]: Math.min(
                            100,
                            Math.max(1, Number(e.target.value) || 1),
                          ),
                        }))
                      }
                      className="w-16 h-8 px-2 rounded-md bg-surface-2 border border-border/50 text-foreground"
                    />
                  </label>
                  <Button
                    size="sm"
                    onClick={() => handleStartDrill(s.name)}
                    disabled={startingSet !== null}>
                    <Play size={14} className="mr-1" />
                    {startingSet === s.name ? "Starting…" : "Drill"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleDeleteSet(s.name, s.count)}
                    title="Delete set">
                    <Trash2 size={16} className="text-muted-foreground" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
