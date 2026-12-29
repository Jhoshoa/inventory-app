import {
  UNIT_SUGGESTIONS,
  automaticCodeHint,
  discountPolicyFromStore,
  discountedPrice,
  duplicateFormValues,
  margin,
  productApiFieldErrors,
  productToFormValues,
  validateProductForm,
  type Product,
  type ProductFormValues,
} from "@inventory/core/products";
import { canAdjustStock } from "@inventory/core/auth";
import { nextSku } from "@inventory/core/catalog/categories";
import { Stack, useRouter } from "expo-router";
import { ScanLine } from "lucide-react-native";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { ApiError } from "@/data/api/errors";
import { useStoreLocations } from "@/data/queries/catalogAdmin";
import {
  useNextGenericSku,
  useProductCategories,
  useProductPhoto,
  useSaveProduct,
  useSetProductLocations,
  useStoreDiscountSettings,
  type PhotoFile,
  type PickedLocation,
  type ProductCategory,
} from "@/data/queries/products";
import { CategoryEditor } from "@/features/catalog-settings/CategoryFormScreen";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { accessLevel } from "@/session/types";
import { useSession } from "@/session/sessionStore";
import { AppText, Banner, Button, Card, Chip, ChipRow, DateField, Sheet, TextField, theme } from "@/ui";
import { CodeScannerModal } from "./CodeScannerModal";
import { LocationPicker, pickedFromProduct, sameLocations } from "./LocationPicker";
import { ProductPhotoField } from "./ProductPhotoField";
import { quantity } from "./stock";

type Errors = Partial<Record<keyof ProductFormValues, string>>;
type DiscountChoice = ProductFormValues["discount_type"];

const QUICK_UNITS = UNIT_SUGGESTIONS.slice(0, 6);

/**
 * Crear (sin `product`) o editar un producto. Necesita conexión: lo guarda el servidor.
 * Con `duplicateOf` ("Duplicar" del detalle) crea uno nuevo con los datos de otro.
 */
