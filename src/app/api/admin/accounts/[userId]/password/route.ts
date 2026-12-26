import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ApiError, requireAdminAreaAccess } from "@/lib/rbac";
import { canAdminResetAccountPassword } from "@/lib/auth-session-policy";
import { ensureSameOrigin, requestIp, writeSecurityEvent } from "@/lib/auth-security";
import { adminResetPasswordSchema } from "@/lib/validations/schemas";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    ensureSameOrigin(request);
    const actor = await requireAdminAreaAccess();
    const { userId } = await params;

    const parsed = adminResetPasswordSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return Response.json(
        { error: parsed.error.issues[0]?.message || "Password must be at least 8 characters." },
        { status: 400 }
      );
    }

    const target = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        orgId: true,
        disabledAt: true,
        org: { select: { deletedAt: true } },
      },
    });

    if (!target) {
      return Response.json({ error: "Account not found." }, { status: 404 });
    }

    const allowed = canAdminResetAccountPassword({
      actorRole: actor.role,
      actorOrgId: actor.orgId,
      targetRole: target.role,
      targetOrgId: target.orgId,
      targetOrganizationActive: !target.org?.deletedAt,
    });
    if (!allowed) {
      return Response.json({ error: "Forbidden." }, { status: 403 });
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    const now = new Date();

    const updated = await prisma.$transaction(
      async (tx) => {
        const res = await tx.user.updateMany({
          where: {
            id: target.id,
            role: target.role,
            orgId: target.orgId,
            ...(target.orgId ? { org: { deletedAt: null } } : {}),
          },
          data: {
            passwordHash,
            passwordChangedAt: now,
          },
        });
        if (res.count !== 1) return false;
        await tx.authSession.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: { revokedAt: now },
        });
        return true;
      },
      { isolationLevel: "Serializable", maxWait: 3_000, timeout: 10_000 }
    );

    if (!updated) {
      return Response.json({ error: "Account changed. Refresh and try again." }, { status: 409 });
    }

    await writeSecurityEvent({
      userId: target.id,
      eventType: "PASSWORD_RESET",
      ip: requestIp(request.headers),
      userAgent: request.headers.get("user-agent"),
      details: { action: "admin_password_reset", actorRole: actor.role },
    });

    return Response.json({
      success: true,
      data: {
        id: target.id,
        status: target.disabledAt ? "disabled" : "active",
        hasPassword: true,
      },
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof Error && error.message === "Invalid request origin") {
      return Response.json({ error: "Invalid request" }, { status: 400 });
    }
    console.error("[POST /api/admin/accounts/[userId]/password] Failed");
    return Response.json({ error: "Could not update password." }, { status: 500 });
  }
}
