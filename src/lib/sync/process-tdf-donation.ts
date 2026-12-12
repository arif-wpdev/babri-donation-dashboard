import { prisma } from "@/lib/prisma";
import type { Prisma, DonationStatus } from "@prisma/client";
import { normalizePhone } from "@/lib/utils";
import { recalculateDonorStats } from "./process-order";

// ─────────────────────────────────────────────────────────────────────────────
// TDF Custom Plugin Donation shape
// ─────────────────────────────────────────────────────────────────────────────
export interface TdfDonation {
  id: number;
  donor_id?: number;
  donor_info: {
    name: string;
    email: string;
    phone: string;
  };
  amount: number;
  currency: string;
  campaign_id: number;
  campaign_name: string;
  gateway: string;
  transaction_id: string;
  status: string;
  created_at: string;
  updated_at: string;
  paid_at?: string | null;
  utm?: {
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
    fbp?: string;
    fbc?: string;
  };
}

export interface ProcessTdfOptions {
  skipRecalculate?: boolean;
}

export const TDF_STATUS_MAP: Record<string, DonationStatus> = {
  pending: "PENDING",
  processing: "PROCESSING",
  "on-hold": "ON_HOLD",
  completed: "COMPLETED",
  cancelled: "CANCELLED",
  refunded: "REFUNDED",
  failed: "FAILED",
  trash: "TRASH",
};

export function isTdfDonationValidStatus(status?: string | null): boolean {
  const normalized = (status || "").trim().toLowerCase();
  return normalized === "processing" || normalized === "completed";
}

export function mapTdfDonationStatus(status?: string | null): DonationStatus {
  const normalized = (status || "").trim().toLowerCase();
  if (normalized === "processing") return "COMPLETED";
  return TDF_STATUS_MAP[normalized] || "PENDING";
}

export function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}

export function parseTdfDate(dateStr?: string | null): Date | null {
  if (!dateStr) return null;

  // The WP REST API or plugin might incorrectly append "Z" to local time.
  // Strip any existing "Z" since we know it represents Bangladesh Local Time.
  let cleanStr = dateStr.replace("Z", "").trim();
  if (!cleanStr) return null;

  // Replace space with T to make it a valid ISO string
  cleanStr = cleanStr.replace(" ", "T");

  const parsed = cleanStr.match(/[+-]\d\d:\d\d$/)
    ? new Date(cleanStr)
    : new Date(cleanStr + "+06:00");

  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function buildTdfDonationInput(
  donation: TdfDonation,
  orgId: string,
  donorId: string | null,
  fundId: string | null,
  existingPaidAt?: Date | null
): Prisma.DonationUncheckedCreateInput {
  const createdAt = parseTdfDate(donation.created_at);
  const updatedAt = parseTdfDate(donation.updated_at);
  const paidAt =
    existingPaidAt ??
    parseTdfDate(donation.paid_at) ??
    updatedAt ??
    createdAt ??
    new Date();

  return {
    tdfDonationId: donation.id,
    orgId,
    donorId,
    fundId,
    status: mapTdfDonationStatus(donation.status),
    currency: donation.currency ?? "BDT",
    total: donation.amount,
    subtotal: donation.amount,
    paymentMethod: donation.gateway || null,
    paymentMethodTitle: donation.gateway || null,
    transactionId: donation.transaction_id || null,
    wcDateCreated: createdAt,
    wcDateModified: updatedAt,
    wcDateCompleted: paidAt,
    wcDatePaid: paidAt,
    utmSource: donation.utm?.utm_source || null,
    utmMedium: donation.utm?.utm_medium || null,
    utmCampaign: donation.utm?.utm_campaign || null,
    source: "custom_plugin",
    syncedAt: new Date(),
    lineItems: [{ name: donation.campaign_name, total: donation.amount }],
  };
}

export async function resolveTdfFundId(
  orgId: string,
  campaignId: number,
  campaignName: string
): Promise<string> {
  const byTdfId = await prisma.fund.findUnique({
    where: {
      orgId_tdfFundId: { orgId, tdfFundId: campaignId },
    },
    select: { id: true },
  });
  if (byTdfId) return byTdfId.id;

  const byName = await prisma.fund.findFirst({
    where: { orgId, name: campaignName },
    select: { id: true },
  });
  if (byName) {
    await prisma.fund.update({
      where: { id: byName.id },
      data: { tdfFundId: campaignId },
    }).catch((err) => {
      if (!isUniqueConstraintError(err)) throw err;
    });
    return byName.id;
  }

  const rawSlug = campaignName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");

  try {
    const newFund = await prisma.fund.create({
      data: {
        orgId,
        tdfFundId: campaignId,
        name: campaignName,
        slug: rawSlug || `tdf-fund-${campaignId}`,
        status: "publish",
        source: "custom_plugin",
      },
      select: { id: true },
    });
    return newFund.id;
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const concurrentFund = await prisma.fund.findUnique({
        where: { orgId_tdfFundId: { orgId, tdfFundId: campaignId } },
        select: { id: true },
      });
      if (concurrentFund) return concurrentFund.id;
    }
    throw err;
  }
}

