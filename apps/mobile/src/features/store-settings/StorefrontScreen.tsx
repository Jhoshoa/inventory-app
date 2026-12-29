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
import { CATALOG_PARTS, partForError, type CatalogPart } from "@inventory/core/settings/catalogParts";
import { formatPhone } from "@inventory/core/format";
import { ChevronLeft, ChevronRight, ExternalLink, Share2 } from "lucide-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { BackHandler, Linking, Pressable, Share, StyleSheet, View } from "react-native";
import { WEB_URL } from "@/config/env";
import { ApiError } from "@/data/api/errors";
import { useStore, useUpdateStore } from "@/data/queries/store";
import { AppText, Banner, Button, Card, Chip, ChipRow, EmptyState, ListRow, Separator, SwitchRow, TextField, theme } from "@/ui";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "./common";
import { FeaturedPicker } from "./FeaturedPicker";
import { StoreImage } from "./StoreImage";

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

/** Catálogo público de la tienda (como Configuración → Catálogo público en la web). */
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
  const [part, setPart] = useState<CatalogPart | null>(null);
  const settings = form.settings;

  // En una parte, el "atrás" de Android vuelve a la lista de partes (no sale de la pantalla).
  useEffect(() => {
    if (part === null) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setPart(null);
      return true;
    });
    return () => sub.remove();
  }, [part]);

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
    if (Object.keys(found).length) {
      // Como la web: abre la parte del primer error.
      setPart((current) => partForError(Object.keys(found)) ?? current);
      return;
    }
    save.mutate(body, {
      onSuccess: () => setSaved(true),
      onError: (error) => {
        if (!(error instanceof ApiError)) return;
        const server = storefrontServerErrors({ detail: error.detail });
        setErrors(server);
        const where = partForError(Object.keys(server));
        if (where) setPart(where);
      },
    });
  }

  const slug = form.slug.trim().toLowerCase();
  const live = store.storefront_enabled && !!store.storefront_slug;
  const hasErrors = Object.values(errors).some(Boolean);
  const summaries = catalogSummaries(form, store);

  const saveBar = (
    <>
      {hasErrors ? <Banner variant="danger">Revisa los campos marcados.</Banner> : null}
      {save.error && !hasErrors ? <Banner variant="danger">{save.error.message}</Banner> : null}
      {saved ? <Banner variant="success">Catálogo público actualizado</Banner> : null}
      <Button title="Guardar" onPress={submit} loading={save.isPending} disabled={!canSave} testID="storefront-save" />
    </>
  );

  const linkActions = live ? (
    <View style={styles.actions}>
      <View style={styles.flex}>
        <Button
          title="Abrir"
          variant="secondary"
          icon={<ExternalLink size={18} color={theme.colors.text.strong} />}
          onPress={() => void Linking.openURL(storefrontUrl(store.storefront_slug!))}
          testID="storefront-open"
        />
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
  ) : null;

  // El celular de la web: primero el estado y la lista de partes con su resumen; cada parte en su vista.
  if (part === null) {
    return (
      <SettingsScroll key="home">
        <ReadOnlyNotice />
        <Card style={settingsStyles.gap} testID="storefront-status">
          <SwitchRow
            label={form.enabled ? "Catálogo encendido" : "Catálogo apagado"}
            hint={form.enabled ? "Cualquiera con el link lo puede ver" : "Enciéndelo para compartir tu link"}
            value={form.enabled}
            onChange={(v) => set("enabled", v)}
            testID="storefront-enabled"
          />
          <Pressable accessibilityRole="button" accessibilityLabel="Cambiar el link" onPress={() => setPart("estado")} style={styles.linkRow} testID="storefront-link-row">
            <AppText variant="body" numberOfLines={1} style={styles.linkText}>
              /t/{slug || "elige-tu-link"}
            </AppText>
            <ChevronRight size={16} color={theme.colors.text.muted} />
          </Pressable>
          {linkActions}
        </Card>
        <Card padded={false}>
          {CATALOG_PARTS.filter((item) => item.key !== "estado").map((item, index) => (
            <View key={item.key}>
              {index > 0 ? <Separator /> : null}
              <ListRow title={item.label} subtitle={summaries[item.key]} onPress={() => setPart(item.key)} testID={`storefront-part-${item.key}`} />
            </View>
          ))}
        </Card>
        {saveBar}
      </SettingsScroll>
    );
  }

  return (
    // Una vista nueva por parte: empieza arriba.
    <SettingsScroll key={part}>
      <Pressable accessibilityRole="button" onPress={() => setPart(null)} hitSlop={8} style={styles.back} testID="storefront-back">
        <ChevronLeft size={16} color={theme.colors.text.muted} />
        <AppText variant="label">Catálogo público</AppText>
      </Pressable>
      <ReadOnlyNotice />

      {part === "estado" ? (
        <PartCard title="Estado y link" description="Tu catálogo es una página pública: cualquiera con el link la puede ver.">
          <SwitchRow
            label="Catálogo encendido"
            hint="Si lo apagas, el link deja de funcionar hasta que lo vuelvas a encender."
            value={form.enabled}
            onChange={(v) => set("enabled", v)}
            testID="storefront-enabled"
          />
          <TextField
            label="Link del catálogo"
            value={form.slug}
            onChangeText={(v) => set("slug", v.toLowerCase().replace(/\s+/g, "-"))}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={60}
            error={errors.slug}
            hint={slug ? storefrontUrl(slug) : "Solo minúsculas, números y guiones. Ej. mi-tienda"}
            placeholder="mi-tienda"
            testID="storefront-slug"
          />
          {linkActions}
        </PartCard>
      ) : null}

      {part === "plantilla" ? (
        <PartCard title="Plantilla" description="El diseño de tu catálogo. Puedes cambiarlo cuando quieras.">
          <ChipRow label="Plantilla del catálogo" radio>
            {STOREFRONT_TEMPLATES.map((template) => (
              <Chip key={template.value} radio label={template.label} active={settings.template === template.value} onPress={() => setSetting("template", template.value)} testID={`storefront-template-${template.value}`} />
            ))}
          </ChipRow>
          <AppText variant="caption">{STOREFRONT_TEMPLATES.find((t) => t.value === settings.template)?.description}</AppText>
        </PartCard>
      ) : null}

      {part === "identidad" ? (
        <PartCard title="Identidad" description="Cómo se ve tu tienda arriba del catálogo.">
          <StoreImage kind="storefront-logo" label="Logo" url={store.storefront_logo_url} disabled={!canSave} />
          <StoreImage kind="storefront-banner" label="Portada" url={store.storefront_banner_url} disabled={!canSave} />
          <AppText variant="caption">Sin logo mostramos las iniciales de tu tienda.</AppText>
          <ColorPicker label="Color principal" value={form.colorPrimary} options={SWATCHES} onChange={(v) => set("colorPrimary", v)} error={errors.colorPrimary} placeholder="#2563EB" testID="storefront-color-primary" />
          <ColorPicker label="Color de acento" value={form.colorSecondary} options={STICKERS} onChange={(v) => set("colorSecondary", v)} error={errors.colorSecondary} placeholder="#FFE14D" testID="storefront-color-secondary" />
          <AppText variant="caption">
            El principal pinta el encabezado; el de acento, los precios y botones. Si los dejas vacíos usamos los de la plantilla. El texto encima se pone blanco o negro solo, para que siempre se lea.
          </AppText>
          <TextField
            label="Descripción"
            value={form.description}
            onChangeText={(v) => set("description", v)}
            maxLength={280}
            multiline
            error={errors.description}
            hint={`${form.description.length}/280`}
            placeholder="Abarrotes, lácteos y bebidas en Miraflores. Pide por WhatsApp y recoge en 15 minutos."
            testID="storefront-description"
          />
        </PartCard>
      ) : null}

      {part === "secciones" ? (
        <>
          <PartCard title="Secciones" description="Qué partes del catálogo ven tus clientes. Los productos siempre se muestran.">
            <SwitchRow label="Destacados" hint="Los productos destacados del encabezado (Vitrina)." value={settings.show_featured} onChange={(v) => setSetting("show_featured", v)} testID="storefront-show-featured" />
            <SwitchRow label="Cómo pagar" hint="Tu QR e instrucciones de pago." value={settings.show_payment} onChange={(v) => setSetting("show_payment", v)} testID="storefront-show-payment" />
            <SwitchRow label="Contacto y horario" hint="Dirección, mapa, horario y redes." value={settings.show_contact} onChange={(v) => setSetting("show_contact", v)} testID="storefront-show-contact" />
            <SwitchRow label="Cinta de anuncio" hint="Una franja arriba de todo con tu mensaje." value={settings.announcement_enabled} onChange={(v) => setSetting("announcement_enabled", v)} testID="storefront-announcement" />
            {settings.announcement_enabled ? (
              <TextField
                label="Texto de la cinta de anuncio"
                value={settings.announcement_text ?? ""}
                onChangeText={(v) => setSetting("announcement_text", v)}
                maxLength={140}
                error={errors.announcementText}
                placeholder="Envíos gratis los sábados · Paga con QR"
                testID="storefront-announcement-text"
              />
            ) : null}
          </PartCard>
          {settings.show_featured ? (
            <PartCard
              title="Productos destacados"
              description="Elige hasta 10 productos para el encabezado de la Vitrina, en el orden en que quieres mostrarlos. Si no eliges ninguno, mostramos tus productos en oferta."
            >
              <FeaturedPicker ids={settings.featured_product_ids} onChange={(ids) => setSetting("featured_product_ids", ids)} error={errors.featured} />
            </PartCard>
          ) : null}
        </>
      ) : null}

      {part === "productos" ? (
        <PartCard title="Productos" description="Cómo se listan tus productos en el catálogo.">
          <AppText variant="label" tone="strong">
            Avisos de disponibilidad
          </AppText>
          <ChipRow label="Avisos de disponibilidad" radio>
            <Chip radio label={'"Últimas unidades" y "Agotado"'} active={settings.stock_display === "all"} onPress={() => setSetting("stock_display", "all")} testID="storefront-stock-all" />
            <Chip radio label={'Solo "Agotado"'} active={settings.stock_display === "out_of_stock"} onPress={() => setSetting("stock_display", "out_of_stock")} testID="storefront-stock-out" />
          </ChipRow>
          <AppText variant="label" tone="strong">
            Orden inicial
          </AppText>
          <ChipRow label="Orden inicial" radio>
            {STOREFRONT_SORTS.map((sort) => (
              <Chip key={sort} radio label={STOREFRONT_SORT_LABELS[sort]} active={settings.default_sort === sort} onPress={() => setSetting("default_sort", sort)} testID={`storefront-sort-${sort}`} />
            ))}
          </ChipRow>
          <SwitchRow
            label="Ocultar productos agotados"
            hint="No aparecen en el catálogo hasta que vuelvas a tener stock."
            value={settings.hide_out_of_stock}
            onChange={(v) => setSetting("hide_out_of_stock", v)}
            testID="storefront-hide-out"
          />
        </PartCard>
      ) : null}

      {part === "whatsapp" ? (
        <>
          <PartCard title="Pedidos por WhatsApp" description="Adónde te escriben tus clientes y cómo reciben su compra.">
            <TextField
              label="WhatsApp que recibe los pedidos"
              value={form.whatsapp}
              onChangeText={(v) => set("whatsapp", v)}
              keyboardType="phone-pad"
              error={errors.whatsapp}
              hint="Con el código del país, por ejemplo +591 70000000. Los clientes te escriben a este número desde el catálogo."
              testID="storefront-whatsapp"
            />
            <SwitchRow label="Recojo en tienda" value={settings.pickup_enabled} onChange={(v) => setSetting("pickup_enabled", v)} testID="storefront-pickup" />
            <SwitchRow label="Envío a domicilio" value={settings.delivery_enabled} onChange={(v) => setSetting("delivery_enabled", v)} testID="storefront-delivery" />
            <AppText variant="caption">Si ofreces las dos, el cliente elige una al hacer su pedido.</AppText>
          </PartCard>
          <PartCard
            title="Pago con QR (opcional)"
            description="Sube el QR que ya usas para cobrar (AloKe, ZAS, tu banco, lo que sea). Tú confirmas el pago a mano cuando te llegue: no procesamos ningún cobro."
          >
            <StoreImage kind="payment-qr" label="QR para pagar" url={store.storefront_payment_qr_url} disabled={!canSave} />
            <TextField
              label="Instrucciones para el cliente"
              value={form.paymentInstructions}
              onChangeText={(v) => set("paymentInstructions", v)}
              maxLength={280}
              multiline
              error={errors.paymentInstructions}
              placeholder="Paga con QR al confirmar tu pedido. Envía el comprobante por WhatsApp."
              testID="storefront-payment"
            />
          </PartCard>
        </>
      ) : null}

      {part === "contacto" ? (
        <PartCard title="Contacto y horario" description="Para que tus clientes sepan dónde y cuándo encontrarte.">
          <TextField label="Dirección" value={settings.address ?? ""} onChangeText={(v) => setSetting("address", v)} maxLength={200} error={errors.address} placeholder="Calle, número, zona" testID="storefront-address" />
          <TextField
            label="Link de Google Maps"
            value={settings.maps_url ?? ""}
            onChangeText={(v) => setSetting("maps_url", v)}
            autoCapitalize="none"
            error={errors.mapsUrl}
            hint="En Google Maps: tu negocio → Compartir → Copiar link"
            placeholder="https://maps.app.goo.gl/..."
            testID="storefront-maps"
          />
          <SwitchRow label="Mostrar horario de atención" hint="Tus clientes ven si estás abierto ahora" value={form.hoursEnabled} onChange={(v) => set("hoursEnabled", v)} testID="storefront-hours" />
          {form.hoursEnabled
            ? form.hours.map((day, index) => (
                <View key={WEEKDAYS[index]} style={styles.day}>
                  <SwitchRow
                    label={WEEKDAYS[index]}
                    hint={day.is_open ? undefined : "Cerrado"}
                    value={day.is_open}
                    onChange={(v) => setDay(index, v ? { ...DEFAULT_DAY, ...(day.opens_at ? { opens_at: day.opens_at, closes_at: day.closes_at } : {}) } : { is_open: false })}
                    testID={`hours-${index}-open`}
                  />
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
          <TextField label="Facebook" value={settings.facebook ?? ""} onChangeText={(v) => setSetting("facebook", v)} autoCapitalize="none" error={errors.facebook} placeholder="facebook.com/mitienda" testID="storefront-facebook" />
          <TextField label="Instagram" value={settings.instagram ?? ""} onChangeText={(v) => setSetting("instagram", v)} autoCapitalize="none" error={errors.instagram} placeholder="@mitienda" testID="storefront-instagram" />
          <TextField label="TikTok" value={settings.tiktok ?? ""} onChangeText={(v) => setSetting("tiktok", v)} autoCapitalize="none" error={errors.tiktok} placeholder="@mitienda" testID="storefront-tiktok" />
        </PartCard>
      ) : null}

      {saveBar}
    </SettingsScroll>
  );
}

function PartCard({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card style={settingsStyles.gap}>
      <AppText variant="heading" accessibilityRole="header">
        {title}
      </AppText>
      {description ? <AppText variant="caption">{description}</AppText> : null}
      {children}
    </Card>
  );
}

/** El resumen de cada parte en la lista (el mismo de la web en el celular). */
export function catalogSummaries(form: FormState, store: StoreResponse): Record<CatalogPart, string> {
  const settings = form.settings;
  return {
    estado: form.enabled ? "Encendido" : "Apagado",
    plantilla: STOREFRONT_TEMPLATES.find((t) => t.value === settings.template)?.label ?? settings.template,
    identidad: "Logo, portada, colores, descripción",
    secciones:
      [
        settings.announcement_enabled ? "Anuncio" : null,
        settings.show_featured ? `destacados (${settings.featured_product_ids.length})` : null,
        settings.show_contact ? "contacto" : null,
        settings.show_payment ? "pago" : null,
      ]
        .filter(Boolean)
        .join(", ")
        .replace(/^./, (letter) => letter.toUpperCase()) || "Solo los productos",
    productos: [STOREFRONT_SORT_LABELS[settings.default_sort], settings.hide_out_of_stock ? "ocultar agotados" : null].filter(Boolean).join(" · "),
    whatsapp: [
      formatPhone(form.whatsapp || store.phone) || "Sin número",
      [settings.pickup_enabled ? "recojo" : null, settings.delivery_enabled ? "envío" : null].filter(Boolean).join(" y "),
    ]
      .filter(Boolean)
      .join(" · "),
    contacto: "Dirección, mapa, redes, horario",
  };
}

function ColorPicker({
  label,
  value,
  options,
  onChange,
  error,
  placeholder,
  testID,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  testID?: string;
}) {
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
      <TextField label="Otro color (hex)" value={value} onChangeText={onChange} autoCapitalize="characters" maxLength={7} error={error} placeholder={placeholder} testID={testID} />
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
  linkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.sm,
    borderRadius: theme.radius.control,
    backgroundColor: theme.colors.app.surfaceMuted,
    paddingHorizontal: theme.space.md,
    paddingVertical: theme.space.sm,
  },
  linkText: { flex: 1, fontFamily: "monospace" },
  back: { flexDirection: "row", alignItems: "center", gap: 2, alignSelf: "flex-start", minHeight: 36 },
  swatch: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: theme.colors.app.borderStrong },
});
