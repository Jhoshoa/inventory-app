import { displayName, friendlyUserError } from "@inventory/core/team/users";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useBranchList, useUserBranches, useUsers } from "@/data/queries/team";
import { SettingsGate, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "@/features/store-settings/common";
import { AppText, Banner, Button, Card, Chip, ChipRow, EmptyState } from "@/ui";

/** Dónde trabaja un Encargado o Cajero (PUT /users/{id}/branches; al menos una). */
export function MemberBranchesScreen({ userId }: { userId: string }) {
  return (
    <SettingsGate>
      <MemberBranches userId={userId} />
    </SettingsGate>
  );
}

function MemberBranches({ userId }: { userId: string }) {
  const users = useUsers();
  const branches = useBranchList();
  if (users.isPending || branches.isPending) return <SettingsLoading />;
  const person = users.data?.items.find((user) => user.id === userId);
  if (!person || !branches.data) return <EmptyState title="No encontramos a esa persona" body="Vuelve a Equipo e inténtalo de nuevo." />;
  const active = branches.data.items.filter((branch) => branch.is_active);
  const primary = active.find((branch) => branch.is_primary);
  const initial = person.branch_ids?.length ? person.branch_ids : primary ? [primary.id] : [];
  return <BranchPicker userId={userId} name={displayName(person)} branches={active} initial={initial} />;
}

function BranchPicker({ userId, name, branches, initial }: { userId: string; name: string; branches: { id: string; name: string }[]; initial: string[] }) {
  const router = useRouter();
  const save = useUserBranches();
  const canSave = useCanSave();
  const [picked, setPicked] = useState(initial);
  const toggle = (id: string) => setPicked((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  return (
    <SettingsScroll>
      {save.error ? <Banner variant="danger">{friendlyUserError(save.error.message)}</Banner> : null}
      <Card style={settingsStyles.gap}>
        <AppText variant="heading">¿Dónde trabaja {name}?</AppText>
        <ChipRow label="Sucursales">
          {branches.map((branch) => (
            <Chip key={branch.id} label={branch.name} active={picked.includes(branch.id)} onPress={() => toggle(branch.id)} testID={`member-branch-${branch.id}`} />
          ))}
        </ChipRow>
        <AppText variant="caption" tone="muted">
          Solo ve y vende en las que elijas. Elige al menos una.
        </AppText>
      </Card>
      <Button
        title="Guardar"
        disabled={!canSave || picked.length === 0}
        loading={save.isPending}
        onPress={() => save.mutate({ id: userId, branchIds: picked }, { onSuccess: () => router.back() })}
        testID="member-branches-save"
      />
    </SettingsScroll>
  );
}
