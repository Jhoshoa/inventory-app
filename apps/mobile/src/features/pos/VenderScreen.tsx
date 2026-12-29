import { canAddProduct } from "@inventory/core/pos";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { AlertTriangle, Plus, ScanBarcode, Search, WifiOff } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Pressable, RefreshControl, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { CatalogProduct } from "@/data/db/catalogRepository";
import { openCatalog } from "@/data/db/database";
import { syncNow, useSyncStatus } from "@/data/sync/syncEngine";
import { useCatalogSearch } from "@/features/products/useCatalog";
import { SessionBanners } from "@/features/sync/SessionBanners";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { sessionScope, useSession } from "@/session/sessionStore";
import { AppText, Badge, Banner, Button, EmptyState, Separator, SkeletonRows, theme } from "@/ui";
import { cartSummary, toPosProduct, usePosCart } from "./cartStore";
import { usePosOrder } from "./orderStore";
import { SellBlocked, useSellGate } from "./sellGate";
import { SELL_BUTTON_RISE } from "@/features/navigation/TabBar";

/** Cuánto se ve "Agregado: X · Deshacer". */
const UNDO_MS = 5000;

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/**
 * Vender (plan móvil M3): busca en el catálogo del teléfono (instantáneo, sin red), escanea,
 * arma la venta y cobra. Una mano: lo importante abajo. Sin red la venta queda pendiente.
 */
