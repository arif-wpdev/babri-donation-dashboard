import { redirect } from "next/navigation";
import { ApiError, getActiveOrganization, requireAdminAreaAccess } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { canManageAdminOrganization, canViewAdminAccounts, getSimpleAccountStatus } from "@/lib/auth-session-policy";
import { AdminAccounts } from "@/components/admin/admin-accounts";

export default async function AdminAccountsPage() {
  let user;
  try {
    user = await requireAdminAreaAccess();
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 403) redirect("/dashboard");
    if (error instanceof ApiError && error.statusCode === 423) redirect("/dashboard");
    if (error instanceof ApiError && error.statusCode === 401) redirect("/login?callbackUrl=%2Fadmin%2Faccounts");
    redirect("/dashboard");
  }
  if (user.role === "ORG_ADMIN") {
    const activeOrganization = user.orgId ? await getActiveOrganization(user.orgId) : null;
    if (!activeOrganization) redirect("/dashboard");
  }

  const users = await prisma.user.findMany({
    where: user.role === "SUPER_ADMIN"
      ? { role: { in: ["ORG_ADMIN", "ORG_USER"] }, OR: [{ orgId: null }, { org: { deletedAt: null } }] }
      : { role: "ORG_USER", orgId: user.orgId!, org: { deletedAt: null } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      passwordHash: true,
      disabledAt: true,
      role: true,
      orgId: true,
      createdAt: true,
      org: { select: { name: true, deletedAt: true } },
    },
  });

  const scopedUsers = users.filter(
    (account) =>
      canViewAdminAccounts(user.role, account.role) &&
      (user.role === "SUPER_ADMIN" ||
        Boolean(
          account.orgId &&
            canManageAdminOrganization({
              actorRole: user.role,
              actorOrgId: user.orgId,
              targetOrgId: account.orgId,
              targetOrganizationActive: !account.org?.deletedAt,
            })
        ))
  );

  const organizations = user.role === "SUPER_ADMIN"
    ? await prisma.organization.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } })
    : [];

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">
          {user.role === "SUPER_ADMIN" ? "Accounts" : "Team accounts"}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {user.role === "SUPER_ADMIN"
            ? "Manage Org Admin and employee accounts across active organizations."
            : "Create employee accounts and reset passwords for your organization."}
        </p>
      </div>
      <AdminAccounts
        role={user.role}
        organizations={organizations}
        initialUsers={scopedUsers.map((account) => ({
          id: account.id,
          name: account.name,
          email: account.email.endsWith("@phone.invalid") ? null : account.email,
          phone: account.phone,
          role: account.role,
          orgId: account.orgId,
          organization: account.org?.name ?? "—",
          createdAt: account.createdAt.toISOString(),
          disabledAt: account.disabledAt?.toISOString() ?? null,
          status: getSimpleAccountStatus({ disabledAt: account.disabledAt, passwordHash: account.passwordHash }),
          hasPassword: Boolean(account.passwordHash),
        }))}
      />
    </section>
  );
}
