import {
  STOREFRONT_SORTS,
  STOREFRONT_SORT_LABELS,
  STOREFRONT_TEMPLATES,
  WEEKDAYS,
  storefrontServerErrors,
  validateStorefrontForm,
  withStorefrontDefaults,
  type StoreResponse,
  type StorefrontDayHours,
  type StorefrontSettings,
} from "@inventory/core/settings";
import { Image } from "expo-image";
import { Share2 } from "lucide-react-native";
import { useState } from "react";
import { Alert, Linking, Pressable, Share, StyleSheet, View } from "react-native";
import { WEB_URL } from "@/config/env";
import { ApiError } from "@/data/api/errors";
import { useStore, useStoreImage, useUpdateStore, type StoreImageKind } from "@/data/queries/store";
import { pickProductPhoto, type PhotoSource } from "@/features/products/photo";
import { AppText, Banner, Button, Card, Chip, ChipRow, EmptyState, SwitchRow, TextField, theme } from "@/ui";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "./common";
import { FeaturedPicker } from "./FeaturedPicker";

const DEFAULT_DAY: StorefrontDayHours = { is_open: true, opens_at: "08:00", closes_at: "20:00" };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Colores sugeridos (los mismos tonos de las plantillas de la web) y el que ya tenga la tienda. */
const SWATCHES = ["#1F3BFF", "#0F766E", "#DC2626", "#EA580C", "#7C3AED", "#111111"];
const STICKERS = ["#FFE14D", "#FFFFFF", "#FDE68A", "#BBF7D0", "#FBCFE8", "#1E293B"];

export function storefrontUrl(slug: string) {
  return `${WEB_URL}/t/${slug}`;
}

/** Sin horario guardado: lunes a sábado abierto, domingo cerrado, como sugerencia (igual que la web). */
export function initialHours(hours: StorefrontDayHours[] | null): StorefrontDayHours[] {
  if (hours && hours.length === WEEKDAYS.length) return hours;
  return WEEKDAYS.map((_, index) => (index === 6 ? { is_open: false, opens_at: null, closes_at: null } : { ...DEFAULT_DAY }));
}

interface FormState {
  enabled: boolean;
  slug: string;
  colorPrimary: string;
  colorSecondary: string;
  description: string;
  whatsapp: string;
  paymentInstructions: string;
  settings: StorefrontSettings;
  hoursEnabled: boolean;
  hours: StorefrontDayHours[];
}

function fromStore(store: StoreResponse): FormState {
  const settings = withStorefrontDefaults(store.storefront_settings);
  return {
    enabled: store.storefront_enabled,
    slug: store.storefront_slug ?? "",
    colorPrimary: store.storefront_color_primary ?? "",
    colorSecondary: store.storefront_color_secondary ?? "",
    description: store.storefront_description ?? "",
    whatsapp: store.storefront_whatsapp ?? "",
    paymentInstructions: store.storefront_payment_instructions ?? "",
    settings,
    hoursEnabled: !!settings.hours,
    hours: initialHours(settings.hours),
  };
}

const orNull = (value: string | null) => (value && value.trim() ? value.trim() : null);

/** El PATCH /store de la vitrina, igual que el de la web (el link solo si trae algo). */
export function storefrontPatch(form: FormState) {
  const settings: StorefrontSettings = {
    ...form.settings,
    announcement_text: orNull(form.settings.announcement_text),
    address: orNull(form.settings.address),
    maps_url: orNull(form.settings.maps_url),
    facebook: orNull(form.settings.facebook),
    instagram: orNull(form.settings.instagram),
    tiktok: orNull(form.settings.tiktok),
    hours: form.hoursEnabled
      ? form.hours.map((day) => (day.is_open ? { is_open: true, opens_at: orNull(day.opens_at), closes_at: orNull(day.closes_at) } : { is_open: false, opens_at: null, closes_at: null }))
      : null,
  };
  const slug = form.slug.trim().toLowerCase();
  return {
    values: {
      enabled: form.enabled,
      slug,
      colorPrimary: form.colorPrimary.trim(),
      colorSecondary: form.colorSecondary.trim(),
      description: form.description.trim(),
      whatsapp: form.whatsapp.trim(),
      paymentInstructions: form.paymentInstructions.trim(),
      settings,
    },
    body: {
      storefront_enabled: form.enabled,
      ...(slug ? { storefront_slug: slug } : {}),
      storefront_color_primary: form.colorPrimary.trim(),
      storefront_color_secondary: form.colorSecondary.trim(),
      storefront_description: form.description.trim(),
      storefront_whatsapp: form.whatsapp.trim(),
      storefront_payment_instructions: form.paymentInstructions.trim(),
      storefront_settings: settings,
    },
  };
}

