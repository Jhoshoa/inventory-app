import { CASHIER_TRANSFERS_RECEIVE, CASHIER_VOID_OWN } from "@inventory/core/auth";
import {
  ROLE_LABEL,
  displayName,
  friendlyUserError,
  invitationText,
  isInvitationOpen,
  lastLoginText,
  type UserInvitationResponse,
  type UserResponse,
  type UserRoleValue,
} from "@inventory/core/team/users";
import { useLocalSearchParams, useRouter } from "expo-router";
import { UserPlus } from "lucide-react-native";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { useStore, useUpdateStore } from "@/data/queries/store";
import { useBranchList, useInvitationAction, useInvitations, useUserRole, useUserStatus, useUsers } from "@/data/queries/team";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "@/features/store-settings/common";
import { useSession } from "@/session/sessionStore";
import { AppText, Badge, Banner, Button, Card, EmptyState, ListRow, SwitchRow, theme } from "@/ui";

/** Equipo: quién entra a la tienda y qué puede hacer (como Configuración → Usuarios en la web). */
export function TeamScreen() {
  return (
    <SettingsGate>
      <Team />
    </SettingsGate>
  );
}

function Team() {
  const router = useRouter();
  const me = useSession((state) => state.user);
  const users = useUsers();
  const invitations = useInvitations();
  const branches = useBranchList();
  const canSave = useCanSave();
  const role = useUserRole();
  const status = useUserStatus();
  const { enviado } = useLocalSearchParams<{ enviado?: string }>();
  const [actionMessage, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const message = actionMessage ?? (enviado ? { ok: true, text: `Invitación enviada a ${enviado}` } : null);
  const [now] = useState(() => Date.now());

  if (users.isPending) return <SettingsLoading />;
  if (!users.data) return <EmptyState title="No se pudo cargar el equipo" body={users.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void users.refetch()} />;

  const managerRole = branches.data?.manager_role ?? false;
  const multiBranch = (branches.data?.items.filter((b) => b.is_active).length ?? 0) > 1;
  const branchName = (id: string) => branches.data?.items.find((b) => b.id === id)?.name ?? "";
  const open = (invitations.data?.items ?? []).filter((invitation) => isInvitationOpen(invitation, now));
  const done = (result: Promise<unknown>, text: string) =>
    result.then(
      () => setMessage({ ok: true, text }),
      (error: Error) => setMessage({ ok: false, text: friendlyUserError(error.message) }),
    );

  function personMenu(person: UserResponse) {
    const roles: UserRoleValue[] = managerRole ? ["owner", "manager", "cashier"] : ["owner", "cashier"];
    Alert.alert(displayName(person), `${ROLE_LABEL[person.role]} · ${person.email}`, [
      ...roles
        .filter((r) => r !== person.role)
        .map((r) => ({ text: `Hacer ${ROLE_LABEL[r]}`, onPress: () => void done(role.mutateAsync({ id: person.id, role: r }), "Rol actualizado") })),
      ...(person.role !== "owner" && multiBranch
        ? [{ text: "Elegir sucursales", onPress: () => router.push({ pathname: "/ajustes/equipo/[id]", params: { id: person.id } }) }]
        : []),
      {
        text: person.is_active ? "Desactivar" : "Activar",
        style: person.is_active ? ("destructive" as const) : ("default" as const),
        onPress: () => void done(status.mutateAsync({ id: person.id, active: !person.is_active }), person.is_active ? "Usuario desactivado" : "Usuario activado"),
      },
      { text: "Cancelar", style: "cancel" as const },
    ]);
  }

  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      {message ? <Banner variant={message.ok ? "success" : "danger"}>{message.text}</Banner> : null}
      <Button
        title="Invitar a alguien"
        icon={<UserPlus size={18} color={theme.colors.text.inverse} />}
        onPress={() => router.push("/ajustes/equipo/invitar")}
        disabled={!canSave}
        testID="team-invite"
      />
      <Card padded={false}>
        {users.data.items.map((person) => {
          const isMe = person.id === me?.id;
          const where = person.role !== "owner" && multiBranch && person.branch_ids?.length ? person.branch_ids.map(branchName).filter(Boolean).join(", ") : null;
          return (
            <ListRow
              key={person.id}
              title={`${displayName(person)}${isMe ? " (tú)" : ""}`}
              subtitle={[person.email, where, lastLoginText(person.last_login_at, now, me?.timezone ?? undefined)].filter(Boolean).join(" · ")}
              right={<Badge label={person.is_active ? ROLE_LABEL[person.role] : "Desactivado"} tone={person.is_active ? "neutral" : "warning"} />}
              onPress={isMe || !canSave ? undefined : () => personMenu(person)}
              testID={`team-user-${person.id}`}
            />
          );
        })}
      </Card>
      {open.length ? (
        <Card padded={false}>
          <View style={styles.cardTitle}>
            <AppText variant="heading">Invitaciones</AppText>
          </View>
          {open.map((invitation) => (
            <InvitationRow key={invitation.id} invitation={invitation} now={now} disabled={!canSave} onDone={setMessage} />
          ))}
        </Card>
      ) : null}
      <CashierPermissionsCard transfers={multiBranch} />
    </SettingsScroll>
  );
}

