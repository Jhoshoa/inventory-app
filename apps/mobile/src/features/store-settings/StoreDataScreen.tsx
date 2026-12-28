import { validateStoreForm } from "@inventory/core/settings";
import type { StoreResponse } from "@inventory/core/settings";
import { useState } from "react";
import { useStore, useUpdateStore } from "@/data/queries/store";
import { Banner, Button, Card, EmptyState, TextField } from "@/ui";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "./common";

/** Datos de la tienda: nombre, dirección y teléfono (como Configuración → Tienda en la web). */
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

export function StoreDataForm({ store }: { store: StoreResponse }) {
  const save = useUpdateStore();
  const canSave = useCanSave();
  const [values, setValues] = useState({ name: store.name, address: store.address ?? "", phone: store.phone ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  function set(key: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setSaved(false);
    if (errors[key]) setErrors((current) => ({ ...current, [key]: "" }));
  }

  function submit() {
    const trimmed = { name: values.name.trim(), address: values.address.trim(), phone: values.phone.trim() };
    const found = validateStoreForm(trimmed);
    setErrors(found);
    if (Object.keys(found).length) return;
    // Dirección y teléfono van siempre (aunque vacíos) para poder borrarlos.
    save.mutate(trimmed, { onSuccess: () => setSaved(true) });
  }

  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      <Card style={settingsStyles.gap}>
        <TextField label="Nombre de la tienda" value={values.name} onChangeText={(v) => set("name", v)} error={errors.name || undefined} maxLength={100} testID="store-name" />
        <TextField label="Dirección (opcional)" value={values.address} onChangeText={(v) => set("address", v)} error={errors.address || undefined} maxLength={255} testID="store-address" />
        <TextField
          label="Teléfono (opcional)"
          value={values.phone}
          onChangeText={(v) => set("phone", v)}
          error={errors.phone || undefined}
          keyboardType="phone-pad"
          hint="Con el código del país, por ejemplo +591 70000000"
          testID="store-phone"
        />
      </Card>
      {save.error ? <Banner variant="danger">{save.error.message}</Banner> : null}
      {saved ? <Banner variant="success">Guardado</Banner> : null}
      <Button title="Guardar" onPress={submit} loading={save.isPending} disabled={!canSave} testID="store-save" />
    </SettingsScroll>
  );
}
