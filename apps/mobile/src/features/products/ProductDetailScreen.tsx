import { canAdjustStock, canDeleteProduct, canManageProducts } from "@inventory/core/auth";
import { daysLeftText, liveBatches, movementLabel, profitLine, shortDate } from "@inventory/core/products";
import { Image } from "expo-image";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Camera, Minus, MoreHorizontal, Package, Pencil, Plus, Tag } from "lucide-react-native";
import { useCallback, useState } from "react";
import { Alert, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { ApiError } from "@/data/api/errors";
import { useProduct, useProductBatches, useProductMovements, useProductPhoto } from "@/data/queries/products";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Badge, Banner, Button, Card, EmptyState, Skeleton, theme } from "@/ui";
import { pickProductPhoto, type PhotoSource } from "./photo";
import { ProductDetailActions } from "./ProductDetailActions";
import { fromApiProduct } from "./productView";
import { quantity, stockBadge } from "./stock";
import { useCatalogProduct } from "./useCatalog";

const LOCATION_KIND: Record<string, string> = { display: "Exhibición", storage: "Depósito" };

/**
 * Detalle de un producto. Con conexión muestra lo del servidor (costo, lotes, historial) y
 * deja editar, ajustar el stock y cambiar la foto; sin conexión, lo guardado en el teléfono.
 */