export function VenderScreen() {
  const router = useRouter();
  const fmt = useStoreFormat();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const gate = useSellGate();
  const sync = useSyncStatus();
  const items = usePosCart((state) => state.items);
  const dispatch = usePosCart((state) => state.dispatch);
  const order = usePosOrder((state) => state.order);
  const setOrder = usePosOrder((state) => state.set);
  const [query, setQuery] = useState("");
  const [notFound, setNotFound] = useState<string | null>(null);
  const [lastAdded, setLastAdded] = useState<{ name: string; previous: typeof items } | null>(null);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const debouncedQuery = useDebounced(query, 120);
  const search = useCatalogSearch({ query: debouncedQuery });
  const products = useMemo(() => search.data?.pages.flat() ?? [], [search.data]);
  const summary = cartSummary(items);

  // Se vació la venta (a mano o al cobrar): ya no se está cobrando el pedido.
  useEffect(() => {
    if (order && items.length === 0) setOrder(null);
  }, [order, items.length, setOrder]);

  useEffect(() => {
    if (!lastAdded) return;
    const timer = setTimeout(() => setLastAdded(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [lastAdded]);

  const add = useCallback(
    (product: CatalogProduct) => {
      const posProduct = toPosProduct(product);
      if (!canAddProduct(posProduct)) return;
      setLastAdded({ name: product.name, previous: usePosCart.getState().items });
      dispatch({ type: "add", product: posProduct });
      setNotFound(null);
    },
    [dispatch],
  );

  // Lectores de código que escriben como teclado y mandan "Enter": el código exacto entra directo.
  const onSubmit = useCallback(async () => {
    const scope = sessionScope(useSession.getState().user);
    const code = query.trim();
    if (!scope || !code) return;
    const match = await (await openCatalog(scope)).findByCode(code);
    if (match) {
      add(match);
      setQuery("");
    } else if (products.length === 1) {
      add(products[0]);
      setQuery("");
    } else {
      setNotFound(code);
    }
    inputRef.current?.focus();
  }, [query, products, add]);

  const inCart = useCallback((id: string) => items.find((item) => item.product.id === id)?.quantity ?? 0, [items]);

  const renderItem = useCallback(
    ({ item }: { item: CatalogProduct }) => {
      const quantity = inCart(item.id);
      const soldOut = item.stock <= 0;
      const full = quantity >= item.stock;
      return (
        <Pressable
          testID={`pos-product-${item.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${item.name}, ${fmt.formatCurrency(item.effectivePrice)}, ${soldOut ? "agotado" : `quedan ${item.stock}`}${quantity ? `, ${quantity} en la venta` : ""}`}
          accessibilityHint={soldOut ? undefined : "Agrega uno a la venta"}
          accessibilityState={{ disabled: soldOut || full }}
          disabled={soldOut || full}
          onPress={() => add(item)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed, (soldOut || full) && styles.dim]}
        >
          <View style={styles.flex}>
            <AppText variant="bodyStrong" numberOfLines={2}>
              {item.name}
            </AppText>
            <AppText variant="caption" numberOfLines={1}>
              {soldOut ? "Agotado" : `Quedan ${item.stock}`}
              {item.locations[0] ? ` · ${item.locations[0].label}` : ""}
            </AppText>
          </View>
          <View style={styles.right}>
            <AppText variant="money">{fmt.formatCurrency(item.effectivePrice)}</AppText>
            {quantity > 0 ? <Badge label={`${quantity} en la venta`} tone="brand" /> : null}
          </View>
          {!soldOut ? (
            <View style={[styles.add, full && styles.addFull]}>
              <Plus size={20} color={full ? theme.colors.text.muted : theme.colors.text.inverse} />
            </View>
          ) : null}
        </Pressable>
      );
    },
    [add, fmt, inCart],
  );

  if (gate.blocked) return <SellBlocked reason={gate.blocked} owner={gate.owner} />;

  const neverSynced = !sync.lastSyncedAt && products.length === 0 && !debouncedQuery;
  const status =
    online === false
      ? `Sin conexión${sync.pending ? ` · ${sync.pending} por enviar` : ""}`
      : sync.pending
        ? `En línea · ${sync.pending} por enviar`
        : "En línea · todo enviado";

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <AppText variant="title" accessibilityRole="header">
            Vender
          </AppText>
          <View style={[styles.status, online === false && styles.statusOffline]} accessibilityLiveRegion="polite">
            <View style={[styles.dot, { backgroundColor: online === false ? theme.colors.status.warning : theme.colors.status.success }]} />
            <AppText variant="label" tone={online === false ? "warning" : "muted"} style={styles.small}>
              {status}
            </AppText>
          </View>
        </View>
        <SessionBanners />
        {order ? (
          <Banner variant="info" title={`Cobrando el pedido de ${order.customerName}`} actionLabel="Ya no es del pedido" onAction={() => setOrder(null)}>
            Revisa los productos y cobra. Al terminar puedes cerrar el pedido.
          </Banner>
        ) : null}
        {sync.conflicts > 0 ? (
          <Banner variant="warning" title={sync.conflicts === 1 ? "1 venta por revisar" : `${sync.conflicts} ventas por revisar`} actionLabel="Revisar" onAction={() => router.push("/ventas-por-revisar")}>
            {sync.conflicts === 1 ? "El servidor no la aceptó. Reintenta o descártala." : "El servidor no las aceptó. Reintenta o descártalas."}
          </Banner>
        ) : null}
        <View style={styles.searchRow}>
          <View style={styles.search}>
            <Search size={18} color={theme.colors.text.muted} />
            <TextInput
              ref={inputRef}
              value={query}
              onChangeText={(text) => {
                setQuery(text);
                setNotFound(null);
              }}
              onSubmitEditing={() => void onSubmit()}
              placeholder="Nombre o código"
              placeholderTextColor={theme.colors.text.disabled}
              accessibilityLabel="Buscar producto para vender"
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              blurOnSubmit={false}
              style={styles.searchInput}
              testID="pos-search"
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Escanear código de barras"
            onPress={() => router.push("/vender/escanear")}
            style={({ pressed }) => [styles.scan, pressed && styles.pressed]}
            testID="pos-scan"
          >
            <ScanBarcode size={24} color={theme.colors.text.inverse} />
          </Pressable>
        </View>
        {notFound ? (
          <AppText variant="caption" tone="danger" accessibilityLiveRegion="polite">
            No hay ningún producto con el código «{notFound}».
          </AppText>
        ) : null}
      </View>

      {search.isPending ? (
        <SkeletonRows rows={6} />
      ) : (
        <FlashList
          data={products}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          extraData={items}
          ItemSeparatorComponent={Separator}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (search.hasNextPage && !search.isFetchingNextPage) void search.fetchNextPage();
          }}
          refreshControl={
            <RefreshControl
              refreshing={sync.status === "syncing"}
              onRefresh={() => void syncNow()}
              colors={[theme.colors.brand[600]]}
              tintColor={theme.colors.brand[600]}
            />
          }
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            neverSynced && online === false ? (
              <EmptyState
                icon={<WifiOff size={26} color={theme.colors.brand[600]} />}
                title="Todavía no hay catálogo en este teléfono"
                body="Conéctate a internet una vez para bajar tus productos. Después vendes sin conexión."
              />
            ) : (
              <EmptyState
                icon={<Search size={26} color={theme.colors.brand[600]} />}
                title="No encontramos productos"
                body={debouncedQuery ? `Nada coincide con «${debouncedQuery}».` : "Agrega productos desde la web; aparecen acá al actualizar."}
              />
            )
          }
        />
      )}

      {lastAdded ? (
        <View style={styles.toast} accessibilityLiveRegion="polite">
          <AppText variant="body" tone="inverse" numberOfLines={1} style={styles.flex}>
            Agregado: {lastAdded.name}
          </AppText>
          <Pressable
            accessibilityRole="button"
            hitSlop={12}
            onPress={() => {
              dispatch({ type: "restore", items: lastAdded.previous });
              setLastAdded(null);
            }}
          >
            <AppText variant="bodyStrong" style={styles.undo}>
              Deshacer
            </AppText>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.bar}>
        {user && items.some((item) => item.quantity > item.product.stock) ? (
          <View style={styles.warnRow}>
            <AlertTriangle size={16} color={theme.colors.status.warning} />
            <AppText variant="caption" tone="warning">
              El stock cambió: revisa la venta.
            </AppText>
          </View>
        ) : null}
        <Button
          title={items.length === 0 ? "Agrega productos para cobrar" : `Cobrar ${fmt.formatCurrency(summary.total)} · ${summary.units === 1 ? "1 unidad" : `${summary.units} unidades`}`}
          disabled={items.length === 0}
          onPress={() => router.push("/vender/cobrar")}
          style={styles.charge}
          testID="pos-charge"
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  header: { paddingHorizontal: theme.space.lg, paddingTop: theme.space.lg, paddingBottom: theme.space.md, gap: theme.space.sm },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.sm },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    flexShrink: 1,
  },
  statusOffline: { backgroundColor: theme.colors.status.warningBg, borderColor: theme.colors.status.warningBorder },
  dot: { width: 8, height: 8, borderRadius: 4 },
  small: { fontSize: 12 },
  searchRow: { flexDirection: "row", gap: theme.space.sm },
  search: {
    flex: 1,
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
  searchInput: { flex: 1, fontFamily: theme.fonts.regular, fontSize: 16, color: theme.colors.text.strong, paddingVertical: theme.space.sm },
  scan: {
    width: theme.controlHeight,
    height: theme.controlHeight,
    borderRadius: theme.radius.control,
    backgroundColor: theme.colors.brand[600],
    alignItems: "center",
    justifyContent: "center",
  },
  list: { paddingBottom: 120 + SELL_BUTTON_RISE },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    minHeight: 64,
    backgroundColor: theme.colors.app.surface,
  },
  pressed: { opacity: 0.7 },
  dim: { opacity: 0.55 },
  flex: { flex: 1 },
  right: { alignItems: "flex-end", gap: 4 },
  add: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.brand[600],
    alignItems: "center",
    justifyContent: "center",
  },
  addFull: { backgroundColor: theme.colors.app.surfaceMuted },
  toast: {
    position: "absolute",
    left: theme.space.md,
    right: theme.space.md,
    bottom: 96 + SELL_BUTTON_RISE,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    borderRadius: theme.radius.card,
    backgroundColor: theme.colors.text.strong,
  },
  undo: { color: theme.colors.brand[100], textDecorationLine: "underline" },
  bar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    padding: theme.space.md,
    // Vender sobresale de la barra de pestañas: Cobrar queda por encima, sin taparse.
    paddingBottom: theme.space.md + SELL_BUTTON_RISE,
    gap: theme.space.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.app.border,
    backgroundColor: theme.colors.app.surface,
  },
  warnRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  charge: { minHeight: 52 },
});
