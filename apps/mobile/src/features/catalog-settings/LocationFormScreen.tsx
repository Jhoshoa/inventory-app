import { LOCATION_LIMITS, locationConflictField, locationLabel, validateStoreLocation, type StoreLocation, type StoreLocationValues } from "@inventory/core/catalog/locations";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ApiError } from "@/data/api/errors";
import { cleanLocation, useSaveLocation, useStoreLocations } from "@/data/queries/catalogAdmin";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "@/features/store-settings/common";
import { AppText, Banner, Button, Card, EmptyState, TextField } from "@/ui";

/** Agregar (sin id) o editar un lugar: zona, estante y nivel. */
export function LocationFormScreen({ locationId }: { locationId?: string }) {
  return (
    <SettingsGate>
      <LocationLoader locationId={locationId} />
    </SettingsGate>
  );
}

function LocationLoader({ locationId }: { locationId?: string }) {
  const list = useStoreLocations();
  if (!locationId) return <LocationForm initial={{ zone: "", shelf: "", level: "" }} />;
  if (list.isPending) return <SettingsLoading />;
  const location = list.data?.items.find((item) => item.id === locationId);
  if (!location) return <EmptyState title="No encontramos ese lugar" body="Vuelve a Lugares e inténtalo de nuevo." />;
  return <LocationForm locationId={locationId} initial={{ zone: location.zone, shelf: location.shelf ?? "", level: location.level ?? "" }} />;
}

type Errors = Partial<Record<keyof StoreLocationValues, string>>;

function LocationForm({ locationId, initial }: { locationId?: string; initial: StoreLocationValues }) {
  const router = useRouter();
  const canSave = useCanSave();
  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      <LocationEditor
        locationId={locationId}
        initial={initial}
        submitLabel={locationId ? "Guardar" : "Agregar lugar"}
        disabled={!canSave}
        onSaved={() => router.back()}
      />
    </SettingsScroll>
  );
}

/**
 * Zona, estante y nivel, con cómo se ve al vender. Lo usan Ajustes › Lugares y "+ Nuevo
 * lugar" en el formulario del producto (como el LocationPicker de la web).
 */
export function LocationEditor({
  locationId,
  initial = { zone: "", shelf: "", level: "" },
  submitLabel,
  disabled = false,
  onSaved,
}: {
  locationId?: string;
  initial?: StoreLocationValues;
  submitLabel: string;
  disabled?: boolean;
  onSaved: (location: StoreLocation) => void;
}) {
  const save = useSaveLocation();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const set = (key: keyof StoreLocationValues, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const preview = locationLabel(cleanLocation(values));

  function submit() {
    const clean = cleanLocation(values);
    const found = validateStoreLocation(clean);
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length) return;
    save.mutate(
      { id: locationId, values: clean },
      {
        onSuccess: (location) => onSaved(location),
        onError: (error) => {
          const conflict = error instanceof ApiError && error.status === 409 ? locationConflictField(error.message) : {};
          if (Object.keys(conflict).length) setErrors(conflict);
          else setFailure(error.message);
        },
      },
    );
  }

  return (
    <>
      {failure ? <Banner variant="danger">{failure}</Banner> : null}
      <Card style={settingsStyles.gap}>
        <TextField label="Zona" value={values.zone} onChangeText={(v) => set("zone", v)} error={errors.zone} maxLength={LOCATION_LIMITS.zone} placeholder="Ej. Pasillo 2, Heladera, Depósito" testID="location-zone" />
        <TextField label="Estante (opcional)" value={values.shelf} onChangeText={(v) => set("shelf", v)} error={errors.shelf} maxLength={LOCATION_LIMITS.shelf} placeholder="Ej. B" testID="location-shelf" />
        <TextField label="Nivel (opcional)" value={values.level} onChangeText={(v) => set("level", v)} error={errors.level} maxLength={LOCATION_LIMITS.level} placeholder="Ej. 2" testID="location-level" />
        {preview ? (
          <AppText variant="caption" tone="muted" testID="location-preview">
            Al vender se ve: {preview}
          </AppText>
        ) : null}
      </Card>
      <Button title={submitLabel} onPress={submit} loading={save.isPending} disabled={disabled} testID="location-save" />
    </>
  );
}
