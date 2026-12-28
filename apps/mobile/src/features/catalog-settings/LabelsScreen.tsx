import {
  LABEL_SIZE_OPTIONS,
  MAX_LABELS_PER_PRODUCT,
  MAX_LABELS_TOTAL,
  PAGE_SIZE_OPTIONS,
  calculateLabelDimensions,
  labelPrice,
  sheetCount,
  type LabelItem,
  type LabelPageSize,
  type LabelSizePreset,
  type ProductLabelSettings,
} from "@inventory/core/catalog/labels";
import { Printer, Share2, X } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import type { CatalogProduct } from "@/data/db/catalogRepository";
import { openCatalog } from "@/data/db/database";
import { canManageProducts } from "@inventory/core/auth";
import { SettingsScroll, settingsStyles } from "@/features/store-settings/common";
import { useStoreFormat } from "@/lib/format";
import { sessionScope, useSession } from "@/session/sessionStore";
import { AppText, Banner, Button, Card, Chip, ChipRow, EmptyState, ListRow, QuantityStepper, SwitchRow, theme } from "@/ui";
import { loadLabelSettings, printLabels, saveLabelSettings, shareLabelsPdf } from "./labelPrint";

interface Picked {
  product: CatalogProduct;
  quantity: number;
}

const PAGE_SHORT: Record<LabelPageSize, string> = { Letter: "Carta", A4: "A4" };

const FIELDS: { key: keyof Pick<ProductLabelSettings, "showName" | "showCode" | "showSku" | "showCategory" | "showPrice">; label: string }[] = [
  { key: "showName", label: "Nombre" },
  { key: "showCode", label: "Código" },
  { key: "showSku", label: "SKU" },
  { key: "showCategory", label: "Categoría" },
  { key: "showPrice", label: "Precio" },
];

/** Etiquetas con QR para los productos: se eligen del catálogo del teléfono y se imprimen o comparten en PDF. */
export function LabelsScreen({ productId }: { productId?: string }) {
  // Como en la web, solo el dueño. No necesita internet: usa el catálogo del teléfono.
  const role = useSession((state) => state.user?.role);
  if (!canManageProducts(role)) return <EmptyState title="Solo el dueño" body="Las etiquetas las imprime el dueño de la tienda." />;
  return <Labels productId={productId} />;
}

/** Lo que va en cada etiqueta, repetido según la cantidad. */
export function labelItems(picked: Picked[], price: (value: string) => string): LabelItem[] {
  return picked.flatMap(({ product, quantity }) =>
    Array.from({ length: quantity }, () => ({ name: product.name, code: product.qrCode ?? "", sku: product.sku, category: product.category, price: price(product.price) })),
  );
}

