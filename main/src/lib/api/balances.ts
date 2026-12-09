import type { Chain, Holding } from "@/types/chain";
import { liveEvmChains } from "@/lib/chains/registry";
import { CHAIN_TOKENS } from "@/lib/chains/tokens";
import { isSpamToken } from "@/lib/assets/filters";
import { fetchJson } from "./http";
import { hexToAmount, rpcBatchResults, type RpcCall } from "./rpc";


export interface HoldingsResult {
  holdings: Holding[];
  failed: string[];
  partial: string[];
  noSource: string[];
}

interface BlockscoutTokenItem {
  value?: string;
  token?: {
    address_hash?: string;
    address?: string;
    symbol?: string | null;
    name?: string | null;
    decimals?: string | null;
    type?: string;
    reputation?: string | null;
    icon_url?: string | null;
  };
}

export async function fetchHoldings(
  address: string,
  enabledChainIds: string[],
): Promise<HoldingsResult> {
  const chains = liveEvmChains(enabledChainIds);
  const holdings: Holding[] = [];
  const failed: string[] = [];
  const partial: string[] = [];
  const noSource: string[] = [];

  await Promise.all(
    chains.map(async (chain) => {
      const [rpc, discovered] = await Promise.all([
        readRpcBalances(chain, address).catch(() => null),
        discoverTokens(chain, address).catch(() => null),
      ]);

      if (!rpc && !discovered) {
        failed.push(chain.id);
        return;
      }
      if (!discovered) (chain.blockscoutUrl ? partial : noSource).push(chain.id);

      const merged = new Map<string, Holding>();
      const rpcQueried = new Set(
        (CHAIN_TOKENS[chain.id] ?? []).map((t) => t.address.toLowerCase()),
      );

      if (rpc) {
        if (rpc.native > 0) {
          merged.set("native", {
            chainId: chain.id,
            tokenSymbol: chain.nativeSymbol,
            name: chain.name,
            amount: rpc.native,
            usdValue: 0,
            decimals: chain.nativeDecimals ?? 18,
          });
        }
        for (const token of rpc.tokens) {
          merged.set(token.address!.toLowerCase(), token);
        }
      }

      for (const token of discovered ?? []) {
        const key = token.address!.toLowerCase();
        const existing = merged.get(key);
        if (existing) {
          if (!existing.iconUrl && token.iconUrl) existing.iconUrl = token.iconUrl;
          continue;
        }
        if (rpc && rpcQueried.has(key)) continue;
        merged.set(key, token);
      }

      holdings.push(...merged.values());
    }),
  );

  holdings.sort((a, b) => b.usdValue - a.usdValue);
  return { holdings, failed, partial, noSource };
}

async function readRpcBalances(
  chain: Chain,
  address: string,
): Promise<{ native: number; tokens: Holding[] }> {
  const defs = CHAIN_TOKENS[chain.id] ?? [];
  const calls: RpcCall[] = [
    { method: "eth_getBalance", params: [address, "latest"] },
    ...defs.map((token) => ({
      method: "eth_call",
      params: [{ to: token.address, data: balanceOfData(address) }, "latest"],
    })),
  ];

  const results = await rpcBatchResults<string>(chain, calls);
  const native = hexToAmount(results[0] ?? "0x0", chain.nativeDecimals ?? 18);
  const tokens: Holding[] = [];

  defs.forEach((token, i) => {
    const amount = hexToAmount(results[i + 1] ?? "0x0", token.decimals);
    if (amount <= 0) return;
    tokens.push({
      chainId: chain.id,
      tokenSymbol: token.symbol,
      name: token.name,
      address: token.address,
      decimals: token.decimals,
      amount,
      usdValue: 0,
    });
  });

  return { native, tokens };
}

async function discoverTokens(chain: Chain, address: string): Promise<Holding[] | null> {
  if (!chain.blockscoutUrl) return null;

  const base = `${chain.blockscoutUrl}/api/v2/addresses/${address}/tokens?type=ERC-20`;
  const out: Holding[] = [];
  let nextPageParams: Record<string, string | number> | null | undefined = undefined;

  for (let page = 0; page < 8; page += 1) {
    const query: string = nextPageParams
      ? `&${new URLSearchParams(
          Object.entries(nextPageParams).map(([k, v]) => [k, String(v)]),
        ).toString()}`
      : "";
    const data: { items?: BlockscoutTokenItem[]; next_page_params?: Record<string, string | number> | null } =
      await fetchJson(`${base}${query}`, {}, 20_000);

    collectDiscovered(chain, data.items ?? [], out);
    nextPageParams = data.next_page_params ?? null;
    if (!nextPageParams) break;
  }
  return out;
}

function collectDiscovered(chain: Chain, items: BlockscoutTokenItem[], out: Holding[]): void {
  for (const item of items) {
    const token = item.token;
    const contract = token?.address_hash ?? token?.address;
    const symbol = token?.symbol?.trim();
    if (!contract || !symbol) continue;
    if (token?.type && token.type !== "ERC-20") continue;
    if (token?.reputation === "spam" || token?.reputation === "scam") continue;

    const decimals = Number(token?.decimals ?? 18);
    const amount = rawToAmount(item.value ?? "0", Number.isFinite(decimals) ? decimals : 18);
    if (amount <= 0) continue;

    const name = token?.name?.trim() || symbol;
    if (isSpamToken(symbol, name)) continue;

    const iconUrl = token?.icon_url?.trim();
    out.push({
      chainId: chain.id,
      tokenSymbol: symbol,
      name,
      address: contract,
      decimals: Number.isFinite(decimals) ? decimals : 18,
      amount,
      usdValue: 0,
      ...(iconUrl ? { iconUrl } : {}),
    });
  }
}

function rawToAmount(raw: string, decimals: number): number {
  try {
    const value = BigInt(raw);
    if (value <= 0n) return 0;
    const base = 10n ** BigInt(Math.min(Math.max(decimals, 0), 30));
    return Number(value / base) + Number(value % base) / Number(base);
  } catch {
    return 0;
  }
}

function balanceOfData(address: string): string {
  const hex = address.toLowerCase().replace(/^0x/, "");
  return `0x70a08231${hex.padStart(64, "0")}`;
}