function InvitationRow({ invitation, now, disabled, onDone }: { invitation: UserInvitationResponse; now: number; disabled: boolean; onDone: (m: { ok: boolean; text: string }) => void }) {
  const action = useInvitationAction();
  function run(kind: "revoke" | "resend") {
    action.mutate(
      { id: invitation.id, action: kind },
      {
        onSuccess: () => onDone({ ok: true, text: kind === "revoke" ? "Invitación revocada" : "Invitación reenviada" }),
        onError: (error) => onDone({ ok: false, text: friendlyUserError(error.message) }),
      },
    );
  }
  return (
    <ListRow
      title={invitation.email}
      subtitle={`${ROLE_LABEL[invitation.role]} · ${invitationText(invitation, now)}`}
      onPress={
        disabled
          ? undefined
          : () =>
              Alert.alert(invitation.email, invitationText(invitation, now), [
                { text: "Reenviar el correo", onPress: () => run("resend") },
                { text: "Revocar", style: "destructive", onPress: () => run("revoke") },
                { text: "Cancelar", style: "cancel" },
              ])
      }
      testID={`team-invitation-${invitation.id}`}
    />
  );
}

const GRANTS = [
  { key: CASHIER_VOID_OWN, label: "Los cajeros pueden anular sus propias ventas", hint: "Solo las suyas, con la caja del día abierta y con un motivo." },
  { key: CASHIER_TRANSFERS_RECEIVE, label: "Los cajeros pueden recibir transferencias", hint: "Confirmar lo que llega de otra sucursal. No pueden enviar ni cancelar." },
];

/** Permisos extra del cajero (PATCH /store con la lista entera, como la web). */
function CashierPermissionsCard({ transfers }: { transfers: boolean }) {
  const store = useStore();
  const save = useUpdateStore();
  const canSave = useCanSave();
  const current = store.data?.cashier_permissions ?? [];
  if (!store.data) return null;
  const grants = transfers || current.includes(CASHIER_TRANSFERS_RECEIVE) ? GRANTS : GRANTS.slice(0, 1);
  return (
    <Card style={settingsStyles.gap}>
      <AppText variant="heading">Permisos del cajero</AppText>
      {grants.map((grant) => (
        <SwitchRow
          key={grant.key}
          label={grant.label}
          hint={grant.hint}
          value={current.includes(grant.key)}
          disabled={!canSave || save.isPending}
          onChange={(on) => save.mutate({ cashier_permissions: on ? [...current, grant.key] : current.filter((key) => key !== grant.key) })}
          testID={`team-grant-${grant.key}`}
        />
      ))}
      {save.error ? (
        <AppText variant="caption" tone="danger">
          {save.error.message}
        </AppText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  cardTitle: { paddingHorizontal: theme.space.lg, paddingTop: theme.space.lg, paddingBottom: theme.space.sm },
});
