import { FlashList } from "@shopify/flash-list";
import { useLocalSearchParams, useRouter } from "expo-router";
import { canManageProducts } from "@inventory/core/auth";
import { Boxes, Plus, ScanLine, Search, WifiOff } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { CatalogProduct, StockFilter } from "@/data/db/catalogRepository";
import { syncNow, useSyncStatus } from "@/data/sync/syncEngine";
import { SessionBanners } from "@/features/sync/SessionBanners";
import { useIsOnline } from "@/features/sync/useConnection";
import { productsCount, sinceText, useStoreFormat } from "@/lib/format";
import { openCatalog } from "@/data/db/database";
import { sessionScope, useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Badge, EmptyState, ListRow, Separator, SkeletonRows, theme } from "@/ui";
import { CodeScannerModal } from "./CodeScannerModal";
import { stockBadge } from "./stock";
import { useCatalogCounts, useCatalogSearch } from "./useCatalog";

const FILTERS: { key: StockFilter; label: string }[] = [
  { key: "all", label: "Todos" },
  { key: "low", label: "Poco stock" },
  { key: "out", label: "Agotados" },
];

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** Productos desde el catálogo local: busca al instante y funciona sin conexión. */
export function ProductsScreen() {
  const params = useLocalSearchParams<{ stock?: string }>();
  const router = useRouter();
  const fmt = useStoreFormat();
  const online = useIsOnline();
  const user = useSession((state) => state.user);
  // Crear productos: el dueño, con internet y el plan al día (lo guarda el servidor).
  const canCreate = canManageProducts(user?.role) && accessLevel(user) === "full";
  const createProduct = useCallback(() => router.push("/productos/nuevo"), [router]);
  const [query, setQuery] = useState("");
  const asFilter = (value?: string): StockFilter => (value === "low" || value === "out" ? value : "all");
  const [stock, setStock] = useState<StockFilter>(asFilter(params.stock));
  // Desde el Inicio ("3 agotados") llega un filtro nuevo: se aplica al cambiar el parámetro.
  const [lastParam, setLastParam] = useState(params.stock);
  if (params.stock !== lastParam) {
    setLastParam(params.stock);
    if (params.stock) setStock(asFilter(params.stock));
  }
  const debouncedQuery = useDebounced(query, 150);
  const [scanning, setScanning] = useState(false);
  // Código leído que no está en el catálogo: se ofrece crearlo con ese código.
  const [unknownCode, setUnknownCode] = useState<string | null>(null);

  const onScanned = useCallback(
    async (code: string) => {
      setScanning(false);
      const scope = sessionScope(useSession.getState().user);
      const match = scope ? await (await openCatalog(scope)).findByCode(code) : null;
      if (match) {
        setUnknownCode(null);
        router.push({ pathname: "/productos/[id]", params: { id: match.id } });
        return;
      }
      setQuery(code);
      setStock("all");
      setUnknownCode(code);
    },
    [router],
  );
  const sync = useSyncStatus();
  const counts = useCatalogCounts();
  const search = useCatalogSearch(debouncedQuery, stock);

  const products = useMemo(() => search.data?.pages.flat() ?? [], [search.data]);

  const onRefresh = useCallback(() => {
    void syncNow();
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: CatalogProduct }) => {
      const badge = stockBadge(item);
      const discounted = item.effectivePrice !== item.price && Number(item.effectivePrice) < Number(item.price);
      return (
        <ListRow
          testID={`product-${item.id}`}
          title={item.name}
          subtitle={[item.sku, item.category].filter(Boolean).join(" · ") || null}
          accessibilityLabel={`${item.name}, ${fmt.formatCurrency(item.effectivePrice)}, ${badge.label}`}
          onPress={() => router.push({ pathname: "/productos/[id]", params: { id: item.id } })}
          right={
            <>
              <AppText variant="money">{fmt.formatCurrency(item.effectivePrice)}</AppText>
              {discounted ? (
                <AppText variant="caption" style={styles.strike}>
                  {fmt.formatCurrency(item.price)}
                </AppText>
              ) : null}
              <Badge label={badge.label} tone={badge.tone} />
            </>
          }
        />
      );
    },
    [fmt, router],
  );

  const neverSynced = !sync.lastSyncedAt && (counts.data?.total ?? 0) === 0;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <AppText variant="title" accessibilityRole="header">
            Productos
          </AppText>
          {canCreate ? (
            <Pressable
              onPress={createProduct}
              disabled={online === false}
              accessibilityRole="button"
              accessibilityLabel="Nuevo producto"
              accessibilityHint={online === false ? "Necesitas internet para crear un producto" : undefined}
              accessibilityState={{ disabled: online === false }}
              style={({ pressed }) => [styles.newButton, online === false && styles.newDisabled, pressed && styles.pressed]}
              testID="products-new"
            >
              <Plus size={18} color={theme.colors.text.inverse} />
              <AppText variant="bodyStrong" tone="inverse">
                Nuevo
              </AppText>
            </Pressable>
          ) : null}
        </View>
        <AppText variant="caption" accessibilityLiveRegion="polite">
          {sync.status === "syncing"
            ? "Actualizando catálogo…"
            : `${productsCount(counts.data?.total ?? 0)} · actualizado ${sinceText(sync.lastSyncedAt)}`}
        </AppText>
        <SessionBanners />
        <View style={styles.search}>
          <Search size={18} color={theme.colors.text.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar por nombre o código"
            placeholderTextColor={theme.colors.text.disabled}
            accessibilityLabel="Buscar productos"
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            clearButtonMode="while-editing"
            style={styles.searchInput}
            testID="products-search"
          />
          <Pressable
            onPress={() => setScanning(true)}
            accessibilityRole="button"
            accessibilityLabel="Buscar por código de barras"
            hitSlop={8}
            style={({ pressed }) => [styles.scan, pressed && styles.pressed]}
            testID="products-scan"
          >
            <ScanLine size={22} color={theme.colors.brand[600]} />
          </Pressable>
        </View>
        <View style={styles.filters} accessibilityRole="tablist">
          {FILTERS.map((filter) => {
            const active = stock === filter.key;
            return (
              <Pressable
                key={filter.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setStock(filter.key)}
                style={[styles.chip, active && styles.chipActive]}
                hitSlop={6}
              >
                <AppText variant="label" tone={active ? "inverse" : "body"}>
                  {filter.label}
                  {filter.key === "low" && counts.data?.low ? ` (${counts.data.low})` : ""}
                  {filter.key === "out" && counts.data?.out ? ` (${counts.data.out})` : ""}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        {sync.status === "error" && online !== false ? (
          <AppText variant="caption" tone="danger">
            {sync.error} Tira hacia abajo para reintentar.
          </AppText>
        ) : null}
      </View>

      {search.isPending || (neverSynced && sync.status === "syncing") ? (
        <SkeletonRows rows={7} />
      ) : (
        <FlashList
          data={products}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          ItemSeparatorComponent={Separator}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (search.hasNextPage && !search.isFetchingNextPage) void search.fetchNextPage();
          }}
          refreshControl={
            <RefreshControl refreshing={sync.status === "syncing"} onRefresh={onRefresh} colors={[theme.colors.brand[600]]} tintColor={theme.colors.brand[600]} />
          }
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            neverSynced && online === false ? (
              <EmptyState
                icon={<WifiOff size={26} color={theme.colors.brand[600]} />}
                title="Todavía no hay catálogo en este teléfono"
                body="Conéctate a internet una vez para bajar tus productos. Después funciona sin conexión."
              />
            ) : unknownCode && debouncedQuery === unknownCode ? (
              <EmptyState
                icon={<ScanLine size={26} color={theme.colors.brand[600]} />}
                title="Ese código no está en tu catálogo"
                body={canCreate ? `Ningún producto tiene el código ${unknownCode}. Puedes crearlo con ese código.` : `Ningún producto tiene el código ${unknownCode}.`}
                actionLabel={canCreate && online !== false ? "Crear con este código" : "Ver todos"}
                onAction={() => {
                  if (canCreate && online !== false) router.push({ pathname: "/productos/nuevo", params: { codigo: unknownCode } });
                  else setQuery("");
                  setUnknownCode(null);
                }}
              />
            ) : debouncedQuery || stock !== "all" ? (
              <EmptyState
                icon={<Search size={26} color={theme.colors.brand[600]} />}
                title="No encontramos productos"
                body={debouncedQuery ? `Nada coincide con "${debouncedQuery}".` : "No hay productos con este filtro."}
                actionLabel="Ver todos"
                onAction={() => {
                  setQuery("");
                  setStock("all");
                }}
              />
            ) : (
              <EmptyState
                icon={<Boxes size={26} color={theme.colors.brand[600]} />}
                title="Tu tienda todavía no tiene productos"
                body={canCreate ? "Crea el primero desde acá o cárgalos todos juntos desde la web." : "Los agrega el dueño; aparecen acá al actualizar."}
                actionLabel={canCreate && online !== false ? "Crear producto" : "Actualizar"}
                onAction={canCreate && online !== false ? createProduct : onRefresh}
                actionLoading={!canCreate && sync.status === "syncing"}
              />
            )
          }
        />
      )}
      <CodeScannerModal visible={scanning} onCode={(code) => void onScanned(code)} onClose={() => setScanning(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  header: { paddingHorizontal: theme.space.lg, paddingTop: theme.space.lg, paddingBottom: theme.space.md, gap: theme.space.sm },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.md },
  newButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: theme.space.lg,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.brand[600],
  },
  newDisabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.sm,
    minHeight: theme.controlHeight,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    backgroundColor: theme.colors.app.surface,
  },
  scan: { minWidth: 40, minHeight: 40, alignItems: "center", justifyContent: "center" },
  searchInput: { flex: 1, fontFamily: theme.fonts.regular, fontSize: 16, color: theme.colors.text.strong, paddingVertical: theme.space.sm },
  filters: { flexDirection: "row", gap: theme.space.sm },
  chip: {
    minHeight: 36,
    paddingHorizontal: theme.space.md,
    justifyContent: "center",
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    backgroundColor: theme.colors.app.surface,
  },
  chipActive: { backgroundColor: theme.colors.brand[600], borderColor: theme.colors.brand[600] },
  list: { paddingBottom: theme.space.xxl },
  strike: { textDecorationLine: "line-through" },
});
