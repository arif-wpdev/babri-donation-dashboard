"use client";

import { useEffect, useState } from "react";
import { KeyRound, Loader2, MonitorSmartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Session = {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  isCurrent: boolean;
};

export function SecuritySettings() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  const refresh = async () => {
    const response = await fetch("/api/auth/mfa/devices", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load active sessions");
    const result = await response.json();
    setSessions(result.sessions || []);
  };

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    fetch("/api/auth/mfa/devices", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load active sessions");
        return response.json();
      })
      .then((result) => {
        if (active) setSessions(result.sessions || []);
      })
      .catch((error: unknown) => {
        if (active && !(error instanceof DOMException && error.name === "AbortError")) {
          toast.error("Could not load security settings");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const handleChangePassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match.");
      return;
    }
    setSavingPassword(true);
    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || "Could not change password");
      }
      toast.success("Password updated. Please sign in with your new password.");
      window.location.assign("/login");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change password");
      setSavingPassword(false);
    }
  };

  const revokeSession = async (sessionId: string, isCurrent: boolean) => {
    const response = await fetch("/api/auth/mfa/devices", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result.error || "Could not sign out session");
    }
    toast.success("Session signed out");
    if (isCurrent) {
      window.location.assign("/login");
      return;
    }
    await refresh();
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="size-5" />
            Change password
          </CardTitle>
          <CardDescription>
            Update your account password. Changing your password signs out all active devices.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleChangePassword} className="space-y-4 max-w-md">
            <div className="space-y-2">
              <Label htmlFor="current-password">Current password</Label>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-password">New password</Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                placeholder="Min 8 characters"
                required
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-password">Confirm new password</Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={savingPassword}>
              {savingPassword && <Loader2 className="mr-2 size-4 animate-spin" />}
              Update password
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MonitorSmartphone className="size-5" />
            Active sessions
          </CardTitle>
          <CardDescription>
            Sign out a device to end its access immediately.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading sessions…</p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active sessions found.</p>
          ) : (
            sessions.map((session) => (
              <div
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"
              >
                <div>
                  <p className="font-medium">
                    {session.isCurrent ? "This device" : "Other device"} · Signed in{" "}
                    {new Date(session.createdAt).toLocaleString()}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Last activity {new Date(session.lastUsedAt).toLocaleString()}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void revokeSession(session.id, session.isCurrent).catch((error) =>
                      toast.error(error instanceof Error ? error.message : "Failed")
                    )
                  }
                >
                  <Trash2 className="mr-2 size-4" />
                  Sign out
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
