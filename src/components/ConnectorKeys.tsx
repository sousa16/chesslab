"use client";

/**
 * Settings → Connector: create, list and revoke the personal API keys
 * that let Claude (or another MCP client) use chesslab's connector.
 */
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Plug, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface KeyRow {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

function fmtDate(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString() : "never";
}

export function ConnectorKeys() {
  const [keys, setKeys] = useState<KeyRow[] | null>(null);
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/user/api-keys");
    if (res.ok) setKeys((await res.json()).keys);
    else setError("Couldn't load your keys");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/user/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() || "Claude" }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't create the key");
      setNewKey(body.key);
      setCopied(false);
      setName("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (k: KeyRow) => {
    if (!window.confirm(`Revoke "${k.name}"? Anything using it loses access at once.`)) return;
    const res = await fetch(`/api/user/api-keys/${k.id}`, { method: "DELETE" });
    if (!res.ok) setError("Couldn't revoke the key");
    await load();
  };

  const copy = async () => {
    if (!newKey) return;
    await navigator.clipboard.writeText(newKey);
    setCopied(true);
  };

  const endpoint = typeof window !== "undefined" ? `${window.location.origin}/api/mcp` : "/api/mcp";

  return (
    <div className="bg-background rounded-lg border border-border divide-y divide-border">
      <div className="p-3 sm:p-4 flex items-start gap-3">
        <Plug size={20} className="text-muted-foreground flex-shrink-0 mt-0.5" />
        <div className="min-w-0 space-y-1">
          <p className="text-sm sm:text-base font-medium text-foreground">API keys</p>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Let Claude read and plan your training week and work on your repertoire. Connector
            address: <code className="break-all">{endpoint}</code>
          </p>
        </div>
      </div>

      {newKey && (
        <div className="p-3 sm:p-4 space-y-2 bg-primary/5">
          <p className="text-sm font-medium text-foreground">
            Copy your new key now — it won&apos;t be shown again.
          </p>
          <div className="flex gap-2">
            <code className="flex-1 min-w-0 truncate rounded-md bg-surface-2 px-2 py-1.5 text-xs">
              {newKey}
            </code>
            <Button size="sm" variant="outline" onClick={copy} className="gap-1.5">
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setNewKey(null)}>
            Done
          </Button>
        </div>
      )}

      {keys?.map((k) => (
        <div key={k.id} className="p-3 sm:p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground truncate">{k.name}</p>
            <p className="text-xs text-muted-foreground">
              {k.prefix}… · created {fmtDate(k.createdAt)} · last used {fmtDate(k.lastUsedAt)}
            </p>
          </div>
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Revoke ${k.name}`}
            onClick={() => revoke(k)}
            className="text-muted-foreground hover:text-destructive">
            <Trash2 size={16} />
          </Button>
        </div>
      ))}

      <div className="p-3 sm:p-4 flex gap-2">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Key name, e.g. Claude"
          maxLength={60}
          aria-label="New key name"
        />
        <Button onClick={create} disabled={busy}>
          Create key
        </Button>
      </div>
      {error && <p className="p-3 sm:p-4 text-sm text-destructive">{error}</p>}
    </div>
  );
}
