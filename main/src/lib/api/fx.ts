import { fetchJson } from "./http";
import { useSettingsStore, type Currency } from "@/stores/settingsStore";

export const FIAT_CURRENCIES: Currency[] = ["USD", "EUR", "TRY", "GBP", "JPY", "RUB"];

const CACHE_KEY = "vexaris:fx:v1";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const FALLBACK_RATES: Partial<Record<Currency, number>> = {
  EUR: 0.92,
  TRY: 41,
  GBP: 0.78,
  JPY: 152,
  RUB: 82,
};

type RateTable = { ts: number; usd: Record<string, number> };

let rates: RateTable | null = null;
let refreshInFlight: Promise<void> | null = null;

function loadCache() {
  if (rates) return;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as RateTable;
    if (parsed?.usd && typeof parsed.ts === "number") rates = parsed;
  } catch {
    rates = null;
  }
}

function writeCache(table: RateTable) {
  rates = table;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(table));
  } catch {}
}

async function refresh() {
  const data = await fetchJson<{ rates?: Record<string, number> }>(
    "https://open.er-api.com/v6/latest/USD",
    {},
    15_000,
  );
  if (!data?.rates) return;
  const usd: Record<string, number> = {};
  for (const code of FIAT_CURRENCIES) {
    const value = Number(data.rates[code]);
    if (Number.isFinite(value) && value > 0) usd[code] = value;
  }
  writeCache({ ts: Date.now(), usd });
}

export function initFx() {
  loadCache();
  const fresh = rates && Date.now() - rates.ts < CACHE_TTL_MS;
  if (!fresh && !refreshInFlight) {
    refreshInFlight = refresh()
      .catch(() => undefined)
      .finally(() => {
        refreshInFlight = null;
      });
  }
}

export type ConvertedFiat = { value: number; currency: Currency };

export function convertFromUsd(usd: number): ConvertedFiat {
  const currency = useSettingsStore.getState().currency;
  if (currency === "USD" || !Number.isFinite(usd)) return { value: usd, currency: "USD" };
  loadCache();
  const rate = rates?.usd[currency] ?? FALLBACK_RATES[currency];
  if (!rate || rate <= 0) return { value: usd, currency: "USD" };
  return { value: usd * rate, currency };
}
