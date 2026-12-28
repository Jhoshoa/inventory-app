import type { StoreLocation } from "@inventory/core/catalog/locations";
import { useRouter } from "expo-router";
import { Plus } from "lucide-react-native";
import { useState } from "react";
import { Alert } from "react-native";
import { useDeleteLocation, useStoreLocations } from "@/data/queries/catalogAdmin";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, useCanSave } from "@/features/store-settings/common";
import { Banner, Button, Card, EmptyState, ListRow, theme } from "@/ui";

/** Lugares de la tienda (pasillo, estante, nivel): al vender se ve dónde está cada producto. */
export function LocationsScreen() {
  return (
    <SettingsGate>
      <Locations />
    </SettingsGate>
  );
}

function productsText(count: number) {
  if (count === 0) return "Sin productos";
  return count === 1 ? "1 producto" : `${count} productos`;
}

function Locations() {
  const router = useRouter();
  const list = useStoreLocations();
  const remove = useDeleteLocation();
  const canSave = useCanSave();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  if (list.isPending) return <SettingsLoading />;
  if (!list.data) return <EmptyState title="No se pudieron cargar los lugares" body={list.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void list.refetch()} />;

  function menu(location: StoreLocation) {
    Alert.alert(location.label, productsText(location.product_count), [
      { text: "Editar", onPress: () => router.push({ pathname: "/ajustes/lugares/[id]", params: { id: location.id } }) },
      {
        text: "Eliminar",
        style: "destructive",
        onPress: () =>
          Alert.alert(
            "¿Eliminar el lugar?",
            location.product_count ? `Se quita de ${productsText(location.product_count).toLowerCase()}. Los productos no se borran.` : "No tiene productos.",
            [
              { text: "Cancelar", style: "cancel" },
              {
                text: "Eliminar",
                style: "destructive",
                onPress: () =>
                  remove.mutate(location.id, {
                    onSuccess: () => setMessage({ ok: true, text: "Lugar eliminado" }),
                    onError: (error) => setMessage({ ok: false, text: error.message }),
                  }),
              },
            ],
          ),
      },
      { text: "Cancelar", style: "cancel" },
    ]);
  }

  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      {message ? <Banner variant={message.ok ? "success" : "danger"}>{message.text}</Banner> : null}
      <Button
        title="Agregar lugar"
        icon={<Plus size={18} color={theme.colors.text.inverse} />}
        disabled={!canSave}
        onPress={() => router.push("/ajustes/lugares/nuevo")}
        testID="locations-add"
      />
      {list.data.items.length === 0 ? (
        <EmptyState title="Todavía no hay lugares" body="Anota dónde guardas las cosas (Pasillo 2 · Estante B) y al vender sabrás dónde buscar." />
      ) : (
        <Card padded={false}>
          {list.data.items.map((location) => (
            <ListRow
              key={location.id}
              title={location.label}
              subtitle={productsText(location.product_count)}
              onPress={canSave ? () => menu(location) : undefined}
              testID={`location-${location.id}`}
            />
          ))}
        </Card>
      )}
    </SettingsScroll>
  );
}
