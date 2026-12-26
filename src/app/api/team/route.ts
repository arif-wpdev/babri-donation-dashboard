import type { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { requireAuth, ApiError } from "@/lib/rbac";
import { z } from "zod";
import { canAccessAdminArea, canProvisionAdminAccount, isPhoneOnlyEmployeeInviteAllowed } from "@/lib/auth-session-policy";
import { normalizeBangladeshMobile } from "@/lib/bangladesh-phone";
import { ensureSameOrigin } from "@/lib/auth-security";

const createEmployeeSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().min(8).max(24),
  email: z.string().trim().email("Enter a valid email address").optional().or(z.literal("")),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  orgId: z.string().min(1).max(64).optional(),
}).strict();
const teamQuerySchema = z.object({ orgId: z.string().min(1).max(64).optional() }).strict();

/**
 * GET /api/team
 * Returns a list of employees for the current organization.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    
    // Only ORG_ADMIN and SUPER_ADMIN can view the team
    if (!canAccessAdminArea(user.role)) {
      throw new ApiError("Forbidden", 403);
    }

    let orgId = user.orgId;
    const query = teamQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    const requestedOrgId = user.role === "SUPER_ADMIN" && query.success ? query.data.orgId : null;
    if (requestedOrgId) orgId = requestedOrgId;

    const activeOrganization = orgId ? await prisma.organization.findFirst({ where: { id: orgId, deletedAt: null }, select: { id: true } }) : null;
    if (!orgId || !activeOrganization || (user.role === "ORG_ADMIN" && orgId !== user.orgId)) {
      throw new ApiError(user.role === "SUPER_ADMIN" ? "Select an active organization" : "Organization not found", user.role === "SUPER_ADMIN" ? 400 : 403);
    }

    const users = await prisma.user.findMany({
      where: { orgId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        passwordHash: true,
        disabledAt: true,
        createdAt: true,
      },
    });

    return Response.json({
      data: users.map(({ passwordHash, email, ...member }) => ({
        ...member,
        email: email.endsWith("@phone.invalid") ? null : email,
        hasPassword: Boolean(passwordHash),
      })),
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof Error && error.message === "Invalid request origin") return Response.json({ error: "Invalid request" }, { status: 400 });
    console.error("[GET /api/team]", error);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * POST /api/team
 * Creates a new ORG_USER employee account.
 */
export async function POST(request: NextRequest) {
  try {
    ensureSameOrigin(request);
    const user = await requireAuth();
    
    // Only ORG_ADMIN and SUPER_ADMIN can create employees
    if (!canAccessAdminArea(user.role)) {
      throw new ApiError("Forbidden", 403);
    }

    const body = await request.json().catch(() => null);
    const parsed = createEmployeeSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
    }
    const orgId = user.role === "ORG_ADMIN" ? user.orgId : parsed.data.orgId ?? null;

    const activeOrganization = orgId ? await prisma.organization.findFirst({ where: { id: orgId, deletedAt: null }, select: { id: true } }) : null;
    if (!orgId || !activeOrganization) {
      throw new ApiError(user.role === "SUPER_ADMIN" ? "Select an active organization" : "Organization not found", user.role === "SUPER_ADMIN" ? 400 : 403);
    }
    if (!canProvisionAdminAccount({ actorRole: user.role, actorOrgId: user.orgId, targetRole: "ORG_USER", targetOrgId: orgId, targetOrganizationActive: true })) {
      throw new ApiError("Forbidden", 403);
    }

    const { name, email: suppliedEmail, password } = parsed.data;
    const phone = normalizeBangladeshMobile(parsed.data.phone);
    if (!phone) return Response.json({ error: "Enter a valid Bangladeshi mobile number." }, { status: 400 });

    const cleanEmail = suppliedEmail?.trim().toLowerCase() || `phone-${phone.replace(/\D/g, "")}@phone.invalid`;
    const existing = await prisma.user.findFirst({
      where: { OR: [{ phone }, { email: cleanEmail }] },
      select: { id: true, phone: true },
    });
    if (!isPhoneOnlyEmployeeInviteAllowed({ role: user.role, phoneAlreadyRegistered: Boolean(existing) })) {
      if (existing) {
        return Response.json(
          { error: existing.phone === phone ? "An account with this phone number already exists." : "An account with this email already exists." },
          { status: 409 }
        );
      }
      throw new ApiError("Forbidden", 403);
    }

    const passwordHash = await bcrypt.hash(password, 12);
    let newUser;
    try {
      newUser = await prisma.user.create({
        data: {
          name,
          email: cleanEmail,
          phone,
          passwordHash,
          passwordChangedAt: new Date(),
          role: "ORG_USER",
          orgId,
        },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          orgId: true,
          createdAt: true,
        },
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        return Response.json({ error: "An account with this phone number or email already exists." }, { status: 409 });
      }
      throw error;
    }

    return Response.json(
      {
        data: {
          ...newUser,
          email: newUser.email.endsWith("@phone.invalid") ? null : newUser.email,
          hasPassword: true,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof Error && error.message === "Invalid request origin") return Response.json({ error: "Invalid request" }, { status: 400 });
    console.error("[POST /api/team]", error);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}