/** Vitrina: el catálogo público de la tienda (como Configuración → Vitrina en la web). */
export function StorefrontScreen() {
  return (
    <SettingsGate>
      <Loader />
    </SettingsGate>
  );
}

function Loader() {
  const store = useStore();
  if (store.isPending) return <SettingsLoading />;
  if (!store.data) return <EmptyState title="No se pudo cargar la tienda" body={store.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void store.refetch()} />;
  return <StorefrontForm store={store.data} />;
}

export function StorefrontForm({ store }: { store: StoreResponse }) {
  const save = useUpdateStore();
  const canSave = useCanSave();
  const [form, setForm] = useState<FormState>(() => fromStore(store));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const settings = form.settings;

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }
  function setSetting<K extends keyof StorefrontSettings>(key: K, value: StorefrontSettings[K]) {
    setForm((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
    setSaved(false);
  }
  function setDay(index: number, patch: Partial<StorefrontDayHours>) {
    setForm((current) => ({ ...current, hours: current.hours.map((day, i) => (i === index ? { ...day, ...patch } : day)) }));
    setSaved(false);
  }

  function submit() {
    const { values, body } = storefrontPatch(form);
    const found = validateStorefrontForm(values);
    if (form.hoursEnabled) {
      form.hours.forEach((day, index) => {
        if (day.is_open && !found[`hours.${index}`] && (!TIME_RE.test(day.opens_at ?? "") || !TIME_RE.test(day.closes_at ?? ""))) {
          found[`hours.${index}`] = `${WEEKDAYS[index]}: escribe la hora como 08:30`;
        }
      });
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    save.mutate(body, {
      onSuccess: () => setSaved(true),
      onError: (error) => {
        if (error instanceof ApiError) setErrors(storefrontServerErrors({ detail: error.detail }));
      },
    });
  }

  const slug = form.slug.trim().toLowerCase();
  const live = store.storefront_enabled && !!store.storefront_slug;
  const hasErrors = Object.values(errors).some(Boolean);

  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      <Card style={settingsStyles.gap}>
        <SwitchRow label="Vitrina encendida" hint="Tus clientes ven tus productos y precios, y te piden por WhatsApp" value={form.enabled} onChange={(v) => set("enabled", v)} testID="storefront-enabled" />
        <TextField
          label="Link de tu vitrina"
          value={form.slug}
          onChangeText={(v) => set("slug", v.toLowerCase().replace(/\s+/g, "-"))}
          autoCapitalize="none"
          autoCorrect={false}
          error={errors.slug}
          hint={slug ? storefrontUrl(slug) : "Solo minúsculas, números y guiones. Ej. kiosco-ana"}
          testID="storefront-slug"
        />
        {live ? (
          <View style={styles.actions}>
            <View style={styles.flex}>
              <Button title="Ver vitrina" variant="secondary" onPress={() => void Linking.openURL(storefrontUrl(store.storefront_slug!))} />
            </View>
            <View style={styles.flex}>
              <Button
                title="Compartir"
                variant="secondary"
                icon={<Share2 size={18} color={theme.colors.text.strong} />}
                onPress={() => void Share.share({ message: `Mira mi catálogo: ${storefrontUrl(store.storefront_slug!)}` })}
                testID="storefront-share"
              />
            </View>
          </View>
        ) : null}
      </Card>

      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Cómo se ve</AppText>
        <ChipRow label="Plantilla" radio>
          {STOREFRONT_TEMPLATES.map((template) => (
            <Chip key={template.value} radio label={template.label} active={settings.template === template.value} onPress={() => setSetting("template", template.value)} testID={`storefront-template-${template.value}`} />
          ))}
        </ChipRow>
        <AppText variant="caption">{STOREFRONT_TEMPLATES.find((t) => t.value === settings.template)?.description}</AppText>
        <ColorPicker label="Color principal" value={form.colorPrimary} options={SWATCHES} onChange={(v) => set("colorPrimary", v)} error={errors.colorPrimary} testID="storefront-color-primary" />
        <ColorPicker label="Color de los precios" value={form.colorSecondary} options={STICKERS} onChange={(v) => set("colorSecondary", v)} error={errors.colorSecondary} testID="storefront-color-secondary" />
        <TextField label="Descripción (opcional)" value={form.description} onChangeText={(v) => set("description", v)} maxLength={280} multiline error={errors.description} hint={`${form.description.length}/280`} testID="storefront-description" />
      </Card>

      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Imágenes</AppText>
        <StoreImage kind="storefront-logo" label="Logo" url={store.storefront_logo_url} disabled={!canSave} />
        <StoreImage kind="storefront-banner" label="Portada" url={store.storefront_banner_url} disabled={!canSave} />
        <StoreImage kind="payment-qr" label="QR para pagar" url={store.storefront_payment_qr_url} disabled={!canSave} />
      </Card>

      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Anuncio</AppText>
        <SwitchRow label="Mostrar un anuncio arriba" value={settings.announcement_enabled} onChange={(v) => setSetting("announcement_enabled", v)} testID="storefront-announcement" />
        {settings.announcement_enabled ? (
          <TextField label="Texto del anuncio" value={settings.announcement_text ?? ""} onChangeText={(v) => setSetting("announcement_text", v)} maxLength={140} error={errors.announcementText} placeholder="Ej. Hoy 2x1 en gaseosas" testID="storefront-announcement-text" />
        ) : null}
      </Card>

      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Pedidos y pago</AppText>
        <TextField label="WhatsApp para pedidos" value={form.whatsapp} onChangeText={(v) => set("whatsapp", v)} keyboardType="phone-pad" error={errors.whatsapp} hint="Con el código del país, por ejemplo +591 70000000" testID="storefront-whatsapp" />
        <SwitchRow label="Retiro en la tienda" value={settings.pickup_enabled} onChange={(v) => setSetting("pickup_enabled", v)} />
        <SwitchRow label="Envío a domicilio" value={settings.delivery_enabled} onChange={(v) => setSetting("delivery_enabled", v)} />
        <TextField label="Cómo pagar (opcional)" value={form.paymentInstructions} onChangeText={(v) => set("paymentInstructions", v)} maxLength={280} multiline error={errors.paymentInstructions} placeholder="Ej. QR o efectivo al recoger" testID="storefront-payment" />
        <SwitchRow label="Mostrar cómo pagar" value={settings.show_payment} onChange={(v) => setSetting("show_payment", v)} />
      </Card>

      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Dónde estás</AppText>
        <TextField label="Dirección (opcional)" value={settings.address ?? ""} onChangeText={(v) => setSetting("address", v)} maxLength={200} error={errors.address} testID="storefront-address" />
        <TextField label="Link de Google Maps (opcional)" value={settings.maps_url ?? ""} onChangeText={(v) => setSetting("maps_url", v)} autoCapitalize="none" error={errors.mapsUrl} hint="En Google Maps: tu negocio → Compartir → Copiar link" testID="storefront-maps" />
        <TextField label="Facebook (opcional)" value={settings.facebook ?? ""} onChangeText={(v) => setSetting("facebook", v)} autoCapitalize="none" error={errors.facebook} placeholder="tu-pagina" />
        <TextField label="Instagram (opcional)" value={settings.instagram ?? ""} onChangeText={(v) => setSetting("instagram", v)} autoCapitalize="none" error={errors.instagram} placeholder="tu_cuenta" />
        <TextField label="TikTok (opcional)" value={settings.tiktok ?? ""} onChangeText={(v) => setSetting("tiktok", v)} autoCapitalize="none" error={errors.tiktok} placeholder="tu_cuenta" />
        <SwitchRow label="Mostrar contacto y redes" value={settings.show_contact} onChange={(v) => setSetting("show_contact", v)} />
      </Card>

      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Horario</AppText>
        <SwitchRow label="Mostrar horario" hint="Tus clientes ven si estás abierto ahora" value={form.hoursEnabled} onChange={(v) => set("hoursEnabled", v)} testID="storefront-hours" />
        {form.hoursEnabled
          ? form.hours.map((day, index) => (
              <View key={WEEKDAYS[index]} style={styles.day}>
                <SwitchRow label={WEEKDAYS[index]} value={day.is_open} onChange={(v) => setDay(index, v ? { ...DEFAULT_DAY, ...(day.opens_at ? { opens_at: day.opens_at, closes_at: day.closes_at } : {}) } : { is_open: false })} testID={`hours-${index}-open`} />
                {day.is_open ? (
                  <View style={styles.actions}>
                    <View style={styles.flex}>
                      <TextField label="Abre" value={day.opens_at ?? ""} onChangeText={(v) => setDay(index, { opens_at: v })} placeholder="08:00" keyboardType="numbers-and-punctuation" maxLength={5} testID={`hours-${index}-opens`} />
                    </View>
                    <View style={styles.flex}>
                      <TextField label="Cierra" value={day.closes_at ?? ""} onChangeText={(v) => setDay(index, { closes_at: v })} placeholder="20:00" keyboardType="numbers-and-punctuation" maxLength={5} testID={`hours-${index}-closes`} />
                    </View>
                  </View>
                ) : null}
                {errors[`hours.${index}`] ? (
                  <AppText variant="caption" tone="danger">
                    {errors[`hours.${index}`]}
                  </AppText>
                ) : null}
              </View>
            ))
          : null}
      </Card>

      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Productos</AppText>
        <AppText variant="label">Orden</AppText>
        <ChipRow label="Orden de los productos" radio>
          {STOREFRONT_SORTS.map((sort) => (
            <Chip key={sort} radio label={STOREFRONT_SORT_LABELS[sort]} active={settings.default_sort === sort} onPress={() => setSetting("default_sort", sort)} />
          ))}
        </ChipRow>
        <SwitchRow label="Ocultar los agotados" value={settings.hide_out_of_stock} onChange={(v) => setSetting("hide_out_of_stock", v)} />
        <SwitchRow
          label='Avisar "Últimas unidades"'
          hint='Si está apagado, solo se muestra "Agotado"'
          value={settings.stock_display === "all"}
          onChange={(v) => setSetting("stock_display", v ? "all" : "out_of_stock")}
        />
        <SwitchRow label="Carrusel de destacados" value={settings.show_featured} onChange={(v) => setSetting("show_featured", v)} />
        {settings.show_featured ? (
          <FeaturedPicker ids={settings.featured_product_ids} onChange={(ids) => setSetting("featured_product_ids", ids)} error={errors.featured} />
        ) : null}
      </Card>

      {hasErrors ? <Banner variant="danger">Revisa los campos marcados.</Banner> : null}
      {save.error && !hasErrors ? <Banner variant="danger">{save.error.message}</Banner> : null}
      {saved ? <Banner variant="success">Catálogo público actualizado</Banner> : null}
      <Button title="Guardar" onPress={submit} loading={save.isPending} disabled={!canSave} testID="storefront-save" />
    </SettingsScroll>
  );
}

function ColorPicker({ label, value, options, onChange, error, testID }: { label: string; value: string; options: string[]; onChange: (value: string) => void; error?: string; testID?: string }) {
  const choices = value && !options.some((c) => c.toLowerCase() === value.toLowerCase()) ? [value, ...options] : options;
  return (
    <View style={settingsStyles.gap}>
      <AppText variant="label" tone="strong">
        {label}
      </AppText>
      <View style={styles.swatches} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {choices.map((color) => {
          const active = value.toLowerCase() === color.toLowerCase();
          return (
            <Pressable
              key={color}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              accessibilityLabel={`Color ${color}`}
              onPress={() => onChange(color)}
              hitSlop={4}
              style={[styles.swatchRing, active && styles.swatchActive]}
              testID={testID ? `${testID}-${color}` : undefined}
            >
              <View style={[styles.swatch, { backgroundColor: color }]} />
            </Pressable>
          );
        })}
      </View>
      <TextField label="Otro color (hex)" value={value} onChangeText={onChange} autoCapitalize="characters" maxLength={7} error={error} placeholder="#2563EB" testID={testID} />
    </View>
  );
}

function StoreImage({ kind, label, url, disabled }: { kind: StoreImageKind; label: string; url: string | null; disabled: boolean }) {
  const upload = useStoreImage();

  async function pick(source: PhotoSource) {
    const result = await pickProductPhoto(source);
    if (result.status === "denied") {
      Alert.alert("Sin permiso", result.canAskAgain ? "Permite el acceso para elegir la imagen." : "Actívalo en los ajustes del teléfono.");
      return;
    }
    if (result.status === "ok") upload.mutate({ kind, photo: result.photo });
  }

  function choose() {
    Alert.alert(label, undefined, [
      { text: "Sacar foto", onPress: () => void pick("camera") },
      { text: "Elegir de la galería", onPress: () => void pick("library") },
      ...(url ? [{ text: "Quitar", style: "destructive" as const, onPress: () => upload.mutate({ kind, photo: null }) }] : []),
      { text: "Cancelar", style: "cancel" as const },
    ]);
  }

  return (
    <View style={styles.image}>
      {url ? <Image source={{ uri: url }} style={styles.thumb} contentFit="cover" accessibilityLabel={label} /> : <View style={[styles.thumb, styles.empty]} />}
      <View style={styles.flex}>
        <AppText variant="bodyStrong">{label}</AppText>
        {upload.error ? (
          <AppText variant="caption" tone="danger">
            {upload.error.message}
          </AppText>
        ) : (
          <AppText variant="caption">{url ? "Toca para cambiar" : "JPG, PNG o WEBP de hasta 5 MB"}</AppText>
        )}
      </View>
      <Button title={url ? "Cambiar" : "Subir"} variant="secondary" onPress={choose} loading={upload.isPending} disabled={disabled} testID={`image-${kind}`} />
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", gap: theme.space.md },
  flex: { flex: 1 },
  day: { gap: theme.space.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.app.border, paddingTop: theme.space.sm },
  swatches: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm },
  swatchRing: { padding: 3, borderRadius: 24, borderWidth: 2, borderColor: "transparent" },
  swatchActive: { borderColor: theme.colors.focus.ring },
  swatch: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: theme.colors.app.borderStrong },
  image: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  thumb: { width: 56, height: 56, borderRadius: theme.radius.control },
  empty: { backgroundColor: theme.colors.app.surfaceMuted, borderWidth: 1, borderColor: theme.colors.app.border },
});
