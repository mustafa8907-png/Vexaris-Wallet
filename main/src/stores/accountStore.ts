import { create } from "zustand";
import { persist } from "zustand/middleware";
import { CHAINS, DEFAULT_CHAIN_IDS, WATCH_CHAINS } from "@/lib/chains/config";
import { isEvmChain, isValidAddress } from "@/lib/chains/address";
import { getChain } from "@/lib/chains/registry";
import { useChainStore } from "@/stores/chainStore";
import { useWalletStore } from "@/stores/walletStore";


const PRIMARY_CHAINS = [
  ...DEFAULT_CHAIN_IDS,
  "avalanche",
  "sonic",
  "ton",
  "ripple",
  "dogecoin",
  "near",
  "aptos",
  "sui",
  "cardano",
  "litecoin",
  "bitcoincash",
];

const LEGACY_KEY = "legacy";

type PersistedAccountState = {
  custom: Record<string, Record<string, string>>;
  defaultChainId: string;
};

interface AccountState {
  custom: Record<string, Record<string, string>>;
  derived: Record<string, string>;
  defaultChainId: string;
  setDefaultChain: (chainId: string) => void;
  saveAddress: (chainId: string, address: string) => boolean;
  clearAddress: (chainId: string) => void;
  setDerived: (addresses: Record<string, string>) => void;
}

function activeWalletId(): string {
  return useWalletStore.getState().wallet?.id ?? LEGACY_KEY;
}

export const useAccountStore = create<AccountState>()(
  persist(
    (set, get) => ({
      custom: {},
      derived: {},
      defaultChainId: "ethereum",

      setDefaultChain: (chainId) => set({ defaultChainId: chainId }),

      saveAddress: (chainId, address) => {
        const value = address.trim();
        if (value && !isValidAddress(chainId, value)) return false;
        const key = activeWalletId();
        set({
          custom: {
            ...get().custom,
            [key]: { ...(get().custom[key] ?? {}), [chainId]: value },
          },
        });
        return true;
      },

      clearAddress: (chainId) => {
        const key = activeWalletId();
        const current = { ...(get().custom[key] ?? {}) };
        delete current[chainId];
        set({ custom: { ...get().custom, [key]: current } });
      },

      setDerived: (addresses) => set({ derived: addresses }),
    }),
    {
      name: "vexaris-account",
      version: 3,
      migrate: (persisted, version): PersistedAccountState => {
        const state = (persisted ?? {}) as Partial<AccountState>;
        let custom: Record<string, Record<string, string>> = state.custom ?? {};
        if (version < 3) {
          const nested = Object.values(custom).every((v) => typeof v === "object" && v !== null);
          if (!nested) {
            custom = { [LEGACY_KEY]: custom as unknown as Record<string, string> };
          }
        }
        return { custom, defaultChainId: state.defaultChainId ?? "ethereum" };
      },
      partialize: (state) => ({ custom: state.custom, defaultChainId: state.defaultChainId }),
    },
  ),
);

export function addressForChain(chainId: string): string {
  const { custom, derived } = useAccountStore.getState();
  if (derived[chainId]) return derived[chainId];
  if (isEvmChain(chainId)) return useWalletStore.getState().wallet?.address ?? "";
  const key = activeWalletId();
  return custom[key]?.[chainId] ?? custom[LEGACY_KEY]?.[chainId] ?? "";
}

export function accountChains(): string[] {
  const enabled = new Set(useChainStore.getState().enabledChainIds);
  const walletKey = activeWalletId();
  const custom = useAccountStore.getState().custom;
  const ids = new Set<string>(
    [
      ...CHAINS.map((c) => c.id),
      ...WATCH_CHAINS.map((c) => c.id),
      ...useChainStore.getState().customChains.map((c) => c.id),
      ...Object.keys(custom[walletKey] ?? custom[LEGACY_KEY] ?? {}),
    ].filter((id) => enabled.has(id)),
  );
  const ordered = PRIMARY_CHAINS.filter((id) => ids.has(id));
  const extra = [...ids]
    .filter((id) => !ordered.includes(id))
    .sort((a, b) => (getChain(a)?.name ?? a).localeCompare(getChain(b)?.name ?? b, "tr"));
  return [...ordered, ...extra];
}