export function ProductDetailScreen() {
  const { id, creado, lugares } = useLocalSearchParams<{ id: string; creado?: string; lugares?: string }>();
  const router = useRouter();
  const fmt = useStoreFormat();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const offline = online === false;
  const local = useCatalogProduct(id);
  const remote = useProduct(id, !offline);
  const batches = useProductBatches(id, !offline);
  const movements = useProductMovements(id, !offline);
  const photo = useProductPhoto();
  const [moreOpen, setMoreOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(
    creado
      ? lugares === "error"
        ? { tone: "danger", text: "Producto creado, pero no se guardó dónde está. Edítalo para elegir los lugares." }
        : { tone: "success", text: "Producto creado. Ya aparece en Vender." }
      : null,
  );

  const readOnly = accessLevel(user) !== "full";
  const canEdit = canManageProducts(user?.role) && !readOnly;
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
        <Skeleton height={180} radius={theme.radius.card} />
        <Skeleton width="70%" height={24} />
        <Skeleton width="40%" height={18} />
      </View>
    );
  }
  if (!product) {
    return <EmptyState title="Este producto ya no está" body="Puede que lo hayan borrado. Actualiza el catálogo." />;
  }

  // Un aviso viejo (foto subida, error) no debe seguir arriba al volver de otra acción.
  function openAction(href: Parameters<typeof router.push>[0]) {
    setNotice(null);
    router.push(href);
  }

  async function changePhoto(source: PhotoSource) {
    try {
      setNotice(null);
      const picked = await pickProductPhoto(source);
      if (picked.status === "cancelled") return;
      if (picked.status === "denied") {
        Alert.alert(
          source === "camera" ? "Sin permiso de cámara" : "Sin permiso para tus fotos",
          "Actívalo en los ajustes del teléfono para agregar la foto.",
          picked.canAskAgain ? [{ text: "Entendido" }] : [{ text: "Cancelar", style: "cancel" }, { text: "Abrir ajustes", onPress: () => void Linking.openSettings() }],
        );
        return;
      }
      await photo.mutateAsync({ productId: id, version: remote.data?.version, photo: picked.photo });
      setNotice({ tone: "success", text: "Foto guardada." });
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof ApiError ? error.message : "No se pudo subir la foto. Intenta de nuevo." });
    }
  }

  async function removePhoto() {
    try {
      setNotice(null);
      await photo.mutateAsync({ productId: id, photo: null });
      setNotice({ tone: "success", text: "Foto quitada." });
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof ApiError ? error.message : "No se pudo quitar la foto." });
    }
  }

  function photoMenu() {
    const buttons: Parameters<typeof Alert.alert>[2] = [
      { text: "Sacar foto", onPress: () => void changePhoto("camera") },
      { text: "Elegir de la galería", onPress: () => void changePhoto("library") },
    ];
    if (product?.photoUrl) {
      buttons.push({
        text: "Quitar foto",
        style: "destructive",
        onPress: () =>
          Alert.alert("¿Quitar la foto?", "El producto queda sin foto en Vender y en el catálogo.", [
            { text: "Cancelar", style: "cancel" },
            { text: "Quitar", style: "destructive", onPress: () => void removePhoto() },
          ]),
      });
    }
    buttons.push({ text: "Cancelar", style: "cancel" });
    Alert.alert("Foto del producto", undefined, buttons);
  }

  const badge = stockBadge(product);
  const discounted = Number(product.effectivePrice) < Number(product.price);
  const profit = remote.data && canEdit ? profitLine(remote.data, fmt.formatCurrency) : null;
  const lots = liveBatches(batches.data?.items ?? []);
  const untracked = batches.data?.untracked_quantity ?? 0;
  const history = movements.data?.items ?? [];
  // "⋯" (como la web): Ver QR para todos si hay código; Duplicar y Eliminar del dueño.
  const hasMore = !!product.qrCode?.trim() || canEdit;

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={remote.isRefetching} onRefresh={onRefresh} enabled={!offline} />}
    >
      <Stack.Screen
        options={{
          title: product.name,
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
      {notice ? (
        <Banner variant={notice.tone} title={notice.text} />
      ) : null}

      <Pressable
        style={styles.photo}
        onPress={canEdit && !writesDisabled ? photoMenu : undefined}
        disabled={!canEdit || writesDisabled || photo.isPending}
        accessibilityRole={canEdit ? "button" : "image"}
        accessibilityLabel={product.photoUrl ? `Foto de ${product.name}` : "Sin foto"}
        accessibilityHint={canEdit ? "Cambiar la foto" : undefined}
        testID="product-photo"
      >
        {product.photoUrl ? (
          <Image source={product.photoUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} cachePolicy="disk" />
        ) : (
          <Package size={48} color={theme.colors.text.disabled} />
        )}
        {canEdit ? (
          <View style={styles.photoBadge}>
            <Camera size={16} color={theme.colors.text.inverse} />
            <AppText variant="caption" tone="inverse">
              {photo.isPending ? "Subiendo…" : product.photoUrl ? "Cambiar foto" : "Agregar foto"}
            </AppText>
          </View>
        ) : null}
      </Pressable>

      <View style={styles.titleBlock}>
        <AppText variant="title">{product.name}</AppText>
        <View style={styles.priceRow}>
          <AppText variant="display" tone="brand" style={styles.money}>
            {fmt.formatCurrency(product.effectivePrice)}
          </AppText>
          {discounted ? (
            <AppText variant="body" tone="muted" style={styles.strike}>
              {fmt.formatCurrency(product.price)}
            </AppText>
          ) : null}
        </View>
        {discounted && product.discountEndsAt ? (
          <AppText variant="caption">Descuento hasta el {fmt.formatDateLong(product.discountEndsAt)}</AppText>
        ) : null}
        {profit ? <AppText variant="caption" tone="success">{profit}</AppText> : null}
        <Badge label={badge.label} tone={badge.tone} />
      </View>

      {canStock || canEdit ? (
        <View style={styles.actions}>
          {canStock ? (
            <>
              <Button
                title="Agregar"
                icon={<Plus size={18} color={theme.colors.text.inverse} />}
                onPress={() => openAction({ pathname: "/productos/stock/[id]", params: { id } })}
                disabled={writesDisabled}
                style={styles.flex}
                testID="product-stock-add"
              />
              <Button
                title="Descontar"
                variant="secondary"
                icon={<Minus size={18} color={theme.colors.text.strong} />}
                onPress={() => openAction({ pathname: "/productos/stock/[id]", params: { id, modo: "descontar" } })}
                disabled={writesDisabled || product.stock <= 0}
                style={styles.flex}
                testID="product-stock-remove"
              />
            </>
          ) : null}
          {canEdit ? (
            <Button
              title="Editar"
              variant="secondary"
              icon={<Pencil size={18} color={theme.colors.text.strong} />}
              onPress={() => openAction({ pathname: "/productos/editar/[id]", params: { id } })}
              disabled={writesDisabled}
              style={canStock ? undefined : styles.flex}
              testID="product-edit"
            />
          ) : null}
        </View>
      ) : null}

      {canManageProducts(user?.role) && product.qrCode ? (
        <Button
          title="Imprimir etiqueta"
          variant="ghost"
          icon={<Tag size={18} color={theme.colors.brand[600]} />}
          onPress={() => openAction({ pathname: "/ajustes/etiquetas", params: { producto: id } })}
          testID="product-label"
        />
      ) : null}

      <Card padded={false}>
        <Detail label="Stock en esta sucursal" value={quantity(product.stock, product.unit)} />
        <Detail label="Avisar desde" value={quantity(product.minStock, product.unit)} />
        {remote.data?.cost_price && canEdit ? <Detail label="Costo" value={fmt.formatCurrency(remote.data.cost_price)} /> : null}
        <Detail label="SKU" value={product.sku} />
        <Detail label="Código de barras" value={product.qrCode} />
        <Detail label="Categoría" value={product.category} />
        {product.locations.map((location, index) => (
          <Detail key={index} label={LOCATION_KIND[location.kind] ?? "Ubicación"} value={location.label} />
        ))}
      </Card>

      {lots.length > 0 ? (
        <Card style={styles.section}>
          <AppText variant="label">Lotes con vencimiento</AppText>
          {lots.map((lot) => (
            <View key={lot.id} style={styles.line} accessible>
              <View style={styles.flex}>
                <AppText variant="bodyStrong">Vence {shortDate(lot.expires_on)}</AppText>
                <AppText variant="caption" tone={lot.status === "ok" ? "muted" : "danger"}>
                  {daysLeftText(lot.days_left)}
                </AppText>
              </View>
              <AppText variant="bodyStrong">{quantity(lot.quantity_remaining, product.unit)}</AppText>
            </View>
          ))}
          {untracked > 0 ? <AppText variant="caption">Además {quantity(untracked, product.unit)} sin vencimiento.</AppText> : null}
        </Card>
      ) : null}

      {history.length > 0 ? (
        <Card style={styles.section}>
          <AppText variant="label">Últimos movimientos</AppText>
          {history.map((movement) => (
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
          ))}
        </Card>
      ) : null}
      {hasMore ? (
        <ProductDetailActions
          visible={moreOpen}
          onClose={() => setMoreOpen(false)}
          product={{ id, name: product.name, qrCode: product.qrCode }}
          online={!offline}
          canDuplicate={canEdit}
          canDelete={canDelete}
          canPrintLabel={canManageProducts(user?.role)}
          onDeleted={(name) => {
            setMoreOpen(false);
            router.dismissTo({ pathname: "/productos", params: { eliminado: name } });
          }}
        />
      ) : null}
    </ScrollView>
  );
}

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <View style={styles.detail} accessible accessibilityLabel={`${label}: ${value}`}>
      <AppText variant="caption">{label}</AppText>
      <AppText variant="bodyStrong" style={styles.detailValue}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  more: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  pressed: { opacity: 0.6 },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xl * 2 },
  photo: {
    height: 200,
    borderRadius: theme.radius.card,
    backgroundColor: theme.colors.app.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  photoBadge: {
    position: "absolute",
    right: theme.space.sm,
    bottom: theme.space.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: theme.space.md,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(15, 23, 42, 0.72)",
  },
  titleBlock: { gap: theme.space.sm },
  priceRow: { flexDirection: "row", alignItems: "baseline", gap: theme.space.sm },
  money: { fontVariant: ["tabular-nums"] },
  strike: { textDecorationLine: "line-through" },
  actions: { flexDirection: "row", gap: theme.space.sm },
  section: { gap: theme.space.md },
  line: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  right: { alignItems: "flex-end" },
  detail: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: theme.space.lg,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.app.border,
  },
  detailValue: { flexShrink: 1, textAlign: "right" },
});
