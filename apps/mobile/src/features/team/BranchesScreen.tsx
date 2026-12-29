import { branchTodayText, branchUsageText, canAddBranch, type Branch } from "@inventory/core/team/branches";
import { useRouter } from "expo-router";
import { MapPin, Plus } from "lucide-react-native";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { useBranchActive, useBranchList } from "@/data/queries/team";
import { ReadOnlyNotice, SettingsGate, SettingsIntro, SettingsLoading, SettingsScroll, useCanSave } from "@/features/store-settings/common";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { AppText, Badge, Banner, Button, Card, EmptyState, ListRow, Separator, theme } from "@/ui";

/** Sucursales: ver cómo va cada una hoy, agregar, editar y desactivar (la Principal no se desactiva). */
export function BranchesScreen() {
  return (
    <SettingsGate>
      <Branches />
    </SettingsGate>
  );
}

function Branches() {
  const router = useRouter();
  const list = useBranchList();
  const toggle = useBranchActive();
  const canSave = useCanSave();
  const fmt = useStoreFormat();
  const here = useSession((state) => state.user?.branch_id ?? null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  if (list.isPending) return <SettingsLoading />;
  if (!list.data) return <EmptyState title="No se pudieron cargar las sucursales" body={list.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void list.refetch()} />;
  const data = list.data;
  const canAdd = canSave && canAddBranch(data);

  function setActive(branch: Branch, active: boolean) {
    // Como la web: se confirma antes, con lo que pasa.
    Alert.alert(
      active ? `¿Activar ${branch.name}?` : `¿Desactivar ${branch.name}?`,
      active ? "Vuelve a aparecer para vender, con su stock y su caja." : "Nadie podrá vender ni abrir caja ahí. Sus ventas y reportes se conservan y puedes volver a activarla.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: active ? "Activar" : "Desactivar",
          style: active ? "default" : "destructive",
          onPress: () =>
            toggle.mutate(
              { id: branch.id, active },
              {
                onSuccess: () => setMessage({ ok: true, text: active ? `${branch.name} está activa otra vez` : `${branch.name} quedó desactivada` }),
                onError: (error) => setMessage({ ok: false, text: error.message }),
              },
            ),
        },
      ],
    );
  }

  function menu(branch: Branch) {
    Alert.alert(branch.name, branchTodayText(branch, fmt.formatCurrency) || undefined, [
      { text: "Editar", onPress: () => router.push({ pathname: "/ajustes/sucursales/[id]", params: { id: branch.id } }) },
      ...(branch.is_primary
        ? []
        : branch.is_active
          ? [{ text: "Desactivar", style: "destructive" as const, onPress: () => setActive(branch, false) }]
          : canAddBranch(data)
            ? [{ text: "Activar", onPress: () => setActive(branch, true) }]
            : []),
      { text: "Cancelar", style: "cancel" as const },
    ]);
  }

  const atLimit = data.multi_branch.active && !canAddBranch(data);

  return (
    <SettingsScroll>
      <SettingsIntro>Tus locales: cada uno con su stock, su caja y sus ventas.</SettingsIntro>
      <ReadOnlyNotice />
      {message ? <Banner variant={message.ok ? "success" : "danger"}>{message.text}</Banner> : null}
      <AppText variant="caption" tone="muted" testID="branches-usage">
        {branchUsageText(data)}
      </AppText>
      <Card padded={false}>
        {data.items.map((branch, index) => {
          const tags = [
            branch.is_primary && branch.name.trim().toLowerCase() !== "principal" ? "Principal" : null,
            branch.id === here ? "Estás aquí" : null,
          ].filter(Boolean);
          return (
            <View key={branch.id} style={!branch.is_active && styles.inactive}>
              {index > 0 ? <Separator /> : null}
              <ListRow
                left={<PlaceIcon />}
                title={branch.name}
                subtitle={[branchTodayText(branch, fmt.formatCurrency), branch.address && branch.is_active ? branch.address : null].filter(Boolean).join("\n") || null}
                subtitleLines={2}
                right={
                  tags.length ? (
                    <View style={styles.tags}>
                      {tags.map((tag) => (
                        <Badge key={tag} label={tag!} tone={tag === "Estás aquí" ? "brand" : "neutral"} />
                      ))}
                    </View>
                  ) : undefined
                }
                onPress={canSave && data.can_manage ? () => menu(branch) : undefined}
                testID={`branch-${branch.id}`}
              />
            </View>
          );
        })}
      </Card>
      {canAdd ? (
        <Button title="Agregar sucursal" icon={<Plus size={18} color={theme.colors.text.inverse} />} onPress={() => router.push("/ajustes/sucursales/nueva")} testID="branches-add" />
      ) : null}
      {atLimit && data.multi_branch.limit !== null ? (
        <Card>
          <AppText variant="body" tone="muted" testID="branches-limit">
            Tu plan permite hasta {data.multi_branch.limit} sucursales activas. Para agregar otra, desactiva una o escríbenos para ampliarlo.
          </AppText>
        </Card>
      ) : null}
      {!data.multi_branch.active ? (
        <Card>
          <AppText variant="body" tone="muted" testID="branches-no-plan">
            Tu plan no incluye Multi-sucursal: puedes ver y editar tus sucursales, pero no agregar ni activar otras.
          </AppText>
        </Card>
      ) : null}
    </SettingsScroll>
  );
}

function PlaceIcon() {
  return (
    <View style={styles.icon} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <MapPin size={20} color={theme.colors.brand[700]} />
    </View>
  );
}

const styles = StyleSheet.create({
  inactive: { opacity: 0.7 },
  tags: { gap: 4, alignItems: "flex-end" },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.brand[50] },
});
