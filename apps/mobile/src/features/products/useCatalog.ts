import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { databaseName, openCatalog } from "@/data/db/database";
import type { StockFilter } from "@/data/db/catalogRepository";
import { useCatalogSync } from "@/data/sync/catalogSync";
import { sessionScope, useSession } from "@/session/sessionStore";

const PAGE = 50;

function useScope() {
  const user = useSession((state) => state.user);
  return sessionScope(user);
}

/** Búsqueda en el catálogo local (sin red, instantánea). Se vuelve a leer cuando el sync cambia algo. */
export function useCatalogSearch(query: string, stock: StockFilter) {
  const scope = useScope();
  const version = useCatalogSync((state) => state.version);
  return useInfiniteQuery({
    queryKey: ["catalog", scope ? databaseName(scope) : "", query, stock, version],
    enabled: !!scope,
    initialPageParam: 0,
    networkMode: "always",
    staleTime: Infinity,
    queryFn: async ({ pageParam }) => (await openCatalog(scope!)).search({ query, stock, limit: PAGE, offset: pageParam }),
    getNextPageParam: (last, pages) => (last.length < PAGE ? undefined : pages.length * PAGE),
    placeholderData: (previous) => previous,
  });
}

export function useCatalogCounts() {
  const scope = useScope();
  const version = useCatalogSync((state) => state.version);
  return useQuery({
    queryKey: ["catalog-counts", scope ? databaseName(scope) : "", version],
    enabled: !!scope,
    networkMode: "always",
    staleTime: Infinity,
    queryFn: async () => (await openCatalog(scope!)).counts(),
  });
}

export function useCatalogProduct(id: string) {
  const scope = useScope();
  const version = useCatalogSync((state) => state.version);
  return useQuery({
    queryKey: ["catalog-product", scope ? databaseName(scope) : "", id, version],
    enabled: !!scope && !!id,
    networkMode: "always",
    staleTime: Infinity,
    queryFn: async () => (await openCatalog(scope!)).getById(id),
  });
}
