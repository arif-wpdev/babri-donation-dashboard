"use client";

import { useEffect, useRef, useState } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  User,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { OverlayLoader } from "@/components/ui/overlay-loader";

export function LoginForm({ callbackUrl }: { callbackUrl?: string }) {
  const router = useRouter();
  const isNavigatingRef = useRef(false);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Signing in...");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    router.prefetch("/dashboard");
  }, [router]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsPending(true);
    setErrorMsg(null);
    setStatusMessage("Signing in...");

    try {
      const { getSession, signIn } = await import("next-auth/react");
      const result = await signIn("credentials", {
        identifier: identifier.trim(),
        password,
        redirect: false,
      });

      if (!result || result.error) {
        throw new Error("Invalid phone/email or password.");
      }

      isNavigatingRef.current = true;
      setIsNavigating(true);
      setStatusMessage("Redirecting...");

      let destination = callbackUrl;
      if (!destination) {
        const session = await getSession();
        const role = session?.user?.role;
        destination =
          role === "SUPER_ADMIN"
            ? "/admin/organizations"
            : role === "ORG_ADMIN"
              ? "/admin"
              : "/dashboard";
      }

      window.location.replace(destination || "/dashboard");
    } catch (error) {
      isNavigatingRef.current = false;
      setIsNavigating(false);
      setErrorMsg(
        error instanceof Error ? error.message : "Invalid phone/email or password."
      );
      setIsPending(false);
    }
  };

  return (
    <div className="w-full">
      <OverlayLoader
        visible={isPending || isNavigating}
        message={statusMessage}
      />

      {errorMsg && (
        <div className="mb-4 bg-red-50 text-red-700 px-4 py-3 rounded-2xl text-xs sm:text-sm border border-red-100 flex items-start gap-2.5 shadow-sm animate-in fade-in duration-200">
          <AlertCircle className="size-4 shrink-0 text-red-500 mt-0.5" />
          <div className="flex-1 leading-snug">{errorMsg}</div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4 w-full">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="identifier" className="text-xs font-semibold text-slate-700">
            Phone number or Email
          </Label>
          <div className="relative">
            <User className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400 pointer-events-none" />
            <Input
              id="identifier"
              name="identifier"
              type="text"
              autoComplete="username"
              placeholder="01XXXXXXXXX or email@example.com"
              required
              value={identifier}
              onChange={(event) => {
                setIdentifier(event.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              className="h-12 pl-10 rounded-2xl bg-slate-50/70 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-4 focus:ring-emerald-600/10 transition-all font-medium text-base sm:text-sm shadow-none"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password" className="text-xs font-semibold text-slate-700">
            Password
          </Label>
          <div className="relative">
            <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400 pointer-events-none" />
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              minLength={8}
              placeholder="Enter your password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              className="h-12 pl-10 pr-11 rounded-2xl bg-slate-50/70 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-4 focus:ring-emerald-600/10 transition-all text-base sm:text-sm shadow-none"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors p-1"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>

        <div className="pt-2">
          <Button
            type="submit"
            disabled={isPending || isNavigating}
            className="h-12 w-full rounded-2xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-sm shadow-md shadow-emerald-800/15 transition-all active:scale-[0.99]"
          >
            {isPending || isNavigating ? (
              <Loader2 className="mx-auto size-4 animate-spin" />
            ) : (
              <span className="flex items-center justify-center gap-2">
                Sign In <ArrowRight className="size-4" />
              </span>
            )}
          </Button>
        </div>

        <p className="pt-1 text-center text-xs text-slate-500">
          Forgot your password? Ask your organization admin to reset it.
        </p>
      </form>
    </div>
  );
}
