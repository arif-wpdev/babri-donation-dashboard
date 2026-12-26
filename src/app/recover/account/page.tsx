import Link from "next/link";

export default function RecoveryCodePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border bg-card p-6 text-center shadow-sm sm:p-8">
        <p className="text-sm font-medium text-primary">Account access</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Sign in with password</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Recovery codes are no longer needed. If you forgot your password, ask your organization admin or Super Admin to reset it.
        </p>
        <Link
          href="/login"
          className="mt-6 inline-flex h-10 items-center justify-center rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Back to sign in
        </Link>
      </section>
    </main>
  );
}
