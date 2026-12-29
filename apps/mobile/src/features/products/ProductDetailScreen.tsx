import { canAdjustStock, canDeleteProduct, canManageProducts } from "@inventory/core/auth";
import { daysLeftText, discountSummary, liveBatches, movementLabel, profitLine, shortDate, stockState, unitShort } from "@inventory/core/products";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { MoreHorizontal } from "lucide-react-native";
import { useCallback, useState, type ReactNode } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { ApiError } from "@/data/api/errors";
import { useStoreLocations } from "@/data/queries/catalogAdmin";
import { useProduct, useProductBatches, useProductMovements, useSetProductLocations, type PickedLocation } from "@/data/queries/products";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Badge, Banner, Button, Card, EmptyState, Sheet, Skeleton, theme } from "@/ui";
import { LocationPicker, pickedFromProduct } from "./LocationPicker";
import { ProductDetailActions } from "./ProductDetailActions";
import { ProductThumb } from "./ProductThumb";
import { fromApiProduct } from "./productView";
import { useCatalogProduct } from "./useCatalog";

const LOCATION_KIND: Record<string, string> = { display: "Exhibición", storage: "Depósito" };
/** Movimientos que se ven sin tocar "Ver todos" (como la web). */
const FEW_MOVEMENTS = 5;

/**
 * Detalle de un producto, como la web en el celular: la foto chica junto al nombre, cuatro
 * tarjetas (precio, stock, costo, vencimiento), Ajustar stock y Editar, y abajo lotes,
 * movimientos y dónde está. La foto se cambia en Editar. Sin conexión, lo del teléfono.
 */