export function ProductFormScreen({ product, initialCode, duplicateOf }: { product?: Product; initialCode?: string; duplicateOf?: Product }) {
  const mode = product ? "edit" : "create";
  const router = useRouter();
  const fmt = useStoreFormat();
  const decimals = fmt.locale.currencyDecimals;
  const online = useIsOnline();
  const offline = online === false;
  const save = useSaveProduct();
  const categories = useProductCategories(!offline);
  const genericSku = useNextGenericSku(mode === "create" && !offline);
  const storeSettings = useStoreDiscountSettings(!offline);
  const [values, setValues] = useState<ProductFormValues>(() => {
    if (!product && duplicateOf) return duplicateFormValues(duplicateOf);
    const start = productToFormValues(product);
    return !product && initialCode ? { ...start, qr_code: initialCode.trim() } : start;
  });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  // SKU automático (como la web): con una categoría, la API arma el próximo SKU de su
  // prefijo si el campo va vacío. "Escribir otro" lo deja escribir a mano.
  const [manualSku, setManualSku] = useState(mode === "edit");
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [createdCategory, setCreatedCategory] = useState<ProductCategory | null>(null);
  // "Dónde está": lo elige quien puede mover stock (la API pide ese permiso).
  const user = useSession((state) => state.user);
  const canPlace = canAdjustStock(user?.role) && accessLevel(user) === "full";
  const storeLocations = useStoreLocations();
  const setLocations = useSetProductLocations();
  // Lo que ya está guardado (nada al crear): si lo elegido es distinto, se guarda después.
  const [initialPicked] = useState<PickedLocation[]>(() => pickedFromProduct(product?.locations));
  // Al duplicar se proponen los lugares del original (como la web) y se guardan al crear.
  const [picked, setPicked] = useState<PickedLocation[]>(() => (product ? initialPicked : pickedFromProduct(duplicateOf?.locations)));
  // Foto (como la web): al editar se sube o se quita enseguida; al crear se guarda la elegida
  // y se sube después de crear el producto. Cada subida cambia la versión del producto.
  const photo = useProductPhoto();
  const [photoUri, setPhotoUri] = useState<string | null>(product?.photo_url ?? null);
  const [pendingPhoto, setPendingPhoto] = useState<PhotoFile | null>(null);
  const [photoVersion, setPhotoVersion] = useState<number | undefined>(product?.version);
  const [photoError, setPhotoError] = useState<string | null>(null);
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

  const categoryList = [
    ...(categories.data ?? []),
    ...(createdCategory && !categories.data?.some((category) => category.id === createdCategory.id) ? [createdCategory] : []),
  ];
  const selectedCategory = categoryList.find((category) => category.id === values.category_id);
  // Con categoría sale de su prefijo; sin categoría, del contador de la tienda (PRD000001…), como la web.
  const automaticSku =
    mode === "create" && !manualSku && !values.sku.trim()
      ? selectedCategory
        ? selectedCategory.sku_prefix
          ? nextSku({ sku_prefix: selectedCategory.sku_prefix, next_sku_number: selectedCategory.next_sku_number })
          : null
        : (genericSku.data ?? null)
      : null;

  const gain = margin(values.price, values.cost_price, decimals);
  const withDiscount = discountedPrice(values.price, values.discount_type, values.discount_value, decimals);
  const today = new Date();

  async function pickPhoto(file: PhotoFile) {
    setPhotoError(null);
    if (!product) {
      setPendingPhoto(file);
      setPhotoUri(file.uri);
      return;
    }
    try {
      const saved = await photo.mutateAsync({ productId: product.id, version: photoVersion, photo: file });
      setPhotoVersion(saved.version);
      setPhotoUri(saved.photo_url ?? file.uri);
    } catch (error) {
      setPhotoError(error instanceof ApiError ? error.message : "No se pudo subir la foto. Intenta de nuevo.");
    }
  }

  async function removePhoto() {
    setPhotoError(null);
    if (!product) {
      setPendingPhoto(null);
      setPhotoUri(null);
      return;
    }
    try {
      const saved = await photo.mutateAsync({ productId: product.id, photo: null });
      setPhotoVersion(saved.version);
      setPhotoUri(null);
    } catch (error) {
      setPhotoError(error instanceof ApiError ? error.message : "No se pudo quitar la foto.");
    }
  }

  async function submit() {
    setFormError(null);
    const found = validateProductForm(values, mode, policy, fmt);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFormError("Revisa los campos marcados.");
      return;
    }
    let saved: Product;
    try {
      saved = await save.mutateAsync(
        product
          ? { mode: "edit", productId: product.id, values, currencyDecimals: decimals }
          : { mode: "create", values, currencyDecimals: decimals },
      );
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
      return;
    }

    // "Dónde está" se guarda justo después del producto (como la web). Si falla, el
    // producto ya quedó: se avisa y se puede volver a intentar.
    let locationsFailed = false;
    if (canPlace && !sameLocations(picked, initialPicked)) {
      try {
        await setLocations.mutateAsync({ productId: saved.id, items: picked });
      } catch {
        locationsFailed = true;
      }
    }
    if (product) {
      if (locationsFailed) setFormError("Se guardaron los cambios, pero no los lugares. Vuelve a tocar Guardar.");
      else router.back();
      return;
    }
    // La foto elegida al crear se sube con la versión del producto recién creado.
    let photoFailed = false;
    if (pendingPhoto) {
      try {
        await photo.mutateAsync({ productId: saved.id, version: saved.version, photo: pendingPhoto });
      } catch {
        photoFailed = true;
      }
    }
    router.replace({
      pathname: "/productos/[id]",
      params: { id: saved.id, creado: "1", ...(locationsFailed ? { lugares: "error" } : {}), ...(photoFailed ? { foto: "error" } : {}) },
    });
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen options={{ title: product ? "Editar producto" : duplicateOf ? "Duplicar producto" : "Nuevo producto" }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!product && duplicateOf ? (
          <Banner variant="info" title={`Copiado de ${duplicateOf.name}`}>
            Cambia el nombre. El SKU, el código, el stock y la foto empiezan vacíos.
          </Banner>
        ) : null}
        {offline ? (
          <Banner variant="offline" title="Sin conexión">
            Para guardar el producto necesitas internet. Lo que escribas se queda acá mientras vuelve.
          </Banner>
        ) : null}

        <Card style={styles.section}>
          <ProductPhotoField
            uri={photoUri}
            busy={photo.isPending}
            disabled={offline}
            onPick={(file) => void pickPhoto(file)}
            onRemove={() => void removePhoto()}
          />
          {photoError ? (
            <AppText variant="caption" tone="danger" testID="product-photo-error">
              {photoError}
            </AppText>
          ) : null}
        </Card>

        <Card style={styles.section}>
          <AppText variant="heading">Datos</AppText>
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
          <View style={styles.labelRow}>
            <AppText variant="label" tone="strong">
              Categoría
            </AppText>
            {!offline ? (
              <Pressable onPress={() => setCreatingCategory(true)} accessibilityRole="button" hitSlop={8} testID="product-category-new">
                <AppText variant="bodyStrong" tone="brand">
                  + Nueva
                </AppText>
              </Pressable>
            ) : null}
          </View>
          {categoryList.length > 0 ? (
            <ChipRow radio label="Categoría">
              <Chip radio label="Sin categoría" active={!values.category_id} onPress={() => setValues((v) => ({ ...v, category_id: "", category: "" }))} />
              {categoryList.map((category) => (
                <Chip
                  key={category.id}
                  radio
                  label={category.name}
                  active={values.category_id === category.id}
                  onPress={() => setValues((v) => ({ ...v, category_id: category.id, category: category.name }))}
                  testID={`product-category-${category.id}`}
                />
              ))}
            </ChipRow>
          ) : (
            <AppText variant="caption">{categories.isPending && !offline ? "Cargando categorías…" : "Todavía no hay categorías. Crea la primera con \u201c+ Nueva\u201d."}</AppText>
          )}
          {errors.category_id ? (
            <AppText variant="caption" tone="danger">
              {errors.category_id}
            </AppText>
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
          <View style={styles.codeRow}>
            <TextField
              label="Código de barras (opcional)"
              value={values.qr_code}
              onChangeText={(text) => set("qr_code", text.toUpperCase())}
              error={errors.qr_code}
              autoCapitalize="characters"
              autoCorrect={false}
              containerStyle={styles.flex}
              hint={values.qr_code ? undefined : automaticCodeHint(automaticSku ?? (values.sku.trim() || null))}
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
          {automaticSku ? (
            <View style={styles.autoSku} testID="product-sku-auto">
              <AppText variant="body">
                SKU automático: se generará <AppText variant="bodyStrong">{automaticSku}</AppText> al guardar.
              </AppText>
              <Pressable onPress={() => setManualSku(true)} accessibilityRole="button" hitSlop={8} testID="product-sku-manual">
                <AppText variant="bodyStrong" tone="brand">
                  Escribir otro
                </AppText>
              </Pressable>
            </View>
          ) : (
            <TextField
              label="SKU (opcional)"
              value={values.sku}
              onChangeText={(text) => set("sku", text.toUpperCase())}
              error={errors.sku}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={50}
              hint={mode === "create" && !values.category_id ? "Tu código interno. Si eliges una categoría, se arma solo." : "Tu código interno. Letras, números y guion."}
              testID="product-sku"
            />
          )}
          {automaticSku && errors.sku ? (
            <AppText variant="caption" tone="danger">
              {errors.sku}
            </AppText>
          ) : null}
        </Card>

        <Card style={styles.section}>
          <AppText variant="heading">Precio</AppText>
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
              hint="Puede ser 0. Después lo cambias con Ajustar stock."
              testID="product-stock"
            />
          ) : (
            <AppText variant="body" tone="muted">
              Tienes {quantity(product?.stock ?? 0, product?.unit ?? "unidad")}. El stock se cambia desde el producto con Ajustar stock, así queda en el historial.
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
        </Card>

        {canPlace && !offline ? (
          <Card style={styles.section}>
            <LocationPicker locations={storeLocations.data?.items ?? []} value={picked} onChange={setPicked} loading={storeLocations.isPending} />
          </Card>
        ) : null}

        <Card style={styles.section}>
          <AppText variant="heading">Descuento</AppText>
          {policy && !policy.percentage.allowed && !policy.fixed.allowed && !values.discount_type ? (
            <AppText variant="caption" testID="product-discount-off">
              La tienda no tiene descuentos activados. Se activan en Configuración › Precios y descuentos.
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
          loading={save.isPending || (mode === "create" && photo.isPending)}
          disabled={offline}
          testID="product-save"
        />
      </ScrollView>
      <Sheet
        visible={creatingCategory}
        title="Nueva categoría"
        subtitle="Lo que escribiste en el producto no se pierde."
        onClose={() => setCreatingCategory(false)}
        testID="product-category-sheet"
      >
        {creatingCategory ? (
          <CategoryEditor
            submitLabel="Crear y usar"
            onSaved={(category) => {
              setCreatedCategory(category);
              setValues((v) => ({ ...v, category_id: category.id, category: category.name }));
              setManualSku(mode === "edit");
              setCreatingCategory(false);
            }}
          />
        ) : null}
      </Sheet>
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
  labelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.sm },
  autoSku: {
    gap: theme.space.xs,
    padding: theme.space.md,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.status.infoBorder,
    backgroundColor: theme.colors.status.infoBg,
  },
});
