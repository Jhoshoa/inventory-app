import { LOCATION_KIND_LABEL, MAX_LOCATIONS_PER_PRODUCT, type ProductLocation, type StoreLocation } from "@inventory/core/catalog/locations";
import { X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { PickedLocation } from "@/data/queries/products";
import { LocationEditor } from "@/features/catalog-settings/LocationFormScreen";
import { AppText, Chip, ChipRow, Sheet, theme } from "@/ui";

// Reglas del "Dónde está" de la web (LocationPicker, tablero P02).

/** Agrega un lugar: el primero va como Exhibición y los demás como Depósito. */
export function addLocation(value: PickedLocation[], locationId: string): PickedLocation[] {
  if (!locationId || value.length >= MAX_LOCATIONS_PER_PRODUCT || value.some((item) => item.location_id === locationId)) return value;
  return [...value, { location_id: locationId, kind: value.length === 0 ? "display" : "storage" }];
}

/** Tocar un lugar elegido cambia Exhibición ↔ Depósito. */
export function toggleLocationKind(value: PickedLocation[], locationId: string): PickedLocation[] {
  return value.map((item) => (item.location_id === locationId ? { ...item, kind: item.kind === "display" ? "storage" : "display" } : item));
}

export function removeLocation(value: PickedLocation[], locationId: string): PickedLocation[] {
  return value.filter((item) => item.location_id !== locationId);
}

/** Los lugares que ya tiene el producto, para editarlos. */
export function pickedFromProduct(locations: ProductLocation[] | undefined): PickedLocation[] {
  return (locations ?? []).map((location) => ({ location_id: location.id, kind: location.kind }));
}

/** ¿Cambió lo elegido? (mismo lugar con el mismo tipo, en el mismo orden). */
export function sameLocations(a: PickedLocation[], b: PickedLocation[]): boolean {
  return a.length === b.length && a.every((item, index) => item.location_id === b[index].location_id && item.kind === b[index].kind);
}

/**
 * "Dónde está" en el formulario del producto: elegir hasta 6 lugares de la tienda o crear
 * uno sin salir ("+ Nuevo lugar" lo deja marcado).
 */
export function LocationPicker({
  locations,
  value,
  onChange,
  loading = false,
}: {
  locations: StoreLocation[];
  value: PickedLocation[];
  onChange: (next: PickedLocation[]) => void;
  loading?: boolean;
}) {
  const [creating, setCreating] = useState(false);
  // Un lugar recién creado puede no estar todavía en la lista (se vuelve a pedir).
  const [created, setCreated] = useState<StoreLocation[]>([]);
  const all = [...locations, ...created.filter((extra) => !locations.some((location) => location.id === extra.id))];
  const byId = new Map(all.map((location) => [location.id, location]));
  const available = all.filter((location) => !value.some((item) => item.location_id === location.id));
  const full = value.length >= MAX_LOCATIONS_PER_PRODUCT;

  return (
    <View style={styles.gap}>
      <View style={styles.header}>
        <AppText variant="label" tone="strong">
          Dónde está <AppText variant="caption">(opcional)</AppText>
        </AppText>
        {!full ? (
          <Pressable onPress={() => setCreating(true)} accessibilityRole="button" hitSlop={8} testID="product-location-new">
            <AppText variant="bodyStrong" tone="brand">
              + Nuevo lugar
            </AppText>
          </Pressable>
        ) : null}
      </View>

      {value.length > 0 ? (
        <View style={styles.picked}>
          {value.map((item) => {
            const location = byId.get(item.location_id);
            if (!location) return null;
            const nextKind = item.kind === "display" ? "storage" : "display";
            return (
              <View key={item.location_id} style={styles.pill}>
                <Pressable
                  onPress={() => onChange(toggleLocationKind(value, item.location_id))}
                  accessibilityRole="button"
                  accessibilityLabel={`${location.label}, ${LOCATION_KIND_LABEL[item.kind]}. Cambiar a ${LOCATION_KIND_LABEL[nextKind]}`}
                  style={styles.pillText}
                  testID={`product-location-picked-${location.id}`}
                >
                  <AppText variant="bodyStrong" tone="brand">
                    {location.label} · {LOCATION_KIND_LABEL[item.kind]}
                  </AppText>
                </Pressable>
                <Pressable
                  onPress={() => onChange(removeLocation(value, item.location_id))}
                  accessibilityRole="button"
                  accessibilityLabel={`Quitar ${location.label}`}
                  hitSlop={6}
                  style={styles.remove}
                >
                  <X size={16} color={theme.colors.brand[800]} />
                </Pressable>
              </View>
            );
          })}
          <AppText variant="caption">Toca un lugar para cambiar entre Exhibición y Depósito.</AppText>
        </View>
      ) : null}

      {all.length === 0 ? (
        <AppText variant="caption">{loading ? "Cargando lugares…" : "Todavía no hay lugares. Crea el primero con \u201c+ Nuevo lugar\u201d."}</AppText>
      ) : full ? (
        <AppText variant="caption">Llegaste al máximo de {MAX_LOCATIONS_PER_PRODUCT} lugares.</AppText>
      ) : available.length > 0 ? (
        <>
          <AppText variant="caption">{value.length === 0 ? "Elige uno o más lugares:" : "Agregar otro lugar:"}</AppText>
          <ChipRow label="Lugares de la tienda">
            {available.map((location) => (
              <Chip
                key={location.id}
                label={location.label}
                active={false}
                onPress={() => onChange(addLocation(value, location.id))}
                testID={`product-location-${location.id}`}
              />
            ))}
          </ChipRow>
        </>
      ) : null}

      <Sheet visible={creating} title="Nuevo lugar en la tienda" subtitle="Pasillo, estante, heladera, depósito…" onClose={() => setCreating(false)} testID="product-location-sheet">
        {creating ? (
          <LocationEditor
            submitLabel="Crear y marcar"
            onSaved={(location) => {
              setCreated((current) => [...current, location]);
              onChange(addLocation(value, location.id));
              setCreating(false);
            }}
          />
        ) : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: theme.space.sm },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.sm },
  picked: { gap: theme.space.sm },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    minHeight: 44,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.brand[700],
    backgroundColor: theme.colors.brand[50],
  },
  pillText: { paddingLeft: theme.space.md, paddingRight: theme.space.xs, paddingVertical: theme.space.sm, flexShrink: 1 },
  remove: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
});

