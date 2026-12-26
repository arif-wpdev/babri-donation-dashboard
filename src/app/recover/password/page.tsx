import Link from "next/link";

export default function PasswordRecoveryPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border bg-card p-6 text-center shadow-sm sm:p-8">
        <p className="text-sm font-medium text-primary">Password help</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Resetting your password</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Ask your organization admin (or Super Admin) to set a new password from the Team or Admin Accounts page. Once signed in, you can change your password anytime under Password &amp; security.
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
