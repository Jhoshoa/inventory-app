import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useLocalSearchParams, useRouter } from "expo-router";
import { canExport, canManageProducts } from "@inventory/core/auth";
import { chipLabel, STOCK_CHIPS, type ProductListCounts } from "@inventory/core/products";
import { Boxes, CalendarClock, MoreHorizontal, Percent, Plus, ScanLine, Search, SlidersHorizontal, WifiOff } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { CatalogProduct, StockFilter } from "@/data/db/catalogRepository";
import { useExpiringProducts } from "@/data/queries/products";
import { syncNow, useSyncStatus } from "@/data/sync/syncEngine";
import { SessionBanners } from "@/features/sync/SessionBanners";
import { useIsOnline } from "@/features/sync/useConnection";
import { productsCount, sinceText, useStoreFormat } from "@/lib/format";
import { openCatalog } from "@/data/db/database";
import { sessionScope, useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Badge, Banner, EmptyState, ListRow, Separator, SkeletonRows, theme } from "@/ui";
import { CodeScannerModal } from "./CodeScannerModal";
import { DEFAULT_FILTERS, hasFilters, sheetFilterCount, sortLabel, type ListFilters } from "./listFilters";
import { ProductFiltersSheet } from "./ProductFiltersSheet";
import { ProductMoreActions } from "./ProductMoreActions";
import { ProductThumb } from "./ProductThumb";
import { stockBadge } from "./stock";
import { useCatalogCategories, useCatalogCounts, useCatalogSearch } from "./useCatalog";

