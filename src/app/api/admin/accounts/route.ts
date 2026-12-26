import { prisma } from "@/lib/prisma";
import { requireAdminAreaAccess, ApiError } from "@/lib/rbac";
import { canManageAdminOrganization, canViewAdminAccounts, getSimpleAccountStatus } from "@/lib/auth-session-policy";

export async function GET() {
  try {
    const actor = await requireAdminAreaAccess();
    if (actor.role === "ORG_ADMIN" && !actor.orgId) return Response.json({ error: "Organization not found" }, { status: 403 });
    const activeOrganization = actor.role === "ORG_ADMIN" ? await prisma.organization.findFirst({ where: { id: actor.orgId!, deletedAt: null }, select: { id: true } }) : null;
    if (actor.role === "ORG_ADMIN" && !activeOrganization) return Response.json({ error: "Organization not found" }, { status: 403 });

    const users = await prisma.user.findMany({
      where: actor.role === "SUPER_ADMIN"
        ? { role: { in: ["ORG_ADMIN", "ORG_USER"] }, OR: [{ orgId: null }, { org: { deletedAt: null } }] }
        : { role: "ORG_USER", orgId: actor.orgId!, org: { deletedAt: null } },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, email: true, phone: true, passwordHash: true, disabledAt: true, role: true, orgId: true, createdAt: true, org: { select: { name: true } } },
    });

    const data = users
      .filter((user) => canViewAdminAccounts(actor.role, user.role) && (actor.role === "SUPER_ADMIN" || Boolean(user.orgId && canManageAdminOrganization({ actorRole: actor.role, actorOrgId: actor.orgId, targetOrgId: user.orgId, targetOrganizationActive: true }))))
      .map((user) => ({
        id: user.id,
        name: user.name,
        email: user.email.endsWith("@phone.invalid") ? null : user.email,
        phone: user.phone,
        role: user.role,
        orgId: user.orgId,
        organization: user.org?.name ?? "—",
        createdAt: user.createdAt,
        status: getSimpleAccountStatus({ disabledAt: user.disabledAt, passwordHash: user.passwordHash }),
        hasPassword: Boolean(user.passwordHash),
        disabledAt: user.disabledAt,
      }));

    return Response.json({ data });
  } catch (error) {
    if (error instanceof ApiError) return Response.json({ error: error.message }, { status: error.statusCode });
    console.error("[GET /api/admin/accounts]", error);
    return Response.json({ error: "Could not load accounts" }, { status: 500 });
  }
}
