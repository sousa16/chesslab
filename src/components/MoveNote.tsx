"use client";

/**
 * A repertoire move's note ("why this move / the plan"). Editable when
 * `entryId` and `onSaved` are given: pencil to edit, empty text removes it.
 */
import { useState } from "react";
import { Lightbulb, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";

const MAX = 500;

export function MoveNote({
  note,
  label,
  entryId,
  onSaved,
  children,
}: {
  note: string | null;
  /** e.g. "Nf3" — shown before the note. */
  label?: string;
  entryId?: string;
  onSaved?: (note: string | null) => void;
  /** Extra controls under the note (e.g. a Continue button). */
  children?: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editable = Boolean(entryId && onSaved);

  if (!note && !editable && !children) return null;

  const save = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/repertoire-entries/${entryId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: draft }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Couldn't save the note");
      onSaved!(json.note ?? null);
      setEditing(false);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-left space-y-2">
      {editing ? (
        <>
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={MAX}
            rows={3}
            placeholder="Why this move? What's the plan?"
            aria-label="Move note"
            className="w-full rounded-lg bg-surface-2 border border-border/50 p-2 text-sm text-foreground"
          />
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={save} disabled={busy}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </Button>
            <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
              {draft.length}/{MAX}
            </span>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </>
      ) : (
        <div className="flex items-start gap-2">
          <Lightbulb size={14} className="mt-0.5 flex-shrink-0 text-amber-500" />
          <p className="flex-1 text-sm text-foreground whitespace-pre-line">
            {note ? (
              <>
                {label && <span className="font-mono font-semibold mr-1.5">{label}</span>}
                {note}
              </>
            ) : (
              <span className="text-muted-foreground">No note for this move.</span>
            )}
          </p>
          {editable && (
            <button
              onClick={() => {
                setDraft(note ?? "");
                setEditing(true);
              }}
              className="p-1 -m-1 text-muted-foreground hover:text-foreground"
              title={note ? "Edit note" : "Add a note"}
              aria-label={note ? "Edit note" : "Add a note"}>
              <Pencil size={13} />
            </button>
          )}
        </div>
      )}
      {!editing && children}
    </div>
  );
}