export async function resolveTdfDonorId(
  orgId: string,
  donation: TdfDonation
): Promise<string | null> {
  const orderPhone = donation.donor_info?.phone?.trim() || null;
  const normPhone = normalizePhone(orderPhone);
  const orderEmail = donation.donor_info?.email?.trim() || null;
  const donorName = donation.donor_info?.name?.trim() || "";
  const tdfDonorId = donation.donor_id && donation.donor_id > 0 ? donation.donor_id : null;

  if (normPhone) {
    const byPhone = await prisma.donor.findFirst({
      where: { orgId, normalizedPhone: normPhone },
      select: { id: true },
    });
    if (byPhone) return byPhone.id;
  }

  if (tdfDonorId) {
    const byTdfId = await prisma.donor.findUnique({
      where: { orgId_tdfDonorId: { orgId, tdfDonorId } },
      select: { id: true },
    });
    if (byTdfId) return byTdfId.id;
  }

  if (!normPhone && !orderEmail && !donorName && !tdfDonorId) {
    return null;
  }

  const names = donorName ? donorName.split(/\s+/) : [];
  const firstName = names[0] || (tdfDonorId ? "Anonymous" : null);
  const lastName = names.length > 1 ? names.slice(1).join(" ") : null;

  try {
    const newDonor = await prisma.donor.create({
      data: {
        orgId,
        tdfDonorId,
        firstName,
        lastName,
        email: orderEmail,
        phone: orderPhone,
        normalizedPhone: normPhone,
        isPayingCustomer: true,
        ordersCount: 0,
        totalSpent: 0,
        source: "custom_plugin",
      },
      select: { id: true },
    });
    return newDonor.id;
  } catch (err) {
    if (isUniqueConstraintError(err) && tdfDonorId) {
      const concurrentDonor = await prisma.donor.findUnique({
        where: { orgId_tdfDonorId: { orgId, tdfDonorId } },
        select: { id: true },
      });
      if (concurrentDonor) return concurrentDonor.id;
    }
    throw err;
  }
}

/**
 * Processes a single TDF donation (sync/webhook) and creates/updates Donor & Donation.
 */
export async function processTdfDonation(
  donation: TdfDonation,
  orgId: string,
  options?: ProcessTdfOptions
): Promise<"added" | "updated" | "ignored"> {
  const existing = await prisma.donation.findUnique({
    where: { orgId_tdfDonationId: { orgId, tdfDonationId: donation.id } },
    select: { id: true, donorId: true, wcDatePaid: true },
  });

  if (!isTdfDonationValidStatus(donation.status)) {
    if (existing) {
      await prisma.donation.delete({
        where: { id: existing.id },
      });
      if (!options?.skipRecalculate && existing.donorId) {
        await recalculateDonorStats(orgId, existing.donorId);
      }
      return "updated"; // Count as updated for sync logs
    }

    return "ignored";
  }

  // ── Resolve Fund (Campaign) ────────────────────────────────────────────────
  const fundId = donation.campaign_id
    ? await resolveTdfFundId(orgId, donation.campaign_id, donation.campaign_name || `Fund #${donation.campaign_id}`)
    : null;

  // ── Resolve Donor ──────────────────────────────────────────────────────────
  const donorId = await resolveTdfDonorId(orgId, donation);
  const donationData = buildTdfDonationInput(
    donation,
    orgId,
    donorId,
    fundId,
    existing?.wcDatePaid
  );

  let result: "added" | "updated" = "added";

  if (existing) {
    await prisma.donation.update({
      where: { orgId_tdfDonationId: { orgId, tdfDonationId: donation.id } },
      data: donationData,
    });
    result = "updated";
  } else {
    await prisma.donation.create({ data: donationData });
  }

  // Recalculate stats for this specific donor in single-event mode (e.g. webhook)
  if (!options?.skipRecalculate) {
    if (donorId) {
      await recalculateDonorStats(orgId, donorId);
    }
    if (existing?.donorId && existing.donorId !== donorId) {
      await recalculateDonorStats(orgId, existing.donorId);
    }
  }

  return result;
}
