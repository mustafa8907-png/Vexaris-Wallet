import { t as $t } from "@/lib/i18n";
import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { SessionProposalModal } from "@/components/walletconnect/SessionProposalModal";
import { SessionRequestModal } from "@/components/walletconnect/SessionRequestModal";
import { isTauri } from "@/lib/tauri/ipc";
import { toast } from "@/stores/toastStore";
import { useWalletConnectStore } from "@/stores/walletConnectStore";

let warned = false;

const recentlyPaired = new Set<string>();

export function WalletConnectLayer() {
  const start = useWalletConnectStore((s) => s.start);
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    void start().catch((error: unknown) => {
      if (warned) return;
      warned = true;
      const message = error instanceof Error ? error.message : String(error);
      toast($t("WalletConnect başlatılamadı: {0}", [message]), "error");
    });
  }, [start]);

  useEffect(() => {
    if (!isTauri()) return;
    let stop: (() => void) | undefined;
    let disposed = false;

    const handle = (urls: string[] | null) => {
      for (const raw of urls ?? []) {
        const uri = raw.trim();
        if (!/^wc:/i.test(uri) || recentlyPaired.has(uri)) continue;
        recentlyPaired.add(uri);
        window.setTimeout(() => recentlyPaired.delete(uri), 30_000);
        void useWalletConnectStore
          .getState()
          .start()
          .then(() => useWalletConnectStore.getState().connect(uri))
          .then(() => toast($t("Bağlantı isteği alındı"), "success"))
          .catch((error: unknown) => {
            recentlyPaired.delete(uri);
            toast(error instanceof Error ? error.message : $t("Bağlantı kurulamadı"), "error");
          });
      }
    };

    void listen<string[]>("deep-link://new-url", (event) => handle(event.payload)).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    void invoke<string[] | null>("plugin:deep-link|get_current")
      .then(handle)
      .catch(() => undefined);

    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  return (
    <>
      <SessionProposalModal />
      <SessionRequestModal />
    </>
  );
}