const STOCK_FILTERS = new Set<string>(STOCK_CHIPS.map((chip) => chip.value));
const asFilter = (value?: string): StockFilter => (value && STOCK_FILTERS.has(value) ? (value as StockFilter) : "all");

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
  const params = useLocalSearchParams<{ stock?: string; eliminado?: string }>();
  const router = useRouter();
  const fmt = useStoreFormat();
  const online = useIsOnline();
  const user = useSession((state) => state.user);
  // Crear productos: el dueño, con internet y el plan al día (lo guarda el servidor).
  const canCreate = canManageProducts(user?.role) && accessLevel(user) === "full";
  const owner = canManageProducts(user?.role);
  const createProduct = useCallback(() => router.push("/productos/nuevo"), [router]);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<ListFilters>({ ...DEFAULT_FILTERS, stock: asFilter(params.stock) });
  const stock = filters.stock;
  const setStock = useCallback((next: StockFilter) => setFilters((current) => ({ ...current, stock: next })), []);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Con otros filtros u orden la lista vuelve arriba (si no, queda a mitad de la lista nueva).
  const listRef = useRef<FlashListRef<CatalogProduct>>(null);
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [filters]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Desde el Inicio ("3 agotados") llega un filtro nuevo: se aplica al cambiar el parámetro.
  const [lastParam, setLastParam] = useState(params.stock);
  if (params.stock !== lastParam) {
    setLastParam(params.stock);
    if (params.stock) setStock(asFilter(params.stock));
  }
  // "Eliminar" en el detalle vuelve acá con el nombre del producto borrado.
  const [lastDeleted, setLastDeleted] = useState<string | undefined>(undefined);
  if (params.eliminado !== lastDeleted) {
    setLastDeleted(params.eliminado);
    if (params.eliminado) setNotice(`"${params.eliminado}" eliminado.`);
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
      // Sin filtros: el código tiene que encontrarse aunque esté en otra categoría.
      setFilters(DEFAULT_FILTERS);
      setUnknownCode(code);
    },
    [router],
  );
  const sync = useSyncStatus();
  const counts = useCatalogCounts();
  const categories = useCatalogCategories();
  // "Por vencer" lo sabe la API: con internet trae los productos y el total del chip.
  const expiring = useExpiringProducts(online !== false);
  const search = useCatalogSearch({
    query: debouncedQuery,
    stock,
    category: filters.category,
    sort: filters.sort,
    direction: filters.direction,
    ids: stock === "expiring" ? expiring.data?.ids : undefined,
  });
  const chipCounts: Partial<ProductListCounts> = {
    low: counts.data?.low,
    out: counts.data?.out,
    expiring: expiring.data?.total,
    discount: counts.data?.discount,
  };
  const extraFilters = sheetFilterCount(filters);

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
          left={<ProductThumb name={item.name} photoUrl={item.photoUrl} />}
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
          <View style={styles.actions}>
          {owner ? (
            <Pressable
              onPress={() => setMoreOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Más acciones: importar, etiquetas, descargar, categorías y lugares en la tienda"
              hitSlop={6}
              style={({ pressed }) => [styles.more, pressed && styles.pressed]}
              testID="products-more"
            >
              <MoreHorizontal size={22} color={theme.colors.brand[600]} />
            </Pressable>
          ) : null}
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
          <Pressable
            onPress={() => setFiltersOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={extraFilters > 0 ? `Filtros · ${extraFilters} ${extraFilters === 1 ? "activo" : "activos"}` : "Filtros"}
            hitSlop={8}
            style={({ pressed }) => [styles.scan, pressed && styles.pressed]}
            testID="products-filters"
          >
            <SlidersHorizontal size={21} color={extraFilters > 0 ? theme.colors.text.strong : theme.colors.brand[600]} />
            {extraFilters > 0 ? (
              <View style={styles.dot} testID="products-filters-count">
                <AppText variant="caption" tone="inverse" style={styles.dotText}>
                  {extraFilters}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} accessibilityRole="tablist">
          {STOCK_CHIPS.map((chip) => {
            const active = stock === chip.value;
            return (
              <Pressable
                key={chip.value}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setStock(chip.value)}
                style={[styles.chip, active && styles.chipActive]}
                hitSlop={6}
                testID={`products-chip-${chip.value}`}
              >
                <AppText variant="label" tone={active ? "inverse" : "body"}>
                  {chipLabel(chip.label, chip.count ? chipCounts[chip.count] : undefined)}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>
        {filters.category || extraFilters > 0 ? (
          <AppText variant="caption" testID="products-filters-summary">
            {[filters.category, filters.sort !== "name" || filters.direction !== "asc" ? sortLabel(filters) : null].filter(Boolean).join(" · ")}
          </AppText>
        ) : null}
        {notice ? (
          <Banner variant="success" actionLabel="Cerrar" onAction={() => setNotice(null)}>
            {notice}
          </Banner>
        ) : null}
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
          ref={listRef}
          maintainVisibleContentPosition={{ disabled: true }}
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
            stock === "expiring" && online === false ? (
              <EmptyState
                icon={<WifiOff size={26} color={theme.colors.brand[600]} />}
                title="Necesitas internet para ver los por vencer"
                body="Las fechas de vencimiento se revisan en la tienda en línea. Los demás filtros funcionan sin conexión."
                actionLabel="Ver todos"
                onAction={() => setStock("all")}
              />
            ) : stock === "expiring" && expiring.isPending ? (
              <SkeletonRows rows={3} />
            ) : stock === "expiring" && !debouncedQuery && !filters.category ? (
              <EmptyState
                icon={<CalendarClock size={26} color={theme.colors.brand[600]} />}
                title="Nada por vencer"
                body="Ningún lote está vencido ni dentro del aviso."
                actionLabel="Ver todos"
                onAction={() => setStock("all")}
              />
            ) : stock === "discount" && !debouncedQuery && !filters.category && !neverSynced ? (
              <EmptyState
                icon={<Percent size={26} color={theme.colors.brand[600]} />}
                title="Ningún producto con descuento"
                body="Para ponerle uno, edita el producto y elige el descuento."
                actionLabel="Ver todos"
                onAction={() => setStock("all")}
              />
            ) : neverSynced && online === false ? (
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
            ) : hasFilters(filters, debouncedQuery) ? (
              <EmptyState
                icon={<Search size={26} color={theme.colors.brand[600]} />}
                title="No encontramos productos"
                body={debouncedQuery ? `Nada coincide con "${debouncedQuery}".` : "No hay productos con este filtro."}
                actionLabel="Ver todos"
                onAction={() => {
                  setQuery("");
                  setFilters(DEFAULT_FILTERS);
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
      <ProductFiltersSheet
        visible={filtersOpen}
        filters={filters}
        categories={categories.data ?? []}
        counts={chipCounts}
        onChange={setFilters}
        onClose={() => setFiltersOpen(false)}
      />
      {owner ? (
        <ProductMoreActions
          visible={moreOpen}
          onClose={() => setMoreOpen(false)}
          online={online !== false}
          canExport={canExport(user?.role)}
          onNotice={setNotice}
        />
      ) : null}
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
  actions: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
  more: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radius.control,
    borderWidth: 2,
    borderColor: theme.colors.brand[600],
    backgroundColor: theme.colors.brand[50],
  },
  dot: {
    position: "absolute",
    top: 2,
    right: 0,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.brand[600],
  },
  dotText: { fontSize: 11, lineHeight: 14 },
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
  filters: { flexDirection: "row", gap: theme.space.sm, paddingRight: theme.space.lg },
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
