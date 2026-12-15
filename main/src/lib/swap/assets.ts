import { CHAINS, WATCH_CHAINS } from "@/lib/chains/config";
import { CHAIN_TOKENS } from "@/lib/chains/tokens";
import { getChain } from "@/lib/chains/registry";
import { fetchJson } from "@/lib/api/http";
import { rpcBatchResults } from "@/lib/api/rpc";
import { coinList } from "@/lib/api/coingeckoList";
import { INTENTS_BASE, INTENTS_CHAINS, INTENTS_TO_CHAIN, KYBER_CHAINS } from "./config";


export interface SwapAsset {
  id: string;
  symbol: string;
  name: string;
  chainId: string;
  address?: string;
  decimals: number;
  coingeckoId?: string;
  intentsId?: string;
  intentsPrice?: number;
}

const NATIVE_DECIMALS: Record<string, number> = {
  bitcoin: 8,
  litecoin: 8,
  bitcoincash: 8,
  dogecoin: 8,
  solana: 9,
  sui: 9,
  ton: 9,
  near: 24,
  aptos: 8,
  cardano: 6,
  stellar: 7,
  tron: 6,
  ripple: 6,
};

const NATIVE_NAMES: Record<string, string> = {
  ethereum: "Ethereum",
  arbitrum: "Ethereum",
  base: "Ethereum",
  optimism: "Ethereum",
  linea: "Ethereum",
  unichain: "Ethereum",
  polygon: "Polygon",
  bsc: "BNB",
  avalanche: "Avalanche",
  gnosis: "xDai",
  celo: "Celo",
  sonic: "Sonic",
  monad: "Monad",
  arc: "USD Coin",
  bitcoin: "Bitcoin",
  litecoin: "Litecoin",
  bitcoincash: "Bitcoin Cash",
  solana: "Solana",
  tron: "Tron",
  ton: "Toncoin",
  near: "NEAR",
  aptos: "Aptos",
  sui: "Sui",
  cardano: "Cardano",
  stellar: "Stellar",
  ripple: "XRP",
  dogecoin: "Dogecoin",
};

export function assetId(chainId: string, address?: string): string {
  return `${chainId}:${address ? address.toLowerCase() : "native"}`;
}

let universe: SwapAsset[] = buildStatic();
let sessionAssets: SwapAsset[] = [];
let listeners: (() => void) | null = null;
let loadTask: Promise<SwapAsset[]> | null = null;
let loadedAt = 0;

function buildStatic(): SwapAsset[] {
  const out: SwapAsset[] = [];
  const seen = new Set<string>();

  const push = (a: SwapAsset) => {
    if (seen.has(a.id)) return;
    seen.add(a.id);
    out.push(a);
  };

  for (const chain of [...CHAINS, ...WATCH_CHAINS]) {
    push({
      id: assetId(chain.id),
      symbol: chain.nativeSymbol,
      name: NATIVE_NAMES[chain.id] ?? chain.name,
      chainId: chain.id,
      decimals: chain.nativeDecimals ?? NATIVE_DECIMALS[chain.id] ?? 18,
      coingeckoId: chain.coingeckoId,
    });
  }

  for (const [chainId, tokens] of Object.entries(CHAIN_TOKENS)) {
    for (const t of tokens) {
      push({
        id: assetId(chainId, t.address),
        symbol: t.symbol,
        name: t.name ?? t.symbol,
        chainId,
        address: t.address,
        decimals: t.decimals,
        coingeckoId: t.coingeckoId,
      });
    }
  }

  return out;
}

export function swapAssets(): SwapAsset[] {
  return universe;
}

export function findAsset(id: string): SwapAsset | undefined {
  return universe.find((a) => a.id === id);
}

export function onAssetsChanged(fn: () => void): () => void {
  listeners = fn;
  return () => {
    if (listeners === fn) listeners = null;
  };
}

interface IntentsToken {
  assetId: string;
  decimals: number;
  blockchain: string;
  symbol: string;
  price?: number;
  contractAddress?: string;
  coingeckoId?: string;
}

