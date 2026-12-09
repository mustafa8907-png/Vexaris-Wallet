import { t as $t } from "@/lib/i18n";
import { allChains } from "@/lib/chains/registry";
import { fetchJson } from "./http";

export interface NftItem {
  uid: string;
  chainId: string;
  name: string;
  collection: string;
  image: string | null;
  tokenId: string;
}

interface BlockscoutNft {
  id?: string;
  image_url?: string | null;
  metadata?: { name?: string | null };
  token?: { name?: string | null; symbol?: string | null; type?: string };
  collection?: { name?: string | null };
}

interface BlockscoutNftResponse {
  items?: BlockscoutNft[];
  next_page_params?: Record<string, string | number> | null;
}

export async function fetchNfts(
  address: string,
  enabledChainIds: string[],
  limit = 12,
): Promise<{ nfts: NftItem[]; failed: string[] }> {
  const chains = allChains().filter(
    (c) => c.kind === "evm" && c.blockscoutUrl && enabledChainIds.includes(c.id),
  );

  const nfts: NftItem[] = [];
  const failed: string[] = [];

  await Promise.all(
    chains.map(async (chain) => {
      try {
        const base =
          `${chain.blockscoutUrl}/api/v2/addresses/${address}/nft` +
          `?type=ERC-721,ERC-1155`;
        let nextPage: Record<string, string | number> | null | undefined = undefined;
        for (let page = 0; page < 5 && nfts.length < limit; page += 1) {
          const query: string = nextPage
            ? `&${new URLSearchParams(
                Object.entries(nextPage).map(([k, v]) => [k, String(v)]),
              ).toString()}`
            : "";
          const data: BlockscoutNftResponse = await fetchJson(`${base}${query}`, {}, 15_000);
          for (const item of data.items ?? []) {
            nfts.push(mapNft(item, chain.id, nfts.length));
          }
          nextPage = data.next_page_params ?? null;
          if (!nextPage) break;
        }
      } catch {
        failed.push(chain.id);
      }
    }),
  );

  return { nfts: nfts.slice(0, limit), failed };
}

function mapNft(item: BlockscoutNft, chainId: string, index: number): NftItem {
  const tokenId = item.id ?? String(index);
  const name =
    item.metadata?.name?.trim() ||
    item.token?.name?.trim() ||
    item.collection?.name?.trim() ||
    `#${tokenId.slice(-6)}`;

  return {
    uid: `${chainId}-${tokenId}-${index}`,
    chainId,
    name,
    collection:
      item.collection?.name?.trim() || item.token?.symbol?.trim() || $t("Koleksiyon"),
    image: normalizeImageUrl(item.image_url),
    tokenId,
  };
}

function normalizeImageUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("ipfs://")) {
    return `https://ipfs.io/ipfs/${trimmed.slice("ipfs://".length).replace(/^ipfs\//, "")}`;
  }
  if (trimmed.startsWith("ar://")) {
    return `https://arweave.net/${trimmed.slice("ar://".length)}`;
  }
  if (trimmed.startsWith("https://") || trimmed.startsWith("data:image/")) {
    return trimmed;
  }
  return null;
}
