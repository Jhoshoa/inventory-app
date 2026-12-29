import { receiptText } from "@inventory/core/pos/cart";
import { timezoneText } from "@inventory/core/settings/sections";
import { validateStoreForm } from "@inventory/core/settings";
import type { StoreResponse } from "@inventory/core/settings";
import { useRouter } from "expo-router";
import { ReceiptText, Store } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useStore, useUpdateStore } from "@/data/queries/store";
import { useStoreFormat } from "@/lib/format";
import { AppText, Banner, Button, Card, EmptyState, ListRow, Separator, Sheet, TextField, theme } from "@/ui";
import { ReadOnlyNotice, SettingsGate, SettingsIntro, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "./common";
import { StoreImage } from "./StoreImage";

/**
 * Datos de la tienda (tableros A · Datos de la tienda y P12, como la web): el logo (el mismo del
 * catálogo y del recibo), nombre, dirección, teléfono, la zona horaria (solo para ver: se cambia
 * en País y moneda) y cómo te ven los clientes.
 */
export function StoreDataScreen() {
  return (
    <SettingsGate>
      <StoreDataLoader />
    </SettingsGate>
  );
}

function StoreDataLoader() {
  const store = useStore();
  if (store.isPending) return <SettingsLoading />;
  if (!store.data) return <EmptyState title="No se pudo cargar la tienda" body={store.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void store.refetch()} />;
  return <StoreDataForm store={store.data} />;
}

function initialValues(store: StoreResponse) {
  return { name: store.name, address: store.address ?? "", phone: store.phone ?? "" };
}

export function StoreDataForm({ store }: { store: StoreResponse }) {
  const router = useRouter();
  const fmt = useStoreFormat();
  const save = useUpdateStore();
  const canSave = useCanSave();
  const [saved, setSavedValues] = useState(() => initialValues(store));
  const [values, setValues] = useState(saved);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState(false);
  const [preview, setPreview] = useState(false);
  const dirty = values.name !== saved.name || values.address !== saved.address || values.phone !== saved.phone;

  function set(key: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setNotice(false);
    if (errors[key]) setErrors((current) => ({ ...current, [key]: "" }));
  }

  function submit() {
    const trimmed = { name: values.name.trim(), address: values.address.trim(), phone: values.phone.trim() };
    const found = validateStoreForm(trimmed);
    setErrors(found);
    if (Object.keys(found).length) return;
    // Dirección y teléfono van siempre (aunque vacíos) para poder borrarlos.
    save.mutate(trimmed, {
      onSuccess: (next) => {
        const fresh = initialValues(next);
        setSavedValues(fresh);
        setValues(fresh);
        setNotice(true);
      },
    });
  }

  function discard() {
    setValues(saved);
    setErrors({});
  }

  const scale = fmt.locale.currencyDecimals === 0 ? 100 : 1;
  const sample = receiptText({
    storeName: saved.name,
    when: "Hoy · venta de ejemplo",
    items: [
      { name: "Coca Cola 2l", quantity: 2, amount: 28 * scale },
      { name: "Pan de batalla", quantity: 10, amount: 5 * scale },
    ],
    total: 33 * scale,
    paymentLabel: "Efectivo",
    formatMoney: fmt.formatCurrencyText,
  });

  return (
    <SettingsScroll>
      <SettingsIntro>Nombre, dirección y teléfono salen en el recibo de cada venta.</SettingsIntro>
      <ReadOnlyNotice />

      <Card style={settingsStyles.gap}>
        <View>
          <AppText variant="label" tone="body">
            Logo de la tienda
          </AppText>
          <AppText variant="caption">Sale en el recibo y en el catálogo. JPG, PNG o WebP hasta 5 MB.</AppText>
        </View>
        <StoreImage kind="storefront-logo" label="Logo" url={store.storefront_logo_url} disabled={!canSave} />
      </Card>

      <Card style={settingsStyles.gap}>
        <TextField label="Nombre de la tienda" value={values.name} onChangeText={(v) => set("name", v)} error={errors.name || undefined} maxLength={100} testID="store-name" />
        <TextField label="Dirección (opcional)" value={values.address} onChangeText={(v) => set("address", v)} error={errors.address || undefined} maxLength={255} testID="store-address" />
        <TextField
          label="Teléfono (opcional)"
          value={values.phone}
          onChangeText={(v) => set("phone", v)}
          error={errors.phone || undefined}
          keyboardType="phone-pad"
          hint="Sale en el recibo de cada venta. Con el código del país, por ejemplo +591 70000000."
          testID="store-phone"
        />
        <TextField
          label="Zona horaria"
          value={timezoneText(fmt.locale.timezone)}
          editable={false}
          hint="Marca cuándo empieza el día para ventas, cierres y vencimientos. Se cambia en País y moneda."
          testID="store-timezone"
        />
      </Card>

      {save.error ? <Banner variant="danger">{save.error.message}</Banner> : null}
      {notice ? <Banner variant="success">Guardado</Banner> : null}
      {dirty ? (
        <View style={styles.unsaved} testID="store-unsaved">
          <AppText variant="caption" style={styles.flex}>
            Cambios sin guardar
          </AppText>
          <Button title="Descartar" variant="secondary" onPress={discard} disabled={save.isPending} testID="store-discard" />
          <Button title="Guardar" onPress={submit} loading={save.isPending} disabled={!canSave} testID="store-save" />
        </View>
      ) : null}

      <View style={styles.group}>
        <AppText variant="heading">Cómo te ven los clientes</AppText>
        <Card padded={false}>
          <ListRow
            left={<ReceiptText size={20} color={theme.colors.text.muted} />}
            title="Recibo de venta"
            subtitle="Ver cómo lo recibe el cliente"
            onPress={() => setPreview(true)}
            testID="store-receipt-preview"
          />
          <Separator />
          <ListRow
            left={<Store size={20} color={theme.colors.text.muted} />}
            title="Catálogo público"
            subtitle="Colores, WhatsApp y horario"
            onPress={() => router.push("/ajustes/vitrina")}
            testID="store-storefront"
          />
        </Card>
      </View>

      <Sheet visible={preview} title="Así lo recibe el cliente" subtitle="Ejemplo con los datos guardados de la tienda." onClose={() => setPreview(false)} testID="store-receipt-sheet">
        <Card>
          <AppText variant="body" selectable testID="store-receipt-text">
            {sample}
          </AppText>
        </Card>
        <Button title="Cerrar" variant="secondary" onPress={() => setPreview(false)} />
      </Sheet>
    </SettingsScroll>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  group: { gap: theme.space.sm },
  unsaved: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
});
