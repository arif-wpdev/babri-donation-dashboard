import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/utils";
import {
  buildTdfDonationInput,
  isTdfDonationValidStatus,
  parseTdfDate,
  resolveTdfDonorId,
  resolveTdfFundId,
  type TdfDonation,
} from "./process-tdf-donation";
import { recalculateDonorStats } from "./process-order";

export interface SyncDonationsResult {
  total: number;
  added: number;
  updated: number;
}

export interface SyncTdfOptions {
  since?: Date | null;
  lookbackDays?: number;
  maxDurationMs?: number;
}

const DEFAULT_LOOKBACK_DAYS = 30;
const MIN_LOOKBACK_HOURS = 48;
const OVERLAP_HOURS = 2;
const MAX_PAGES = 50;
const PER_PAGE = 100;
const FETCH_CONCURRENCY = 4;
const UPDATE_CONCURRENCY = 15;
const DEFAULT_MAX_DURATION_MS = 45_000;

interface TdfApiPageResponse {
  data?: TdfDonation[];
  pages?: number;
}

function computeModifiedAfter(options?: SyncTdfOptions): string {
  const now = Date.now();
  const maxLookbackMs = (options?.lookbackDays ?? DEFAULT_LOOKBACK_DAYS) * 24 * 60 * 60 * 1000;
  const oldestAllowed = new Date(now - maxLookbackMs);

  let startDate = oldestAllowed;
  if (options?.since && !options?.lookbackDays) {
    const sinceWithOverlap = new Date(options.since.getTime() - OVERLAP_HOURS * 60 * 60 * 1000);
    const minWindowStart = new Date(now - MIN_LOOKBACK_HOURS * 60 * 60 * 1000);
    const candidate = sinceWithOverlap < minWindowStart ? sinceWithOverlap : minWindowStart;
    startDate = candidate > oldestAllowed ? candidate : oldestAllowed;
  }

  return startDate.toISOString().replace("T", " ").substring(0, 19);
}

async function fetchTdfPage(
  cleanBaseUrl: string,
  tdfApiKey: string,
  page: number,
  modifiedAfter: string
): Promise<TdfApiPageResponse> {
  const url = new URL(`${cleanBaseUrl}/wp-json/tdf-donation/v1/donations`);
  url.searchParams.set("page", String(page));
  url.searchParams.set("per_page", String(PER_PAGE));
  url.searchParams.set("modified_after", modifiedAfter);
  url.searchParams.set("order", "desc");

  const response = await fetch(url.toString(), {
    headers: { "X-TDF-Api-Key": tdfApiKey },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`TDF API Error: ${response.status} ${response.statusText}`);
  }

  return (await response.json()) as TdfApiPageResponse;
}

/**
 * Fetches donations from the Custom TDF Plugin REST API and batch-syncs them
 * to avoid per-row DB roundtrips timing out in serverless functions.
 */
