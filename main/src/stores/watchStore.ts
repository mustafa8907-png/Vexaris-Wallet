import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface WatchWallet {
  id: string;
  name: string;
  address: string;
}

interface WatchState {
  wallets: WatchWallet[];
  activeId: string | null;
  add: (name: string, address: string) => boolean;
  remove: (id: string) => void;
  setActive: (id: string | null) => void;
}

export const useWatchStore = create<WatchState>()(
  persist(
    (set, get) => ({
      wallets: [],
      activeId: null,

      add: (name, address) => {
        const trimmedName = name.trim();
        const trimmedAddress = address.trim();
        if (trimmedName.length < 1 || !/^0x[0-9a-fA-F]{40}$/.test(trimmedAddress)) return false;
        const duplicate = get().wallets.some((w) => w.address.toLowerCase() === trimmedAddress.toLowerCase());
        if (duplicate) return false;
        const wallet: WatchWallet = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: trimmedName,
          address: trimmedAddress,
        };
        set({ wallets: [...get().wallets, wallet] });
        return true;
      },

      remove: (id) => {
        set({
          wallets: get().wallets.filter((w) => w.id !== id),
          activeId: get().activeId === id ? null : get().activeId,
        });
      },

      setActive: (id) => {
        set({ activeId: id });
        if (id !== null) void disconnectExternal();
      },
    }),
    { name: "vexaris-watch", version: 1 },
  ),
);

async function disconnectExternal() {
  try {
    const { useWalletConnectStore } = await import("@/stores/walletConnectStore");
    const wc = useWalletConnectStore.getState();
    if (wc.proposal) await wc.rejectProposal().catch(() => undefined);
    if (wc.request) await wc.rejectRequest().catch(() => undefined);
    for (const session of wc.sessions) {
      try {
        await wc.disconnect(session.topic);
      } catch {}
    }
  } catch {}
  try {
    const { useBrowserStore } = await import("@/stores/browserStore");
    const browser = useBrowserStore.getState();
    for (const origin of Object.keys(browser.connections)) {
      try {
        await browser.disconnect(origin);
      } catch {}
    }
  } catch {}
}

export function activeWatchWallet(): WatchWallet | null {
  const { wallets, activeId } = useWatchStore.getState();
  if (!activeId) return null;
  return wallets.find((w) => w.id === activeId) ?? null;
}

export function isWatchActive(): boolean {
  return activeWatchWallet() !== null;
}