const TOKENS_TTL = 10 * 60_000;

export function loadSwapAssets(force = false): Promise<SwapAsset[]> {
  if (!force && loadedAt && Date.now() - loadedAt < TOKENS_TTL) return Promise.resolve(universe);
  if (loadTask) return loadTask;

  loadTask = fetchJson<IntentsToken[]>(`${INTENTS_BASE}/v0/tokens`, {}, 15_000)
    .then((tokens) => {
      universe = withSession(mergeIntents(buildStatic(), tokens));
      loadedAt = Date.now();
      listeners?.();
      return universe;
    })
    .catch(() => {
      loadedAt = Date.now();
      return universe;
    })
    .finally(() => {
      loadTask = null;
    });

  return loadTask;
}

function withSession(base: SwapAsset[]): SwapAsset[] {
  if (sessionAssets.length === 0) return base;
  const ids = new Set(base.map((a) => a.id));
  return base.concat(sessionAssets.filter((a) => !ids.has(a.id)));
}

export function registerAssets(assets: SwapAsset[]): number {
  const ids = new Set(universe.map((a) => a.id));
  const fresh: SwapAsset[] = [];
  for (const asset of assets) {
    if (!asset.address || ids.has(asset.id)) continue;
    ids.add(asset.id);
    fresh.push(asset);
  }
  if (fresh.length === 0) return 0;
  sessionAssets = sessionAssets.filter((a) => !ids.has(a.id)).concat(fresh);
  universe = universe.concat(fresh);
  listeners?.();
  return fresh.length;
}

function isNativeAsset(t: IntentsToken, slug: string): boolean {
  if (!t.contractAddress) return true;
  if (/^0x0{40}$/i.test(t.contractAddress)) return true;
  if (t.assetId === `nep141:${slug}.omft.near` || t.assetId === `nep141:${slug}.omdep.near`) return true;
  return t.assetId.endsWith("_11111111111111111111");
}

function mergeIntents(base: SwapAsset[], tokens: IntentsToken[]): SwapAsset[] {
  const byId = new Map(base.map((a) => [a.id, { ...a }]));

  const ranked = [...tokens].sort((a, b) => rank(b) - rank(a));

  for (const t of ranked) {
    const chainId = INTENTS_TO_CHAIN[t.blockchain];
    if (!chainId) continue;
    if (/DEPRECATED/i.test(t.symbol)) continue;
    if (!t.assetId.startsWith("nep141:")) continue;

    const native = isNativeAsset(t, t.blockchain);
    const id = native ? assetId(chainId) : assetId(chainId, t.contractAddress);
    const existing = byId.get(id);

    if (existing) {
      existing.intentsId = t.assetId;
      existing.intentsPrice = t.price;
      if (!existing.coingeckoId && t.coingeckoId) existing.coingeckoId = t.coingeckoId;
      continue;
    }

    byId.set(id, {
      id,
      symbol: t.symbol,
      name: t.symbol,
      chainId,
      address: native ? undefined : t.contractAddress,
      decimals: t.decimals,
      coingeckoId: t.coingeckoId,
      intentsId: t.assetId,
      intentsPrice: t.price,
    });
  }

  return [...byId.values()];
}

function rank(t: IntentsToken): number {
  let score = 0;
  if (t.assetId.startsWith("nep141:")) score += 4;
  if (t.assetId.includes(".omft.near")) score += 2;
  if (t.assetId.includes(".omdep.near")) score += 1;
  return score;
}

export function kyberTarget(asset: SwapAsset): { chain: string; token: string } | null {
  const chain = KYBER_CHAINS[asset.chainId];
  if (!chain) return null;
  const registryChain = getChain(asset.chainId);
  if (registryChain && registryChain.kind !== "evm") return null;
  return { chain, token: asset.address ?? "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" };
}

export function supportsIntents(asset: SwapAsset): boolean {
  return Boolean(asset.intentsId) && Boolean(INTENTS_CHAINS[asset.chainId]);
}

export function chainLabel(chainId: string): string {
  const name = getChain(chainId)?.name;
  if (name) return name;
  return chainId.charAt(0).toUpperCase() + chainId.slice(1);
}

