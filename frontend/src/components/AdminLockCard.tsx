"use client";

import { useEffect, useState } from "react";

interface AdminLockCardProps {
  usernameHint: string;
  sectionLabel: string;
  onUnlock: (username: string, password: string) => Promise<void>;
}

export function AdminLockCard({ usernameHint, sectionLabel, onUnlock }: AdminLockCardProps) {
  const [username, setUsername] = useState(usernameHint || "admin");
  const [userEditedName, setUserEditedName] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!userEditedName && usernameHint) {
      setUsername(usernameHint);
    }
  }, [usernameHint, userEditedName]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    setError("");
    try {
      await onUnlock(username.trim(), password);
      setPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-amber-500/35 bg-slate-900/80 p-5 sm:p-8 flex justify-center">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
            <i className="fa-solid fa-shield-halved text-base" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-white break-words">
              Admin Settings Locked · {sectionLabel}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400 break-words">
              Sign in with the printer admin credentials configured in <code className="font-mono text-slate-300">.env</code> to
              manage settings. <strong>Overview</strong>, <strong>Print</strong>, and <strong>Scan</strong> remain
              fully accessible without signing in.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-400">
            <span>Admin Username</span>
            <input
              type="text"
              autoComplete="username"
              value={username}
              disabled={busy}
              onChange={(e) => {
                setUserEditedName(true);
                setUsername(e.target.value);
              }}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-400">
            <span>Admin Password / Printer PIN</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              disabled={busy}
              autoFocus
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter .env admin password"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
            />
          </label>

          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 font-mono text-xs text-rose-300 break-words">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || !username.trim() || !password}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-4 py-2.5 text-sm font-semibold text-slate-950 transition"
          >
            <i className={`fa-solid ${busy ? "fa-spinner fa-spin" : "fa-lock-open"}`} />
            <span>{busy ? "Verifying..." : "Unlock Admin Settings"}</span>
          </button>
        </form>
      </div>
    </section>
  );
}
