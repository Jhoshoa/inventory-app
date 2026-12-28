import { ROLE_LABEL, friendlyUserError, validateInviteCashierForm, type UserRoleValue } from "@inventory/core/team/users";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useBranchList, useInvite } from "@/data/queries/team";
import { ReadOnlyNotice, SettingsGate, SettingsScroll, settingsStyles, useCanSave } from "@/features/store-settings/common";
import { AppText, Banner, Button, Card, Chip, ChipRow, TextField } from "@/ui";

const ROLE_HINT: Record<UserRoleValue, string> = {
  cashier: "Vende, abre y cierra la caja. No ve costos ni reportes.",
  manager: "Como el cajero, y además maneja productos y stock de su sucursal.",
  owner: "Puede hacer todo, igual que tú.",
};

/** Invitar: el correo le llega con un link para crear su acceso (o entrar con Google). */
export function InviteScreen() {
  return (
    <SettingsGate>
      <InviteForm />
    </SettingsGate>
  );
}

function InviteForm() {
  const router = useRouter();
  const branches = useBranchList();
  const invite = useInvite();
  const canSave = useCanSave();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRoleValue>("cashier");
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);

  const roles: UserRoleValue[] = branches.data?.manager_role ? ["cashier", "manager", "owner"] : ["cashier", "owner"];
  const active = (branches.data?.items ?? []).filter((branch) => branch.is_active);
  const pickBranches = role !== "owner" && active.length > 1;

  function toggle(id: string) {
    setBranchIds((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  }

  function submit() {
    const found = validateInviteCashierForm({ email: email.trim(), role });
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length) return;
    invite.mutate(
      { email, role, branch_ids: pickBranches ? branchIds : [] },
      {
        // Vuelve a la pantalla de Equipo que ya está abajo (sin dejar otra copia en la pila).
        onSuccess: () => router.dismissTo({ pathname: "/ajustes/equipo", params: { enviado: email.trim() } }),
        onError: (error) => setFailure(friendlyUserError(error.message)),
      },
    );
  }

  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      {failure ? <Banner variant="danger">{failure}</Banner> : null}
      <Card style={settingsStyles.gap}>
        <TextField
          label="Correo de la persona"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          error={errors.email}
          hint="Le llega un correo para crear su acceso."
          testID="invite-email"
        />
        <AppText variant="label" tone="strong">
          Rol
        </AppText>
        <ChipRow radio label="Rol">
          {roles.map((value) => (
            <Chip key={value} radio label={ROLE_LABEL[value]} active={role === value} onPress={() => setRole(value)} testID={`invite-role-${value}`} />
          ))}
        </ChipRow>
        <AppText variant="caption" tone="muted">
          {ROLE_HINT[role]}
        </AppText>
        {pickBranches ? (
          <>
            <AppText variant="label" tone="strong">
              ¿En qué sucursales trabajará?
            </AppText>
            <ChipRow label="Sucursales">
              {active.map((branch) => (
                <Chip key={branch.id} label={branch.name} active={branchIds.includes(branch.id)} onPress={() => toggle(branch.id)} testID={`invite-branch-${branch.id}`} />
              ))}
            </ChipRow>
            <AppText variant="caption" tone="muted">
              Si no eliges ninguna, trabajará en la Principal.
            </AppText>
          </>
        ) : null}
      </Card>
      <Button title="Enviar invitación" onPress={submit} loading={invite.isPending} disabled={!canSave} testID="invite-send" />
    </SettingsScroll>
  );
}
