import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { Role } from "@prisma/client";
import { authConfig } from "@/auth.config";
import { enforceRateLimits, hashAuthValue, normalizeIdentifier, requestIp, writeSecurityEvent } from "@/lib/auth-security";
import { headers } from "next/headers";
import { env } from "@/env";
import { canAuthenticateAccount } from "@/lib/auth-session-policy";

// ─────────────────────────────────────────────────────────────────────────────
// Module augmentation — extend the built-in session/user types
// ─────────────────────────────────────────────────────────────────────────────
declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      phone?: string | null;
      image?: string | null;
      role: Role;
      orgId: string | null;
      orgSlug: string | null;
      authSessionId: string | null;
      mfaVerifiedAt: number | null;
    };
  }

  interface User {
    role: Role;
    orgId: string | null;
    orgSlug: string | null;
    phone?: string | null;
    authSessionId?: string | null;
    mfaVerifiedAt?: number | null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Validation schema for credentials (Phone or Email + Password)
// ─────────────────────────────────────────────────────────────────────────────
const credentialsSchema = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(8).max(256),
});

// ─────────────────────────────────────────────────────────────────────────────
// NextAuth v5 configuration
// ─────────────────────────────────────────────────────────────────────────────
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: PrismaAdapter(prisma),
  useSecureCookies: process.env.NODE_ENV === "production",
  session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
  jwt: { maxAge: 7 * 24 * 60 * 60 },

  providers: [
    Credentials({
      name: "Credentials",
      credentials: {
        identifier: { label: "Phone or email", type: "text" },
        password: { label: "Password", type: "password" },
      },

      async authorize(credentials) {
        const parsed = credentialsSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const { identifier, password } = parsed.data;
        const normalized = normalizeIdentifier(identifier);
        const isEmail = normalized.includes("@");
        if (isEmail) {
          if (normalized.endsWith("@phone.invalid") || !z.string().email().safeParse(normalized).success) {
            return null;
          }
        } else if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
          return null;
        }

        const requestHeaders = await headers();
        const ip = requestIp(requestHeaders);
        const rate = await enforceRateLimits([
          { key: `password-account:${hashAuthValue(normalized, "account")}`, limit: 10, windowMs: 15 * 60_000, blockMs: 30 * 60_000 },
          { key: `password-ip:${hashAuthValue(ip, "ip")}`, limit: 40, windowMs: 15 * 60_000, blockMs: 30 * 60_000 },
        ]);
        if (!rate.allowed) return null;

        const user = await prisma.user.findFirst({
          where: isEmail ? { email: normalized } : { phone: normalized },
          include: { org: { select: { id: true, slug: true, deletedAt: true } } },
        });

        const accountActive = user
          ? canAuthenticateAccount({
              role: user.role,
              disabledAt: user.disabledAt,
              organizationActive: !user.org?.deletedAt,
            })
          : false;

        if (!user || !accountActive || !user.passwordHash) {
          const dummyPasswordHash =
            env.AUTH_DUMMY_PASSWORD_HASH && /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(env.AUTH_DUMMY_PASSWORD_HASH)
              ? env.AUTH_DUMMY_PASSWORD_HASH
              : undefined;
          if (dummyPasswordHash) await bcrypt.compare(password, dummyPasswordHash);
          await writeSecurityEvent({
            userId: user?.id,
            eventType: "PASSWORD_FAILURE",
            ip,
            userAgent: requestHeaders.get("user-agent"),
            details: { knownAccount: Boolean(user) },
          });
          return null;
        }

        const isValid = await bcrypt.compare(password, user.passwordHash);
        if (!isValid) {
          await writeSecurityEvent({
            userId: user.id,
            eventType: "PASSWORD_FAILURE",
            ip,
            userAgent: requestHeaders.get("user-agent"),
          });
          return null;
        }

        const now = new Date();
        const authSession = await prisma.authSession.create({
          data: {
            userId: user.id,
            expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
            mobileLockEnabled: false,
          },
        });

        await writeSecurityEvent({
          userId: user.id,
          eventType: "LOGIN_SUCCESS",
          ip,
          userAgent: requestHeaders.get("user-agent"),
          details: { method: "password" },
        });

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          image: user.image,
          role: user.role,
          orgId: user.org?.id ?? null,
          orgSlug: user.org?.slug ?? null,
          authSessionId: authSession.id,
          mfaVerifiedAt: now.getTime(),
        };
      },
    }),
  ],
});
