import { redirect } from "next/navigation";
import { ApiError, getActiveOrganization, requireAdminAreaAccess } from "@/lib/rbac";
import { SecuritySettings } from "@/components/settings/security-settings";

export default async function AdminSecurityPage() {
  let user;
  try {
    user = await requireAdminAreaAccess();
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 403) redirect("/dashboard");
    if (error instanceof ApiError && error.statusCode === 423) redirect("/dashboard");
    if (error instanceof ApiError && error.statusCode === 401) redirect("/login?callbackUrl=%2Fadmin%2Fsecurity");
    redirect("/dashboard");
  }
  if (user.role === "ORG_ADMIN") {
    const activeOrganization = user.orgId ? await getActiveOrganization(user.orgId) : null;
    if (!activeOrganization) redirect("/dashboard");
  }

  return (
    <section className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Password &amp; security</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Update your password and manage active sign-in sessions.
        </p>
      </div>
      <SecuritySettings />
    </section>
  );
}
