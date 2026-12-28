import { nextSku, type ProductCategory } from "@inventory/core/catalog/categories";
import { useRouter } from "expo-router";
import { Plus } from "lucide-react-native";
import { useState } from "react";
import { Alert } from "react-native";
import { useAllCategories, useDeactivateCategory } from "@/data/queries/catalogAdmin";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, useCanSave } from "@/features/store-settings/common";
import { AppText, Badge, Banner, Button, Card, EmptyState, ListRow, theme } from "@/ui";

/** Categorías: cada una arma el SKU de sus productos (prefijo + número). Se desactivan, no se borran. */
export function CategoriesScreen() {
  return (
    <SettingsGate>
      <Categories />
    </SettingsGate>
  );
}

function Categories() {
  const router = useRouter();
  const list = useAllCategories();
  const deactivate = useDeactivateCategory();
  const canSave = useCanSave();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  if (list.isPending) return <SettingsLoading />;
  if (!list.data) return <EmptyState title="No se pudieron cargar las categorías" body={list.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void list.refetch()} />;
  const items = [...list.data.items].sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name));
  const active = items.filter((category) => category.is_active).length;

  function menu(category: ProductCategory) {
    Alert.alert(category.name, `Próximo SKU: ${nextSku(category)}`, [
      { text: "Editar", onPress: () => router.push({ pathname: "/ajustes/categorias/[id]", params: { id: category.id } }) },
      {
        text: "Desactivar",
        style: "destructive",
        onPress: () =>
          Alert.alert("¿Desactivar la categoría?", "Sus productos la conservan, pero ya no se puede elegir al crear productos. No se puede volver a activar.", [
            { text: "Cancelar", style: "cancel" },
            {
              text: "Desactivar",
              style: "destructive",
              onPress: () =>
                deactivate.mutate(category.id, {
                  onSuccess: () => setMessage({ ok: true, text: "Categoría desactivada" }),
                  onError: (error) => setMessage({ ok: false, text: error.message }),
                }),
            },
          ]),
      },
      { text: "Cancelar", style: "cancel" },
    ]);
  }

  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      {message ? <Banner variant={message.ok ? "success" : "danger"}>{message.text}</Banner> : null}
      <Button
        title="Nueva categoría"
        icon={<Plus size={18} color={theme.colors.text.inverse} />}
        disabled={!canSave}
        onPress={() => router.push("/ajustes/categorias/nueva")}
        testID="categories-add"
      />
      {items.length === 0 ? (
        <EmptyState title="Todavía no hay categorías" body="Agrupa tus productos (Bebidas, Lácteos…) y cada uno recibe su SKU solo." />
      ) : (
        <>
          <AppText variant="caption" tone="muted">
            {active === 1 ? "1 categoría activa" : `${active} categorías activas`}
          </AppText>
          <Card padded={false}>
            {items.map((category) => (
              <ListRow
                key={category.id}
                title={category.name}
                subtitle={category.is_active ? `Prefijo ${category.sku_prefix} · próximo ${nextSku(category)}` : `Prefijo ${category.sku_prefix}`}
                right={category.is_active ? undefined : <Badge label="Desactivada" tone="neutral" />}
                onPress={category.is_active && canSave ? () => menu(category) : undefined}
                testID={`category-${category.id}`}
              />
            ))}
          </Card>
        </>
      )}
    </SettingsScroll>
  );
}
