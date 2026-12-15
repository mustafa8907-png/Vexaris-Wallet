import type { Holding } from "@/types/chain";
import { getChain } from "@/lib/chains/registry";
import { fetchJson } from "./http";
import { trustedStable } from "./prices";
import { CG_PLATFORMS } from "./market";
import {
  coinId,
  llamaChart,
  RANGE_PARAMS,
  valueAt,
  type ChartRange,
  type SeriesPoint,
} from "./defillama";

export type { ChartRange, SeriesPoint };

const MAX_CHART_COINS = 10;

export function expectedPoints(range: ChartRange): number {
  return Math.max(8, Math.floor(RANGE_PARAMS[range].span / 4));
}

export async function fetchPortfolioSeries(
  holdings: Holding[],
  range: ChartRange,
): Promise<SeriesPoint[]> {
  const active = holdings.filter((h) => h.amount > 0);
  if (active.length === 0) return [];

  const byCoin = new Map<string, { amount: number; usdValue: number; symbol: string }>();
  let constantUsd = 0;

  for (const h of active) {
    const id = coinId(getChain(h.chainId), h.address);
    if (!id || trustedStable(h.chainId, h.tokenSymbol, h.address)) {
      constantUsd += h.usdValue;
      continue;
    }
    const entry = byCoin.get(id) ?? { amount: 0, usdValue: 0, symbol: h.tokenSymbol };
    entry.amount += h.amount;
    entry.usdValue += h.usdValue;
    byCoin.set(id, entry);
  }

  const ranked = [...byCoin.entries()].sort((a, b) => b[1].usdValue - a[1].usdValue);
  for (const [, entry] of ranked.slice(MAX_CHART_COINS)) constantUsd += entry.usdValue;
  const ids = ranked.slice(0, MAX_CHART_COINS).map(([id]) => id);

  if (ids.length === 0) {
    return constantUsd > 0 ? flatSeries(constantUsd, range) : [];
  }

  const charts = await llamaChart(ids, range);
  const priced = ids
    .map((id) => ({ id, series: charts[id], holding: byCoin.get(id)! }))
    .filter((entry) => entry.series && entry.series.length > 1);

  for (const id of ids) {
    if (!charts[id]) constantUsd += byCoin.get(id)!.usdValue;
  }

  if (priced.length === 0) {
    return constantUsd > 0 ? flatSeries(constantUsd, range) : [];
  }

  const base = priced.reduce((a, b) => (a.series!.length >= b.series!.length ? a : b));
  const points: SeriesPoint[] = [];

  for (const point of base.series!) {
    let total = constantUsd;
    for (const entry of priced) {
      const price = valueAt(entry.series!, point.t);
      if (price != null) total += price * entry.holding.amount;
    }
    points.push({ t: point.t, v: total });
  }
  return points;
}

export async function fetchCoinSeries(
  chainId: string,
  address: string | undefined,
  range: ChartRange,
): Promise<SeriesPoint[]> {
  const id = coinId(getChain(chainId), address);
  if (!id) return [];
  const charts = await llamaChart([id], range);
  const series = charts[id] ?? [];
  if (series.length >= expectedPoints(range) || !address) return series;
  const fallback = await coinGeckoSeries(chainId, address, range).catch(() => [] as SeriesPoint[]);
  return fallback.length > series.length ? fallback : series;
}

const idSeriesCache = new Map<string, { ts: number; series: SeriesPoint[] }>();

export async function fetchGeckoIdSeries(
  geckoId: string,
  range: ChartRange,
): Promise<SeriesPoint[]> {
  const key = `${geckoId}|${range}`;
  const hit = idSeriesCache.get(key);
  if (hit && Date.now() - hit.ts < CG_TTL_MS) return hit.series;
  const data = await fetchJson<{ prices?: [number, number][] }>(
    `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(geckoId)}/market_chart?vs_currency=usd&days=${CG_RANGE_DAYS[range]}`,
    {},
    15_000,
  );
  const series = (data.prices ?? []).map(([t, v]) => ({ t, v }));
  if (series.length > 1) idSeriesCache.set(key, { ts: Date.now(), series });
  return series;
}

const CG_RANGE_DAYS: Record<ChartRange, number> = {
  "1h": 1,
  "24h": 1,
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "1y": 365,
};

const cgSeriesCache = new Map<string, { ts: number; series: SeriesPoint[] }>();
const CG_TTL_MS = 10 * 60_000;

async function coinGeckoSeries(
  chainId: string,
  address: string,
  range: ChartRange,
): Promise<SeriesPoint[]> {
  const platform = CG_PLATFORMS[chainId];
  if (!platform) return [];
  const key = `${platform}|${address.toLowerCase()}|${range}`;
  const hit = cgSeriesCache.get(key);
  if (hit && Date.now() - hit.ts < CG_TTL_MS) return hit.series;

  const lowered = address.toLowerCase();
  const meta = await fetchJson<{ id?: string }>(
    `https://api.coingecko.com/api/v3/coins/${platform}/contract/${lowered}`,
    {},
    12_000,
  );
  if (!meta?.id) return [];
  const data = await fetchJson<{ prices?: [number, number][] }>(
    `https://api.coingecko.com/api/v3/coins/${meta.id}/market_chart?vs_currency=usd&days=${CG_RANGE_DAYS[range]}`,
    {},
    15_000,
  );
  const series = (data.prices ?? []).map(([t, v]) => ({ t, v }));
  if (series.length > 1) cgSeriesCache.set(key, { ts: Date.now(), series });
  return series;
}

function flatSeries(value: number, range: ChartRange): SeriesPoint[] {
  const spanMs: Record<ChartRange, number> = {
    "1h": 3_600_000,
    "24h": 86_400_000,
    "7d": 7 * 86_400_000,
    "30d": 30 * 86_400_000,
    "90d": 90 * 86_400_000,
    "1y": 365 * 86_400_000,
  };
  const end = Date.now();
  const start = end - spanMs[range];
  return Array.from({ length: 24 }, (_, i) => ({
    t: start + ((end - start) * i) / 23,
    v: value,
  }));
}

export function seriesChange(series: SeriesPoint[]): number {
  if (series.length < 2) return 0;
  const first = series[0].v;
  const last = series[series.length - 1].v;
  if (first <= 0) return 0;
  return ((last - first) / first) * 100;
}
