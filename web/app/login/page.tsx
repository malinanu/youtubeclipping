"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="grid min-h-screen place-items-center px-4">
      <form
        className="card w-full max-w-sm space-y-4 p-6"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await api.login(email, password);
            window.location.href = "/";
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="flex items-center gap-2 text-lg font-bold">
          <span className="grid h-8 w-8 place-items-center rounded-md bg-accent text-white">✂</span> ClipForge
        </div>
        <div>
          <label htmlFor="login-email" className="label">
            Email
          </label>
          <input id="login-email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label htmlFor="login-password" className="label">
            Password
          </label>
          <input
            id="login-password"
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button className="btn-primary w-full justify-center" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 pt-1 text-xs text-muted">
          <Link href="/privacy" className="hover:text-[#e7e9ef]">
            Privacy Policy
          </Link>
          <Link href="/terms" className="hover:text-[#e7e9ef]">
            Terms of Service
          </Link>
          <Link href="/data-deletion" className="hover:text-[#e7e9ef]">
            Data Deletion
          </Link>
        </div>
      </form>
    </div>
  );
}