const ERC20_SYMBOL_CALL = "0x95d89b41";
const ERC20_DECIMALS_CALL = "0x313ce567";

export async function fetchErc20Asset(chainId: string, address: string): Promise<SwapAsset | null> {
  const chain = getChain(chainId);
  const lower = address.toLowerCase();
  if (!chain || chain.kind !== "evm" || !/^0x[0-9a-fA-F]{40}$/.test(lower)) return null;
  const id = assetId(chainId, lower);
  const existing = universe.find((a) => a.id === id);
  if (existing) return existing;
  try {
    const [symbolRaw, decimalsRaw] = await rpcBatchResults<string>(chain, [
      { method: "eth_call", params: [{ to: lower, data: ERC20_SYMBOL_CALL }, "latest"] },
      { method: "eth_call", params: [{ to: lower, data: ERC20_DECIMALS_CALL }, "latest"] },
    ]);
    const symbol = decodeAbiString(symbolRaw);
    const decimals = decodeAbiUint(decimalsRaw);
    if (!symbol || decimals == null) return null;
    return { id, symbol, name: symbol, chainId, address: lower, decimals };
  } catch {
    return null;
  }
}

function decodeAbiString(raw: string | null | undefined): string | null {
  if (!raw || raw.length < 10 || raw === "0x") return null;
  const data = raw.slice(2);
  if (data.length >= 128) {
    const len = Number.parseInt(data.slice(64, 128), 16);
    if (len > 0 && len <= 256) {
      const text = hexToAscii(data.slice(128, 128 + len * 2));
      if (text) return text;
    }
  }
  return hexToAscii(data.replace(/(00)+$/, "")) || null;
}

function hexToAscii(hex: string): string {
  let out = "";
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const code = Number.parseInt(hex.slice(i, i + 2), 16);
    if (code === 0) continue;
    if (code < 32 || code > 126) return out;
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeAbiUint(raw: string | null | undefined): number | null {
  if (!raw || raw.length < 4) return null;
  try {
    const value = BigInt(raw);
    return value <= 36n ? Number(value) : null;
  } catch {
    return null;
  }
}

export interface RemoteSwapCandidate {
  id: string;
  symbol: string;
  name: string;
  chainId: string;
  address: string;
  coingeckoId: string;
}

export async function remoteSwapCandidates(
  query: string,
  limit = 40,
): Promise<RemoteSwapCandidate[]> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const list = await coinList();
  const scored: { entry: (typeof list)[number]; score: number }[] = [];
  for (const entry of list) {
    if (!entry.chainId || !entry.address) continue;
    if (getChain(entry.chainId)?.kind !== "evm") continue;
    const sym = entry.symbol.toLowerCase();
    const name = entry.name.toLowerCase();
    let score: number | null = null;
    if (sym === q) score = 300;
    else if (sym.startsWith(q)) score = 220;
    else if (sym.includes(q)) score = 160;
    else if (name.startsWith(q)) score = 130;
    else if (name.includes(q)) score = 100;
    if (score == null) continue;
    if (getChain(entry.chainId)?.kind === "evm" && !KYBER_CHAINS[entry.chainId]) score -= 50;
    scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const out: RemoteSwapCandidate[] = [];
  for (const { entry } of scored) {
    const chainId = entry.chainId;
    const address = entry.address;
    if (!chainId || !address) continue;
    const id = assetId(chainId, address);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      symbol: entry.symbol,
      name: entry.name,
      chainId,
      address,
      coingeckoId: entry.id,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export async function resolveRemoteCandidate(
  candidate: RemoteSwapCandidate,
): Promise<SwapAsset | null> {
  const known = universe.find((a) => a.id === candidate.id);
  if (known) return known;
  const asset = await fetchErc20Asset(candidate.chainId, candidate.address);
  if (!asset) return null;
  registerAssets([{ ...asset, coingeckoId: candidate.coingeckoId }]);
  return universe.find((a) => a.id === asset.id) ?? asset;
}