export function ProductDetailScreen() {
  const { id, creado, lugares, foto } = useLocalSearchParams<{ id: string; creado?: string; lugares?: string; foto?: string }>();
  const router = useRouter();
  const fmt = useStoreFormat();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const offline = online === false;
  const local = useCatalogProduct(id);
  const remote = useProduct(id, !offline);
  const batches = useProductBatches(id, !offline);
  const [allMovements, setAllMovements] = useState(false);
  const movements = useProductMovements(id, !offline, allMovements ? 50 : 10);
  const [moreOpen, setMoreOpen] = useState(false);
  // "Ahora" fijo al abrir: si un descuento sigue vigente no cambia entre renders.
  const [now] = useState(() => Date.now());
  const [placesOpen, setPlacesOpen] = useState(false);
  const [places, setPlaces] = useState<PickedLocation[]>([]);
  const [placesError, setPlacesError] = useState<string | null>(null);
  const setLocations = useSetProductLocations();
  const owner = canManageProducts(user?.role);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(() => {
    if (!creado) return null;
    if (lugares === "error") return { tone: "danger", text: "Producto creado, pero no se guardó dónde está. Márcalo con Elegir lugares." };
    if (foto === "error") return { tone: "danger", text: "Producto creado, pero la foto no se pudo subir. Agrégala desde Editar." };
    return { tone: "success", text: "Producto creado. Ya aparece en Vender." };
  });

  const readOnly = accessLevel(user) !== "full";
  const canEdit = owner && !readOnly;
  const canStock = canAdjustStock(user?.role) && !readOnly;
  const canDelete = canEdit && canDeleteProduct(user?.role);
  const writesDisabled = offline || !remote.data;

  const onRefresh = useCallback(() => {
    void remote.refetch();
    void batches.refetch();
    void movements.refetch();
  }, [remote, batches, movements]);

  const product = remote.data ? fromApiProduct(remote.data) : local.data;

  if (!product && (local.isPending || (remote.isPending && !offline))) {
    return (
      <View style={styles.content}>
        <View style={styles.header}>
          <Skeleton width={64} height={64} radius={theme.radius.control} />
          <View style={[styles.flex, styles.headerText]}>
            <Skeleton width="70%" height={24} />
            <Skeleton width="40%" height={16} />
          </View>
        </View>
        <Skeleton height={96} radius={theme.radius.card} />
        <Skeleton height={96} radius={theme.radius.card} />
      </View>
    );
  }
  if (!product) {
    return <EmptyState title="Este producto ya no está" body="Puede que lo hayan borrado. Actualiza el catálogo." />;
  }

  // Un aviso viejo (creado, error) no debe seguir arriba al volver de otra acción.
  function openAction(href: Parameters<typeof router.push>[0]) {
    setNotice(null);
    router.push(href);
  }

  function openPlaces() {
    setNotice(null);
    setPlacesError(null);
    setPlaces(pickedFromProduct(remote.data?.locations));
    setPlacesOpen(true);
  }

  async function savePlaces() {
    setPlacesError(null);
    try {
      await setLocations.mutateAsync({ productId: id, items: places });
      setPlacesOpen(false);
      setNotice({ tone: "success", text: "Lugares guardados." });
    } catch (error) {
      setPlacesError(error instanceof ApiError ? error.message : "No se pudieron guardar los lugares. Intenta de nuevo.");
    }
  }

  const units = unitShort(product.unit);
  const state = stockState({ stock: product.stock, min_stock: product.minStock });
  const discount = discountSummary(
    { discount_type: product.discountType, discount_value: product.discountValue, discount_ends_at: product.discountEndsAt },
    now,
    fmt.formatCurrency,
  );
  const profit = remote.data && owner ? profitLine(remote.data, fmt.formatCurrency) : null;
  const lots = liveBatches(batches.data?.items ?? []);
  const nextLot = lots[0];
  const history = movements.data?.items ?? [];
  const totalMovements = movements.data?.total ?? history.length;
  const shownMovements = allMovements ? history : history.slice(0, FEW_MOVEMENTS);
  const subtitle = [product.category, product.sku].filter(Boolean).join(" · ") || "Sin categoría";
  // "⋯" (como la web): Ver QR para todos si hay código; etiqueta, duplicar y eliminar del dueño.
  const hasMore = !!product.qrCode?.trim() || canEdit;

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={remote.isRefetching} onRefresh={onRefresh} enabled={!offline} />}
    >
      <Stack.Screen
        options={{
          title: "Producto",
          headerRight: hasMore
            ? () => (
                <Pressable
                  onPress={() => {
                    setNotice(null);
                    setMoreOpen(true);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Más acciones de ${product.name}`}
                  style={({ pressed }) => [styles.more, pressed && styles.pressed]}
                  testID="product-more"
                >
                  <MoreHorizontal size={22} color={theme.colors.text.strong} />
                </Pressable>
              )
            : undefined,
        }}
      />
      {offline ? (
        <Banner variant="offline" title="Sin conexión">
          Ves lo guardado en el teléfono. Para editar o cambiar el stock necesitas internet.
        </Banner>
      ) : null}
      {notice ? <Banner variant={notice.tone} title={notice.text} /> : null}

      <View style={styles.header} testID="product-header">
        <ProductThumb name={product.name} photoUrl={product.photoUrl} size={64} />
        <View style={[styles.flex, styles.headerText]}>
          <AppText variant="title" accessibilityRole="header">
            {product.name}
          </AppText>
          <AppText variant="body" tone="muted" numberOfLines={1}>
            {subtitle}
          </AppText>
        </View>
      </View>

      <View style={styles.grid}>
        <View style={styles.gridRow}>
          <Kpi label="Precio" testID="product-kpi-price">
            <AppText variant="heading" style={styles.kpiValue}>
              {fmt.formatCurrency(discount ? product.effectivePrice : product.price)}
            </AppText>
            {discount ? (
              <AppText variant="caption">
                <AppText variant="caption" style={styles.strike}>
                  {fmt.formatCurrency(product.price)}
                </AppText>{" "}
                · {discount}
              </AppText>
            ) : product.discountType ? (
              <AppText variant="caption">Descuento vencido</AppText>
            ) : null}
          </Kpi>
          <Kpi label="Stock" testID="product-kpi-stock">
            <AppText variant="heading" style={styles.kpiValue}>
              {product.stock} {units}
            </AppText>
            <View style={styles.stockLine}>
              <Badge label={state.label} tone={state.tone} />
              <AppText variant="caption">Avisa si baja de {product.minStock}</AppText>
            </View>
          </Kpi>
        </View>
        <View style={styles.gridRow}>
          {owner ? (
            <Kpi label="Costo y margen" testID="product-kpi-cost">
              {remote.data?.cost_price ? (
                <>
                  <AppText variant="heading" style={styles.kpiValue}>
                    {fmt.formatCurrency(remote.data.cost_price)}
                  </AppText>
                  {profit ? (
                    <AppText variant="caption" tone={profit.startsWith("Pierdes") ? "danger" : "muted"}>
                      {profit}
                    </AppText>
                  ) : null}
                </>
              ) : (
                <>
                  <AppText variant="heading" tone="muted" style={styles.kpiValue}>
                    —
                  </AppText>
                  {canEdit && !writesDisabled ? (
                    <Pressable
                      onPress={() => openAction({ pathname: "/productos/editar/[id]", params: { id } })}
                      accessibilityRole="link"
                      hitSlop={8}
                      testID="product-add-cost"
                    >
                      <AppText variant="caption" tone="brand" style={styles.link}>
                        Agregar el costo
                      </AppText>
                    </Pressable>
                  ) : remote.data ? (
                    <AppText variant="caption">Sin costo</AppText>
                  ) : (
                    <AppText variant="caption">Se ve con conexión</AppText>
                  )}
                </>
              )}
            </Kpi>
          ) : null}
          <Kpi label="Próximo vencimiento" testID="product-kpi-expiry">
            {nextLot ? (
              <>
                <AppText variant="heading" tone={nextLot.status === "ok" ? "strong" : "warning"} style={styles.kpiValue}>
                  {shortDate(nextLot.expires_on)}
                </AppText>
                <AppText variant="caption">
                  {nextLot.quantity_remaining} {units} {daysLeftText(nextLot.days_left)}
                </AppText>
              </>
            ) : (
              <>
                <AppText variant="heading" tone="muted" style={styles.kpiValue}>
                  —
                </AppText>
                <AppText variant="caption">{batches.data ? "Sin lotes con fecha" : offline ? "Se ve con conexión" : " "}</AppText>
              </>
            )}
          </Kpi>
        </View>
      </View>

      {canStock || canEdit ? (
        <View style={styles.actions}>
          {canStock ? (
            <Button
              title="Ajustar stock"
              onPress={() => openAction({ pathname: "/productos/stock/[id]", params: { id } })}
              disabled={writesDisabled}
              style={styles.flex}
              testID="product-stock-adjust"
            />
          ) : null}
          {canEdit ? (
            <Button
              title="Editar"
              variant="secondary"
              onPress={() => openAction({ pathname: "/productos/editar/[id]", params: { id } })}
              disabled={writesDisabled}
              style={styles.flex}
              testID="product-edit"
            />
          ) : null}
        </View>
      ) : null}

      {batches.data ? (
        <Card style={styles.section} testID="product-lots">
          <View>
            <AppText variant="heading">Lotes y vencimientos</AppText>
            <AppText variant="caption">
              Sale primero el que vence antes · sin fecha: {batches.data.untracked_quantity} {units}
            </AppText>
          </View>
          {lots.length === 0 ? (
            <AppText variant="body" tone="muted">
              Sin lotes con fecha.{canStock ? " Al agregar stock puedes poner cuándo vence y entra como un lote." : ""}
            </AppText>
          ) : (
            lots.map((lot) => (
              <View key={lot.id} style={styles.boxLine} accessible>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">
                    Vence {shortDate(lot.expires_on)} · quedan {lot.quantity_remaining}
                  </AppText>
                  <AppText variant="caption" tone={lot.status === "ok" ? "muted" : "danger"}>
                    {daysLeftText(lot.days_left)}
                  </AppText>
                </View>
              </View>
            ))
          )}
        </Card>
      ) : null}

      {movements.data ? (
        <Card style={styles.section} testID="product-movements">
          <View style={styles.sectionHead}>
            <AppText variant="heading">Movimientos</AppText>
            {totalMovements > FEW_MOVEMENTS && !allMovements ? (
              <Pressable onPress={() => setAllMovements(true)} accessibilityRole="button" hitSlop={8} testID="product-movements-all">
                <AppText variant="bodyStrong" tone="brand">
                  Ver todos
                </AppText>
              </Pressable>
            ) : null}
          </View>
          {history.length === 0 ? (
            <AppText variant="body" tone="muted">
              Todavía no hay movimientos.
            </AppText>
          ) : (
            shownMovements.map((movement) => (
              <View key={movement.id} style={styles.line} accessible>
                <View style={styles.flex}>
                  <AppText variant="body" numberOfLines={2}>
                    {movementLabel(movement)}
                  </AppText>
                  <AppText variant="caption">{fmt.formatDateTimeShort(movement.created_at)}</AppText>
                </View>
                <View style={styles.right}>
                  <AppText variant="bodyStrong" tone={movement.quantity_delta < 0 ? "danger" : "success"}>
                    {movement.quantity_delta > 0 ? `+${movement.quantity_delta}` : String(movement.quantity_delta)}
                  </AppText>
                  <AppText variant="caption">quedan {movement.stock_after}</AppText>
                </View>
              </View>
            ))
          )}
        </Card>
      ) : null}

      <Card style={styles.section} testID="product-places">
        <View style={styles.sectionHead}>
          <AppText variant="heading">Dónde está</AppText>
          {canEdit ? (
            <Button
              title={product.locations.length ? "Cambiar" : "Elegir lugares"}
              variant="secondary"
              onPress={openPlaces}
              disabled={writesDisabled}
              style={styles.smallButton}
              testID="product-places-edit"
            />
          ) : null}
        </View>
        {product.locations.length === 0 ? (
          <AppText variant="body" tone="muted">
            Sin lugar asignado.{canEdit ? " Márcalo para que los cajeros lo encuentren al vender." : ""}
          </AppText>
        ) : (
          product.locations.map((location, index) => (
            <View key={index} style={styles.line} accessible>
              <AppText variant="bodyStrong" style={styles.flex}>
                {location.label}
              </AppText>
              <Badge label={LOCATION_KIND[location.kind] ?? "Ubicación"} tone={location.kind === "display" ? "brand" : "neutral"} />
            </View>
          ))
        )}
      </Card>

      {product.qrCode ? (
        <AppText variant="caption" style={styles.center}>
          Código de barras: {product.qrCode}
        </AppText>
      ) : null}

      {hasMore ? (
        <ProductDetailActions
          visible={moreOpen}
          onClose={() => setMoreOpen(false)}
          product={{ id, name: product.name, qrCode: product.qrCode }}
          online={!offline}
          canDuplicate={canEdit}
          canDelete={canDelete}
          canPrintLabel={owner}
          onDeleted={(name) => {
            setMoreOpen(false);
            router.dismissTo({ pathname: "/productos", params: { eliminado: name } });
          }}
        />
      ) : null}
      {canEdit ? (
        <Sheet visible={placesOpen} title="Elegir lugares" subtitle={product.name} onClose={() => setPlacesOpen(false)} testID="product-places-sheet">
          <View style={styles.section}>
            {placesOpen ? <PlacesPicker value={places} onChange={setPlaces} /> : null}
            {placesError ? <Banner variant="danger" title={placesError} /> : null}
            <Button title="Guardar lugares" onPress={() => void savePlaces()} loading={setLocations.isPending} testID="product-places-save" />
          </View>
        </Sheet>
      ) : null}
    </ScrollView>
  );
}

/** Los lugares de la tienda se piden recién al abrir "Elegir lugares". */
function PlacesPicker({ value, onChange }: { value: PickedLocation[]; onChange: (next: PickedLocation[]) => void }) {
  const storeLocations = useStoreLocations();
  return <LocationPicker locations={storeLocations.data?.items ?? []} value={value} onChange={onChange} loading={storeLocations.isPending} />;
}

function Kpi({ label, children, testID }: { label: string; children: ReactNode; testID?: string }) {
  return (
    <View style={styles.kpi} testID={testID}>
      <AppText variant="caption" tone="strong" style={styles.kpiLabel}>
        {label}
      </AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  more: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  pressed: { opacity: 0.6 },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xl * 2 },
  header: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  headerText: { gap: 2 },
  grid: { gap: theme.space.md },
  gridRow: { flexDirection: "row", gap: theme.space.md },
  kpi: {
    flex: 1,
    gap: 4,
    padding: theme.space.md,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    backgroundColor: theme.colors.app.surface,
  },
  kpiLabel: { fontFamily: theme.fonts.semibold },
  kpiValue: { fontFamily: theme.fonts.extrabold, fontSize: 22, lineHeight: 28, fontVariant: ["tabular-nums"] },
  stockLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  strike: { textDecorationLine: "line-through" },
  link: { fontFamily: theme.fonts.bold },
  actions: { flexDirection: "row", gap: theme.space.sm },
  section: { gap: theme.space.md },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.sm },
  smallButton: { minHeight: 40, paddingHorizontal: theme.space.md },
  line: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  boxLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md,
    paddingHorizontal: theme.space.md,
    paddingVertical: theme.space.sm,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
  },
  right: { alignItems: "flex-end" },
  center: { textAlign: "center" },
});