function Labels({ productId }: { productId?: string }) {
  const fmt = useStoreFormat();
  const [settings, setSettings] = useState<ProductLabelSettings>(loadLabelSettings);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CatalogProduct[]>([]);
  const [busy, setBusy] = useState<"print" | "share" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // Desde el detalle de un producto, ya viene elegido.
  useEffect(() => {
    if (!productId) return;
    let alive = true;
    void (async () => {
      const scope = sessionScope(useSession.getState().user);
      if (!scope) return;
      const product = await (await openCatalog(scope)).getById(productId);
      if (alive && product?.qrCode) setPicked([{ product, quantity: 1 }]);
    })();
    return () => {
      alive = false;
    };
  }, [productId]);

  useEffect(() => {
    if (!query.trim()) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const scope = sessionScope(useSession.getState().user);
      if (!scope) return;
      const rows = await (await openCatalog(scope)).search({ query, limit: 20 });
      if (alive) setResults(rows);
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);

  const dimensions = useMemo(() => calculateLabelDimensions(settings), [settings]);
  const total = picked.reduce((sum, item) => sum + item.quantity, 0);
  const sheets = sheetCount(total, dimensions.labelsPerPage);
  const pickedIds = new Set(picked.map((item) => item.product.id));
  const shown = query.trim() ? results.filter((row) => !pickedIds.has(row.id)) : [];

  function update(patch: Partial<ProductLabelSettings>) {
    setSettings((current) => {
      const next = { ...current, ...patch };
      saveLabelSettings(next);
      return next;
    });
  }

  function add(product: CatalogProduct) {
    setPicked((current) => [...current, { product, quantity: 1 }]);
    setQuery("");
    setResults([]);
  }

  async function run(kind: "print" | "share") {
    setBusy(kind);
    setFailure(null);
    try {
      const items = labelItems(picked, (price) => labelPrice(price, fmt));
      if (kind === "print") await printLabels(items, settings);
      else await shareLabelsPdf(items, settings);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "No se pudieron armar las etiquetas.");
    } finally {
      setBusy(null);
    }
  }

  const tooMany = total > MAX_LABELS_TOTAL;
  return (
    <SettingsScroll>
      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Productos</AppText>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Buscar por nombre, SKU o código"
          placeholderTextColor={theme.colors.text.muted}
          style={styles.search}
          accessibilityLabel="Buscar producto"
          testID="labels-search"
        />
        {shown.map((product) => (
          <ListRow
            key={product.id}
            title={product.name}
            subtitle={product.qrCode ? `Cod: ${product.qrCode}` : "Sin código: agrégale uno para su etiqueta"}
            onPress={product.qrCode ? () => add(product) : undefined}
            testID={`labels-result-${product.id}`}
          />
        ))}
        {picked.map((item) => (
          <View key={item.product.id} style={styles.picked}>
            <View style={styles.flex}>
              <AppText variant="bodyStrong" numberOfLines={1}>
                {item.product.name}
              </AppText>
              <AppText variant="caption">{labelPrice(item.product.price, fmt)}</AppText>
            </View>
            <QuantityStepper
              value={item.quantity}
              min={1}
              max={MAX_LABELS_PER_PRODUCT}
              onChange={(quantity) => setPicked((current) => current.map((row) => (row.product.id === item.product.id ? { ...row, quantity } : row)))}
              name={item.product.name}
              testID={`labels-qty-${item.product.id}`}
            />
            <Pressable
              onPress={() => setPicked((current) => current.filter((row) => row.product.id !== item.product.id))}
              accessibilityRole="button"
              accessibilityLabel={`Quitar ${item.product.name}`}
              hitSlop={8}
              testID={`labels-remove-${item.product.id}`}
            >
              <X size={20} color={theme.colors.text.muted} />
            </Pressable>
          </View>
        ))}
        {picked.length === 0 && !query ? (
          <AppText variant="caption" tone="muted">
            Busca y toca los productos que quieres etiquetar.
          </AppText>
        ) : null}
      </Card>

      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Hoja y etiqueta</AppText>
        <ChipRow radio label="Papel">
          {(Object.keys(PAGE_SIZE_OPTIONS) as LabelPageSize[]).map((size) => (
            <Chip key={size} radio label={PAGE_SHORT[size]} active={settings.pageSize === size} onPress={() => update({ pageSize: size })} testID={`labels-page-${size}`} />
          ))}
        </ChipRow>
        <ChipRow radio label="Tamaño de la etiqueta">
          {(Object.keys(LABEL_SIZE_OPTIONS) as LabelSizePreset[]).map((size) => (
            <Chip key={size} radio label={LABEL_SIZE_OPTIONS[size].label} active={settings.labelSize === size} onPress={() => update({ labelSize: size })} testID={`labels-size-${size}`} />
          ))}
        </ChipRow>
        <AppText variant="caption" tone="muted" testID="labels-per-page">
          Entran {dimensions.labelsPerPage} por hoja ({dimensions.columns} × {dimensions.rows}).
        </AppText>
        {FIELDS.map((field) => (
          <SwitchRow key={field.key} label={field.label} value={settings[field.key]} onChange={(on) => update({ [field.key]: on })} testID={`labels-${field.key}`} />
        ))}
      </Card>

      <AppText variant="bodyStrong" testID="labels-summary">
        {total === 0 ? "Sin etiquetas todavía" : `${total === 1 ? "1 etiqueta" : `${total} etiquetas`} · ${sheets === 1 ? "1 hoja" : `${sheets} hojas`}`}
      </AppText>
      {failure ? <Banner variant="danger">{failure}</Banner> : null}
      {tooMany ? <Banner variant="warning">Hasta {MAX_LABELS_TOTAL} etiquetas por vez. Imprime en partes.</Banner> : null}
      <Button
        title="Imprimir"
        icon={<Printer size={18} color={theme.colors.text.inverse} />}
        disabled={total === 0 || tooMany || busy !== null}
        loading={busy === "print"}
        onPress={() => void run("print")}
        testID="labels-print"
      />
      <Button
        title="Compartir PDF"
        variant="secondary"
        icon={<Share2 size={18} color={theme.colors.brand[600]} />}
        disabled={total === 0 || tooMany || busy !== null}
        loading={busy === "share"}
        onPress={() => void run("share")}
        testID="labels-share"
      />
    </SettingsScroll>
  );
}

const styles = StyleSheet.create({
  search: {
    minHeight: theme.controlHeight,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    fontFamily: theme.fonts.regular,
    fontSize: 16,
    color: theme.colors.text.strong,
  },
  picked: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
  flex: { flex: 1, minWidth: 0 },
});
