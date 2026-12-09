import { t as $t } from "@/lib/i18n";
import type { Chain } from "@/types/chain";
import { postJson } from "./http";

export interface RpcCall {
  method: string;
  params: unknown[];
}

interface RpcReply<T> {
  id: number;
  result?: T;
  error?: { code: number; message: string };
}

async function postBatch<T>(url: string, payload: unknown[]): Promise<Map<number, RpcReply<T>>> {
  const replies = await postJson<RpcReply<T>[] | RpcReply<T>>(url, payload, 10_000);
  const list = Array.isArray(replies) ? replies : [replies];
  const byId = new Map<number, RpcReply<T>>();
  for (const reply of list) {
    if (reply && typeof reply.id === "number") byId.set(reply.id, reply);
  }
  return byId;
}

function batchPayload(calls: RpcCall[]): unknown[] {
  return calls.map((call, i) => ({
    jsonrpc: "2.0",
    id: i + 1,
    method: call.method,
    params: call.params,
  }));
}

async function tryBatch<T>(chain: Chain, calls: RpcCall[]): Promise<Map<number, RpcReply<T>>> {
  if (calls.length === 0) return new Map();

  const endpoints = [chain.rpcUrl, ...(chain.rpcFallbacks ?? [])];
  const payload = batchPayload(calls);

  let lastError: unknown;
  for (const url of endpoints) {
    try {
      const byId = await postBatch<T>(url, payload);
      if (calls.every((_, i) => byId.has(i + 1))) return byId;
      lastError = new Error($t("Eksik RPC yanıtı"));
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error($t("RPC erişilemedi"));
}

async function fetchBatch<T>(
  chain: Chain,
  calls: RpcCall[],
): Promise<{ results: (T | null)[]; error: string | null }> {
  const byId = await tryBatch<T>(chain, calls);
  let error: string | null = null;
  const results = calls.map((_call, i) => {
    const reply = byId.get(i + 1);
    if (!reply) return null;
    if (reply.error) {
      if (error === null) error = `${reply.error.code}: ${reply.error.message}`;
      return null;
    }
    return (reply.result ?? null) as T | null;
  });
  return { results, error };
}

export async function rpcBatchResults<T>(chain: Chain, calls: RpcCall[]): Promise<(T | null)[]> {
  const { results } = await fetchBatch<T>(chain, calls);
  return results;
}

export async function rpcBatch<T = unknown>(chain: Chain, calls: RpcCall[]): Promise<T[]> {
  const { results, error } = await fetchBatch<T>(chain, calls);
  const missIndex = results.findIndex((r) => r === null);
  if (missIndex >= 0) {
    throw new Error(error ?? $t("Eksik RPC yanıtı: {0}", [calls[missIndex].method]));
  }
  return results as T[];
}

export function hexToAmount(hex: string, decimals: number): number {
  if (!hex || hex === "0x") return 0;
  try {
    const raw = BigInt(hex);
    if (raw === 0n) return 0;
    const base = 10n ** BigInt(decimals);
    const whole = raw / base;
    const frac = raw % base;
    return Number(whole) + Number(frac) / Number(base);
  } catch {
    return 0;
  }
}