export async function syncTdfDonations(
  orgId: string,
  tdfApiKey: string,
  baseUrl: string,
  options?: SyncTdfOptions
): Promise<SyncDonationsResult> {
  const cleanBaseUrl = baseUrl.replace(/\/+$/, "");
  const modifiedAfter = computeModifiedAfter(options);
  const maxDurationMs = options?.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
  const startedAt = Date.now();

  // 1. Fetch page 1, then remaining pages in small concurrent batches
  const firstPage = await fetchTdfPage(cleanBaseUrl, tdfApiKey, 1, modifiedAfter);
  const firstRows = firstPage.data ?? [];
  if (firstRows.length === 0) {
    return { total: 0, added: 0, updated: 0 };
  }

  const totalPages = Math.min(firstPage.pages || 1, MAX_PAGES);
  const allRows: TdfDonation[] = [...firstRows];

  for (let startPage = 2; startPage <= totalPages; startPage += FETCH_CONCURRENCY) {
    if (Date.now() - startedAt > maxDurationMs) {
      console.warn(`[TDF_SYNC] Stopping page fetch at page ${startPage} for org ${orgId} to stay within time budget.`);
      break;
    }
    const batchPages = Array.from(
      { length: Math.min(FETCH_CONCURRENCY, totalPages - startPage + 1) },
      (_, idx) => startPage + idx
    );
    const responses = await Promise.all(
      batchPages.map((p) => fetchTdfPage(cleanBaseUrl, tdfApiKey, p, modifiedAfter))
    );
    for (const res of responses) {
      if (res.data?.length) allRows.push(...res.data);
    }
  }

  // Deduplicate by TDF donation ID (keep first/latest occurrence)
  const dedupedById = new Map<number, TdfDonation>();
  for (const row of allRows) {
    if (!dedupedById.has(row.id)) {
      dedupedById.set(row.id, row);
    }
  }
  const uniqueDonations = Array.from(dedupedById.values());

  const invalidIds: number[] = [];
  const validDonations: TdfDonation[] = [];
  for (const donation of uniqueDonations) {
    if (isTdfDonationValidStatus(donation.status)) {
      validDonations.push(donation);
    } else {
      invalidIds.push(donation.id);
    }
  }

  let added = 0;
  let updated = 0;

  // 2. Bulk-delete any previously stored donations that are no longer valid
  if (invalidIds.length > 0) {
    const delResult = await prisma.donation.deleteMany({
      where: { orgId, tdfDonationId: { in: invalidIds } },
    });
    updated += delResult.count;
  }

  if (validDonations.length === 0) {
    if (updated > 0) await recalculateDonorStats(orgId);
    return { total: uniqueDonations.length, added: 0, updated };
  }

  // 3. Preload funds, matching donors, and existing donations in bulk
  const normPhones = Array.from(
    new Set(
      validDonations
        .map((d) => normalizePhone(d.donor_info?.phone?.trim() || null))
        .filter((p): p is string => Boolean(p))
    )
  );
  const tdfDonorIds = Array.from(
    new Set(
      validDonations
        .map((d) => (d.donor_id && d.donor_id > 0 ? d.donor_id : null))
        .filter((id): id is number => id !== null)
    )
  );
  const validIds = validDonations.map((d) => d.id);

  const donorOrFilters: Prisma.DonorWhereInput[] = [];
  if (normPhones.length > 0) donorOrFilters.push({ normalizedPhone: { in: normPhones } });
  if (tdfDonorIds.length > 0) donorOrFilters.push({ tdfDonorId: { in: tdfDonorIds } });

  const [funds, donors, existingDonations] = await Promise.all([
    prisma.fund.findMany({
      where: { orgId },
      select: { id: true, tdfFundId: true, name: true },
    }),
    donorOrFilters.length > 0
      ? prisma.donor.findMany({
          where: { orgId, OR: donorOrFilters },
          select: { id: true, normalizedPhone: true, tdfDonorId: true },
        })
      : Promise.resolve([]),
    prisma.donation.findMany({
      where: { orgId, tdfDonationId: { in: validIds } },
      select: {
        id: true,
        tdfDonationId: true,
        donorId: true,
        fundId: true,
        status: true,
        total: true,
        wcDateModified: true,
        wcDatePaid: true,
        utmSource: true,
        utmCampaign: true,
      },
    }),
  ]);

  const fundByTdfId = new Map<number, string>();
  const fundByName = new Map<string, string>();
  for (const f of funds) {
    if (f.tdfFundId !== null) fundByTdfId.set(f.tdfFundId, f.id);
    fundByName.set(f.name, f.id);
  }

  const donorByPhone = new Map<string, string>();
  const donorByTdfId = new Map<number, string>();
  for (const d of donors) {
    if (d.normalizedPhone) donorByPhone.set(d.normalizedPhone, d.id);
    if (d.tdfDonorId !== null) donorByTdfId.set(d.tdfDonorId, d.id);
  }

  const existingByTdfId = new Map<number, (typeof existingDonations)[number]>();
  for (const e of existingDonations) {
    if (e.tdfDonationId !== null) existingByTdfId.set(e.tdfDonationId, e);
  }

  // 4. Resolve funds/donors (creating only missing ones) & partition into creates vs changed updates
  const toCreate: Prisma.DonationCreateManyInput[] = [];
  const toUpdate: Array<{ id: string; data: Prisma.DonationUncheckedUpdateInput }> = [];

  for (const donation of validDonations) {
    try {
      let fundId: string | null = null;
      if (donation.campaign_id) {
        fundId = fundByTdfId.get(donation.campaign_id) ?? null;
        if (!fundId) {
          const campaignName = donation.campaign_name || `Fund #${donation.campaign_id}`;
          fundId = fundByName.get(campaignName) ?? null;
          if (!fundId) {
            fundId = await resolveTdfFundId(orgId, donation.campaign_id, campaignName);
            fundByName.set(campaignName, fundId);
          }
          fundByTdfId.set(donation.campaign_id, fundId);
        }
      }

      const normPhone = normalizePhone(donation.donor_info?.phone?.trim() || null);
      const tdfDonorId = donation.donor_id && donation.donor_id > 0 ? donation.donor_id : null;
      let donorId: string | null =
        (normPhone ? donorByPhone.get(normPhone) : undefined) ??
        (tdfDonorId ? donorByTdfId.get(tdfDonorId) : undefined) ??
        null;

      if (!donorId) {
        donorId = await resolveTdfDonorId(orgId, donation);
        if (donorId) {
          if (normPhone) donorByPhone.set(normPhone, donorId);
          if (tdfDonorId) donorByTdfId.set(tdfDonorId, donorId);
        }
      }

      const existing = existingByTdfId.get(donation.id);
      const donationData = buildTdfDonationInput(
        donation,
        orgId,
        donorId,
        fundId,
        existing?.wcDatePaid
      );

      if (!existing) {
        toCreate.push(donationData as Prisma.DonationCreateManyInput);
      } else {
        const incomingModifiedMs = parseTdfDate(donation.updated_at)?.getTime() ?? null;
        const existingModifiedMs = existing.wcDateModified?.getTime() ?? null;
        const hasChanges =
          existing.status !== donationData.status ||
          Number(existing.total) !== Number(donationData.total) ||
          existing.donorId !== donorId ||
          existing.fundId !== fundId ||
          existingModifiedMs !== incomingModifiedMs ||
          (existing.utmSource ?? null) !== (donationData.utmSource ?? null) ||
          (existing.utmCampaign ?? null) !== (donationData.utmCampaign ?? null);

        if (hasChanges) {
          toUpdate.push({ id: existing.id, data: donationData });
        }
      }
    } catch (err) {
      console.error(`[TDF_SYNC] Failed preparing donation ${donation.id} for org ${orgId}:`, err);
    }
  }

  // 5. Bulk insert new donations
  if (toCreate.length > 0) {
    const created = await prisma.donation.createMany({
      data: toCreate,
      skipDuplicates: true,
    });
    added += created.count;
  }

  // 6. Apply changed updates in bounded concurrent batches
  for (let i = 0; i < toUpdate.length; i += UPDATE_CONCURRENCY) {
    if (Date.now() - startedAt > maxDurationMs) {
      console.warn(`[TDF_SYNC] Stopping updates at index ${i}/${toUpdate.length} for org ${orgId} to stay within time budget.`);
      break;
    }
    const chunk = toUpdate.slice(i, i + UPDATE_CONCURRENCY);
    const results = await Promise.allSettled(
      chunk.map((item) =>
        prisma.donation.update({
          where: { id: item.id },
          data: item.data,
        })
      )
    );
    for (const res of results) {
      if (res.status === "fulfilled") {
        updated++;
      } else {
        console.error(`[TDF_SYNC] Update failed for org ${orgId}:`, res.reason);
      }
    }
  }

  if (added > 0 || updated > 0) {
    await recalculateDonorStats(orgId);
  }

  return { total: uniqueDonations.length, added, updated };
}
