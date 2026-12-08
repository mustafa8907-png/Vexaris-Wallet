import { useCallback, useEffect } from "react";
import { useChainStore } from "@/stores/chainStore";
import { usePortfolioStore } from "@/stores/portfolioStore";
import { useWalletStore } from "@/stores/walletStore";
import { useWatchStore } from "@/stores/watchStore";

const AUTO_REFRESH_MS = 45_000;

export function usePortfolio() {
  const vaultAddress = useWalletStore((s) => s.wallet?.address ?? null);
  const watchAddress = useWatchStore((s) =>
    s.activeId ? (s.wallets.find((w) => w.id === s.activeId)?.address ?? null) : null,
  );
  const address = watchAddress ?? vaultAddress;
  const enabledKey = useChainStore((s) => s.enabledChainIds.join(","));
  const state = usePortfolioStore();

  const refreshNow = useCallback(() => {
    if (address) void usePortfolioStore.getState().refresh(address, true);
  }, [address]);

  useEffect(() => {
    if (!address) return;
    void usePortfolioStore.getState().refresh(address);
  }, [address, enabledKey]);

  useEffect(() => {
    if (!address) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void usePortfolioStore.getState().refresh(address);
      }
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [address]);

  return { ...state, refreshNow };
}
