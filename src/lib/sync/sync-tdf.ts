import { processTdfDonation, type TdfDonation } from "./process-tdf-donation";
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
const DEFAULT_MAX_DURATION_MS = 45_000;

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

/**
 * Fetches donations from the Custom TDF Plugin REST API.
 */
export async function syncTdfDonations(
  orgId: string,
  tdfApiKey: string,
  baseUrl: string, // use org.wcBaseUrl
  options?: SyncTdfOptions
): Promise<SyncDonationsResult> {
  let added = 0;
  let updated = 0;
  let totalProcessed = 0;
  let failedCount = 0;
  let firstError: string | null = null;

  const cleanBaseUrl = baseUrl.replace(/\/+$/, "");
  const modifiedAfter = computeModifiedAfter(options);
  const maxDurationMs = options?.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
  const startedAt = Date.now();

  let page = 1;
  const perPage = 100;

  while (true) {
    if (Date.now() - startedAt > maxDurationMs) {
      console.warn(`[TDF_SYNC] Stopping pagination at page ${page} for org ${orgId} to stay within time budget.`);
      break;
    }

    const url = new URL(`${cleanBaseUrl}/wp-json/tdf-donation/v1/donations`);
    url.searchParams.set("page", page.toString());
    url.searchParams.set("per_page", perPage.toString());
    url.searchParams.set("modified_after", modifiedAfter);
    url.searchParams.set("order", "desc");

    const response = await fetch(url.toString(), {
      headers: {
        "X-TDF-Api-Key": tdfApiKey,
      },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`TDF API Error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const donations: TdfDonation[] = data.data || [];

    if (donations.length === 0) break;

    for (const donation of donations) {
      try {
        const result = await processTdfDonation(donation, orgId, {
          skipRecalculate: true,
        });
        if (result === "added") added++;
        if (result === "updated") updated++;
        totalProcessed++;
      } catch (err) {
        failedCount++;
        const msg = err instanceof Error ? err.message : String(err);
        if (!firstError) firstError = msg;
        console.error(`[TDF_SYNC] Failed to process donation ${donation?.id} for org ${orgId}:`, err);
      }
    }

    if (page >= (data.pages || 1)) break;
    page++;

    if (page > MAX_PAGES) break;
  }

  if (added > 0 || updated > 0) {
    await recalculateDonorStats(orgId);
  }

  if (totalProcessed === 0 && failedCount > 0) {
    throw new Error(`TDF sync failed for all ${failedCount} donations: ${firstError}`);
  }

  return { total: totalProcessed, added, updated };
}
