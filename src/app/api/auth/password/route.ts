import bcrypt from "bcryptjs";
import { signOut } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ApiError, requireAuth } from "@/lib/rbac";
import { ensureSameOrigin, requestIp, writeSecurityEvent } from "@/lib/auth-security";
import { changeOwnPasswordSchema } from "@/lib/validations/schemas";

export async function POST(request: Request) {
  try {
    ensureSameOrigin(request);
    const user = await requireAuth();

    const parsed = changeOwnPasswordSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return Response.json(
        { error: parsed.error.issues[0]?.message || "Invalid password input." },
        { status: 400 }
      );
    }

    const { currentPassword, newPassword } = parsed.data;
    if (currentPassword === newPassword) {
      return Response.json(
        { error: "New password must be different from your current password." },
        { status: 400 }
      );
    }

    const account = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, passwordHash: true },
    });

    if (!account?.passwordHash) {
      return Response.json(
        { error: "No password is set for this account. Ask an administrator to set one." },
        { status: 400 }
      );
    }

    const ip = requestIp(request.headers);
    const valid = await bcrypt.compare(currentPassword, account.passwordHash);
    if (!valid) {
      await writeSecurityEvent({
        userId: user.id,
        eventType: "PASSWORD_FAILURE",
        ip,
        userAgent: request.headers.get("user-agent"),
        details: { action: "self_password_change" },
      });
      return Response.json({ error: "Current password is incorrect." }, { status: 400 });
    }

    const newHash = await bcrypt.hash(newPassword, 12);
    const now = new Date();

    await prisma.$transaction(
      async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: {
            passwordHash: newHash,
            passwordChangedAt: now,
          },
        });
        await tx.authSession.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now },
        });
      },
      { isolationLevel: "Serializable", maxWait: 3_000, timeout: 10_000 }
    );

    await writeSecurityEvent({
      userId: user.id,
      eventType: "PASSWORD_CHANGED",
      ip,
      userAgent: request.headers.get("user-agent"),
    });

    const signedOut = await signOut({ redirect: false, redirectTo: "/login" });
    const response = Response.json({ success: true, signedOut: true });
    for (const cookie of signedOut.headers.getSetCookie()) {
      response.headers.append("set-cookie", cookie);
    }
    return response;
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof Error && error.message === "Invalid request origin") {
      return Response.json({ error: "Invalid request" }, { status: 400 });
    }
    console.error("[POST /api/auth/password] Failed");
    return Response.json({ error: "Could not change password." }, { status: 500 });
  }
}
