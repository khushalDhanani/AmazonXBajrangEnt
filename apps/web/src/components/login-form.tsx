"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export function LoginForm({ configured, nextPath }: { configured: boolean; nextPath: string }) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!configured) return;
    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? `Sign in failed (${response.status})`);
        setSubmitting(false);
        return;
      }
      router.push(nextPath);
      router.refresh();
    } catch {
      setError("Could not reach the server");
      setSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-sm shadow-sm">
      <CardHeader>
        <CardTitle>
          <h1 className="text-title">Sign in</h1>
        </CardTitle>
        <CardDescription>Amazon India Seller Dashboard</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!configured ? (
          <p
            role="alert"
            className="rounded-lg border border-status-danger-border bg-status-danger-bg px-3 py-2 text-body text-status-danger-fg"
          >
            Authentication is not configured. Set AUTH_USERNAME, AUTH_PASSWORD, and AUTH_SECRET in
            your environment and restart the server.
          </p>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid gap-1.5">
            <label htmlFor="login-username" className="text-caption font-medium">
              Username
            </label>
            <Input
              id="login-username"
              name="username"
              autoComplete="username"
              required
              disabled={!configured || submitting}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="login-password" className="text-caption font-medium">
              Password
            </label>
            <Input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              disabled={!configured || submitting}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>

          {error ? (
            <p role="alert" className="text-caption text-status-danger-fg">
              {error}
            </p>
          ) : null}

          <Button
            type="submit"
            className="h-touch w-full md:h-9"
            disabled={!configured || submitting}
          >
            {submitting ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
