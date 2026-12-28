import {
  UNIT_SUGGESTIONS,
  automaticCodeHint,
  discountPolicyFromStore,
  discountedPrice,
  margin,
  productApiFieldErrors,
  productToFormValues,
  validateProductForm,
  type Product,
  type ProductFormValues,
} from "@inventory/core/products";
import { Stack, useRouter } from "expo-router";
import { ScanLine } from "lucide-react-native";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { ApiError } from "@/data/api/errors";
import { useProductCategories, useSaveProduct, useStoreDiscountSettings } from "@/data/queries/products";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { AppText, Banner, Button, Card, Chip, ChipRow, DateField, TextField, theme } from "@/ui";
import { CodeScannerModal } from "./CodeScannerModal";
import { quantity } from "./stock";

type Errors = Partial<Record<keyof ProductFormValues, string>>;
type DiscountChoice = ProductFormValues["discount_type"];

const QUICK_UNITS = UNIT_SUGGESTIONS.slice(0, 6);

/** Crear (sin `product`) o editar un producto. Necesita conexión: lo guarda el servidor. */
export function ProductFormScreen({ product, initialCode }: { product?: Product; initialCode?: string }) {
  const mode = product ? "edit" : "create";
  const router = useRouter();
  const fmt = useStoreFormat();
  const decimals = fmt.locale.currencyDecimals;
  const online = useIsOnline();
  const offline = online === false;
  const save = useSaveProduct();
  const categories = useProductCategories(!offline);
  const storeSettings = useStoreDiscountSettings(!offline);
  const [values, setValues] = useState<ProductFormValues>(() => {
    const start = productToFormValues(product);
    return !product && initialCode ? { ...start, qr_code: initialCode.trim() } : start;
  });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  // Política de la tienda: solo se ofrecen los descuentos que permite (la API igual lo revisa).
  // Un descuento que el producto ya tenía se sigue mostrando para poder quitarlo.
  const policy = storeSettings.data ? discountPolicyFromStore(storeSettings.data) : null;
  const discountChoices = (
    [
      ["percentage", "Porcentaje"],
      ["fixed", `Rebaja en ${fmt.currencySymbol}`],
    ] as [Exclude<DiscountChoice, "">, string][]
  ).filter(([type]) => !policy || policy[type].allowed || values.discount_type === type);

  function set<K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  const gain = margin(values.price, values.cost_price, decimals);
  const withDiscount = discountedPrice(values.price, values.discount_type, values.discount_value, decimals);
  const today = new Date();

  async function submit() {
    setFormError(null);
    const found = validateProductForm(values, mode, policy, fmt);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFormError("Revisa los campos marcados.");
      return;
    }
    try {
      const saved = await save.mutateAsync(
        product
          ? { mode: "edit", productId: product.id, values, currencyDecimals: decimals }
          : { mode: "create", values, currencyDecimals: decimals },
      );
      if (product) router.back();
      else router.replace({ pathname: "/productos/[id]", params: { id: saved.id, creado: "1" } });
    } catch (error) {
      if (error instanceof ApiError) {
        const fieldErrors = productApiFieldErrors(error.status, error.message);
        if (Object.keys(fieldErrors).length > 0) {
          setErrors(fieldErrors);
          setFormError("Revisa los campos marcados.");
        } else {
          setFormError(error.message);
        }
      } else {
        setFormError("No se pudo guardar. Intenta de nuevo.");
      }
    }
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen options={{ title: product ? "Editar producto" : "Nuevo producto" }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {offline ? (
          <Banner variant="offline" title="Sin conexión">
            Para guardar el producto necesitas internet. Lo que escribas se queda acá mientras vuelve.
          </Banner>
        ) : null}

        <Card style={styles.section}>
          <TextField
            label="Nombre"
            value={values.name}
            onChangeText={(text) => set("name", text)}
            error={errors.name}
            maxLength={100}
            autoCapitalize="sentences"
            placeholder="Por ejemplo: Arroz Grano de Oro 1 kg"
            testID="product-name"
          />
          <View style={styles.row}>
            <TextField
              label="Precio de venta"
              value={values.price}
              onChangeText={(text) => set("price", text)}
              error={errors.price}
              keyboardType="decimal-pad"
              placeholder={fmt.moneyPlaceholder}
              containerStyle={styles.flex}
              testID="product-price"
            />
            <TextField
              label="Costo (opcional)"
              value={values.cost_price}
              onChangeText={(text) => set("cost_price", text)}
              error={errors.cost_price}
              keyboardType="decimal-pad"
              placeholder={fmt.moneyPlaceholder}
              containerStyle={styles.flex}
              testID="product-cost"
            />
          </View>
          {gain ? (
            <AppText variant="caption" tone={gain.amount < 0 ? "danger" : "success"} testID="product-margin">
              {gain.amount < 0
                ? `Pierdes ${fmt.formatCurrency(Math.abs(gain.amount))} por unidad`
                : `Ganas ${fmt.formatCurrency(gain.amount)} por unidad (${gain.percent}%)`}
            </AppText>
          ) : null}
        </Card>

        <Card style={styles.section}>
          <AppText variant="heading">Stock</AppText>
          {mode === "create" ? (
            <TextField
              label="Cuántas tienes ahora"
              value={values.stock}
              onChangeText={(text) => set("stock", text)}
              error={errors.stock}
              keyboardType="number-pad"
              hint="Puede ser 0. Después lo cambias con Agregar o Descontar."
              testID="product-stock"
            />
          ) : (
            <AppText variant="body" tone="muted">
              Tienes {quantity(product?.stock ?? 0, product?.unit ?? "unidad")}. El stock se cambia desde el producto con Agregar o Descontar, así queda en el historial.
            </AppText>
          )}
          <TextField
            label="Avisarme cuando queden"
            value={values.min_stock}
            onChangeText={(text) => set("min_stock", text)}
            error={errors.min_stock}
            keyboardType="number-pad"
            hint="Con esta cantidad o menos aparece en Poco stock."
            testID="product-min-stock"
          />
          {mode === "create" ? (
            <>
              <DateField
                label="Vence (opcional)"
                value={values.expires_on}
                onChange={(iso) => set("expires_on", iso)}
                display={(iso) => fmt.formatDateLong(`${iso}T12:00:00Z`)}
                placeholder="Sin vencimiento"
                minimumDate={today}
                error={errors.expires_on}
                hint="Si lo pones, estas unidades quedan como un lote y te avisamos antes de que venza."
                testID="product-expires"
              />
              {values.expires_on ? (
                <TextField
                  label="Avisar cuántos días antes"
                  value={values.alert_days}
                  onChangeText={(text) => set("alert_days", text)}
                  error={errors.alert_days}
                  keyboardType="number-pad"
                  placeholder="El de la tienda"
                />
              ) : null}
            </>
          ) : null}
          <AppText variant="label" tone="strong">
            Se vende por
          </AppText>
          <ChipRow radio label="Unidad">
            {QUICK_UNITS.map((unit) => (
              <Chip key={unit} radio label={unit} active={values.unit === unit} onPress={() => set("unit", unit)} />
            ))}
          </ChipRow>
          <TextField label="O escribe otra unidad" value={values.unit} onChangeText={(text) => set("unit", text)} error={errors.unit} maxLength={20} autoCapitalize="none" />
        </Card>

        <Card style={styles.section}>
          <AppText variant="heading">Códigos y categoría</AppText>
          <View style={styles.codeRow}>
            <TextField
              label="Código de barras (opcional)"
              value={values.qr_code}
              onChangeText={(text) => set("qr_code", text.toUpperCase())}
              error={errors.qr_code}
              autoCapitalize="characters"
              autoCorrect={false}
              containerStyle={styles.flex}
              hint={values.qr_code ? undefined : automaticCodeHint(values.sku.trim() || null)}
              testID="product-code"
            />
            <Pressable
              onPress={() => setScanning(true)}
              style={({ pressed }) => [styles.scan, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Leer el código con la cámara"
              testID="product-code-scan"
            >
              <ScanLine size={22} color={theme.colors.text.inverse} />
            </Pressable>
          </View>
          <TextField
            label="SKU (opcional)"
            value={values.sku}
            onChangeText={(text) => set("sku", text.toUpperCase())}
            error={errors.sku}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={50}
            hint="Tu código interno. Letras, números y guion."
            testID="product-sku"
          />
          <AppText variant="label" tone="strong">
            Categoría
          </AppText>
          {categories.data && categories.data.length > 0 ? (
            <ChipRow radio label="Categoría">
              <Chip radio label="Sin categoría" active={!values.category_id} onPress={() => setValues((v) => ({ ...v, category_id: "", category: "" }))} />
              {categories.data.map((category) => (
                <Chip
                  key={category.id}
                  radio
                  label={category.name}
                  active={values.category_id === category.id}
                  onPress={() => setValues((v) => ({ ...v, category_id: category.id, category: category.name }))}
                />
              ))}
            </ChipRow>
          ) : (
            <AppText variant="caption">{categories.isPending && !offline ? "Cargando categorías…" : "Todavía no hay categorías. Se crean en Ajustes › Categorías."}</AppText>
          )}
          {errors.category_id ? (
            <AppText variant="caption" tone="danger">
              {errors.category_id}
            </AppText>
          ) : null}
        </Card>

        <Card style={styles.section}>
          <AppText variant="heading">Descuento</AppText>
          {policy && !policy.percentage.allowed && !policy.fixed.allowed && !values.discount_type ? (
            <AppText variant="caption" testID="product-discount-off">
              La tienda no tiene descuentos activados. Se activan en Ajustes › Precios y descuentos.
            </AppText>
          ) : (
            <ChipRow radio label="Tipo de descuento">
              {([["", "Sin descuento"], ...discountChoices] as [DiscountChoice, string][]).map(([type, label]) => (
                <Chip
                  key={type || "none"}
                  radio
                  label={label}
                  active={values.discount_type === type}
                  onPress={() => setValues((v) => ({ ...v, discount_type: type, ...(type ? {} : { discount_value: "", discount_ends_at: "" }) }))}
                  testID={`product-discount-${type || "none"}`}
                />
              ))}
            </ChipRow>
          )}
          {values.discount_type ? (
            <>
              <TextField
                label={values.discount_type === "percentage" ? "Porcentaje" : "Cuánto rebajas"}
                value={values.discount_value}
                onChangeText={(text) => set("discount_value", text)}
                error={errors.discount_value}
                keyboardType="decimal-pad"
                placeholder={values.discount_type === "percentage" ? "10" : fmt.moneyPlaceholder}
                testID="product-discount-value"
              />
              {withDiscount !== null ? (
                <AppText variant="caption" tone="brand">
                  Se vende a {fmt.formatCurrency(withDiscount)}
                </AppText>
              ) : null}
              <DateField
                label="Hasta (opcional)"
                value={values.discount_ends_at}
                onChange={(iso) => set("discount_ends_at", iso)}
                display={(iso) => fmt.formatDateLong(`${iso}T12:00:00Z`)}
                placeholder="Sin fecha de fin"
                minimumDate={today}
                error={errors.discount_ends_at}
              />
            </>
          ) : null}
        </Card>

        {formError ? (
          <Banner variant="danger" title="No se guardó">
            {formError}
          </Banner>
        ) : null}
        <Button
          title={product ? "Guardar cambios" : "Crear producto"}
          onPress={() => void submit()}
          loading={save.isPending}
          disabled={offline}
          testID="product-save"
        />
        {mode === "create" ? (
          <AppText variant="caption" style={styles.center}>
            La foto se agrega después de crearlo.
          </AppText>
        ) : null}
      </ScrollView>
      <CodeScannerModal
        visible={scanning}
        onClose={() => setScanning(false)}
        onCode={(code) => {
          setScanning(false);
          set("qr_code", code.trim().toUpperCase());
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xl * 2 },
  section: { gap: theme.space.md },
  row: { flexDirection: "row", gap: theme.space.md },
  codeRow: { flexDirection: "row", gap: theme.space.sm, alignItems: "flex-start" },
  scan: {
    marginTop: 26,
    width: theme.controlHeight,
    height: theme.controlHeight,
    borderRadius: theme.radius.control,
    backgroundColor: theme.colors.brand[600],
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.7 },
  center: { textAlign: "center" },
});
