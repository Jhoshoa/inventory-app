import { branchTodayText, branchUsageText, canAddBranch, type Branch } from "@inventory/core/team/branches";
import { useRouter } from "expo-router";
import { Plus } from "lucide-react-native";
import { useState } from "react";
import { Alert } from "react-native";
import { useBranchActive, useBranchList } from "@/data/queries/team";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, useCanSave } from "@/features/store-settings/common";
import { useStoreFormat } from "@/lib/format";
import { AppText, Badge, Banner, Button, Card, EmptyState, ListRow, theme } from "@/ui";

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
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  if (list.isPending) return <SettingsLoading />;
  if (!list.data) return <EmptyState title="No se pudieron cargar las sucursales" body={list.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void list.refetch()} />;
  const data = list.data;
  const canAdd = canSave && canAddBranch(data);

  function menu(branch: Branch) {
    Alert.alert(branch.name, branchTodayText(branch, fmt.formatCurrency) || undefined, [
      { text: "Editar", onPress: () => router.push({ pathname: "/ajustes/sucursales/[id]", params: { id: branch.id } }) },
      ...(branch.is_primary
        ? []
        : [
            {
              text: branch.is_active ? "Desactivar" : "Activar",
              style: branch.is_active ? ("destructive" as const) : ("default" as const),
              onPress: () =>
                toggle.mutate(
                  { id: branch.id, active: !branch.is_active },
                  {
                    onSuccess: () => setMessage({ ok: true, text: branch.is_active ? "Sucursal desactivada" : "Sucursal activada" }),
                    onError: (error) => setMessage({ ok: false, text: error.message }),
                  },
                ),
            },
          ]),
      { text: "Cancelar", style: "cancel" as const },
    ]);
  }

  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      {message ? <Banner variant={message.ok ? "success" : "danger"}>{message.text}</Banner> : null}
      {!data.multi_branch.active ? (
        <Banner variant="info">Tu plan no incluye varias sucursales. Puedes editar la que tienes.</Banner>
      ) : null}
      <AppText variant="caption" tone="muted" testID="branches-usage">
        {branchUsageText(data)}
      </AppText>
      <Card padded={false}>
        {data.items.map((branch) => (
          <ListRow
            key={branch.id}
            title={branch.name}
            subtitle={branchTodayText(branch, fmt.formatCurrency) || null}
            subtitleLines={2}
            right={branch.is_primary && branch.name.trim().toLowerCase() !== "principal" ? <Badge label="Principal" tone="brand" /> : !branch.is_active ? <Badge label="Desactivada" tone="warning" /> : undefined}
            onPress={canSave && data.can_manage ? () => menu(branch) : undefined}
            testID={`branch-${branch.id}`}
          />
        ))}
      </Card>
      {data.multi_branch.active ? (
        <Button
          title="Agregar sucursal"
          variant="secondary"
          icon={<Plus size={18} color={theme.colors.brand[600]} />}
          disabled={!canAdd}
          onPress={() => router.push("/ajustes/sucursales/nueva")}
          testID="branches-add"
        />
      ) : null}
      {data.multi_branch.active && !canAddBranch(data) && data.can_manage ? (
        <AppText variant="caption" tone="muted">
          Llegaste al límite de sucursales de tu plan.
        </AppText>
      ) : null}
    </SettingsScroll>
  );
}
