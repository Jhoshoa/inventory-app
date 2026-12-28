import { BRANCH_ADDRESS_MAX, BRANCH_NAME_MAX, BRANCH_PHONE_MAX } from "@inventory/core/team/branches";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useBranchList, useSaveBranch, type BranchFields } from "@/data/queries/team";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "@/features/store-settings/common";
import { Banner, Button, Card, EmptyState, TextField } from "@/ui";

/** Agregar (sin id) o editar una sucursal: nombre, dirección y teléfono. */
export function BranchFormScreen({ branchId }: { branchId?: string }) {
  return (
    <SettingsGate>
      <BranchFormLoader branchId={branchId} />
    </SettingsGate>
  );
}

function BranchFormLoader({ branchId }: { branchId?: string }) {
  const list = useBranchList(!!branchId);
  if (!branchId) return <BranchForm initial={{ name: "", address: "", phone: "" }} />;
  if (list.isPending) return <SettingsLoading />;
  const branch = list.data?.items.find((item) => item.id === branchId);
  if (!branch) return <EmptyState title="No encontramos esa sucursal" body="Vuelve a Sucursales e inténtalo de nuevo." />;
  return <BranchForm branchId={branchId} initial={{ name: branch.name, address: branch.address ?? "", phone: branch.phone ?? "" }} />;
}

function BranchForm({ branchId, initial }: { branchId?: string; initial: BranchFields }) {
  const router = useRouter();
  const save = useSaveBranch();
  const canSave = useCanSave();
  const [values, setValues] = useState(initial);
  const [nameError, setNameError] = useState<string | null>(null);
  const set = (key: keyof BranchFields, value: string) => setValues((current) => ({ ...current, [key]: value }));

  function submit() {
    if (!values.name.trim()) {
      setNameError("Escribe el nombre de la sucursal");
      return;
    }
    setNameError(null);
    save.mutate({ id: branchId, values }, { onSuccess: () => router.back() });
  }

  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      {save.error ? <Banner variant="danger">{save.error.message}</Banner> : null}
      <Card style={settingsStyles.gap}>
        <TextField label="Nombre" value={values.name} onChangeText={(v) => set("name", v)} error={nameError} maxLength={BRANCH_NAME_MAX} placeholder="Ej. Sucursal Centro" testID="branch-name" />
        <TextField label="Dirección (opcional)" value={values.address} onChangeText={(v) => set("address", v)} maxLength={BRANCH_ADDRESS_MAX} testID="branch-address" />
        <TextField label="Teléfono (opcional)" value={values.phone} onChangeText={(v) => set("phone", v)} keyboardType="phone-pad" maxLength={BRANCH_PHONE_MAX} testID="branch-phone" />
      </Card>
      <Button title={branchId ? "Guardar" : "Agregar sucursal"} onPress={submit} loading={save.isPending} disabled={!canSave} testID="branch-save" />
    </SettingsScroll>
  );
}
