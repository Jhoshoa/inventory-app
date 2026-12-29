import { CASHIER_TRANSFERS_RECEIVE, CASHIER_VOID_OWN } from "@inventory/core/auth";
import {
  ROLE_LABEL,
  displayName,
  friendlyUserError,
  initials,
  invitationText,
  isInvitationOpen,
  lastLoginText,
  listedInvitations,
  sortTeam,
  teamChangeCopy,
  teamRoleOptions,
  type TeamChange,
  type UserInvitationResponse,
  type UserResponse,
  type UserRoleValue,
} from "@inventory/core/team/users";
import { useLocalSearchParams, useRouter } from "expo-router";
import { UserPlus } from "lucide-react-native";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { useStore, useUpdateStore } from "@/data/queries/store";
import { useBranchList, useInvitationAction, useInvitations, useUserRole, useUserStatus, useUsers } from "@/data/queries/team";
import { ReadOnlyNotice, SettingsGate, SettingsIntro, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "@/features/store-settings/common";
import { useSession } from "@/session/sessionStore";
import { AppText, Badge, Banner, Button, Card, EmptyState, ListRow, Separator, Sheet, SwitchRow, theme } from "@/ui";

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
  const store = useStore();
  const { enviado } = useLocalSearchParams<{ enviado?: string }>();
  const [actionMessage, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const message = actionMessage ?? (enviado ? { ok: true, text: `Invitación enviada a ${enviado}` } : null);
  const [now] = useState(() => Date.now());
  const [menuFor, setMenuFor] = useState<UserResponse | null>(null);

  if (users.isPending) return <SettingsLoading />;
  if (!users.data) return <EmptyState title="No se pudo cargar el equipo" body={users.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void users.refetch()} />;

  const managerRole = branches.data?.manager_role ?? false;
  const multiBranch = (branches.data?.items.filter((b) => b.is_active).length ?? 0) > 1;
  const branchName = (id: string) => branches.data?.items.find((b) => b.id === id)?.name ?? "";
  const placeOf = (ids: string[] | null | undefined) => (multiBranch && ids?.length ? ids.map(branchName).filter(Boolean).join(", ") : "");
  const people = sortTeam(users.data.items, me?.id);
  const listed = listedInvitations(invitations.data?.items ?? []);
  const voidOwn = store.data?.cashier_permissions?.includes(CASHIER_VOID_OWN) ?? false;

  /** Como la web: cada cambio se confirma antes, con el mismo texto. */
  function confirm(change: TeamChange, run: () => Promise<unknown>) {
    const copy = teamChangeCopy(change);
    Alert.alert(copy.title, copy.description, [
      { text: "Cancelar", style: "cancel" },
      {
        text: copy.label,
        style: copy.danger ? "destructive" : "default",
        onPress: () =>
          void run().then(
            () => setMessage({ ok: true, text: copy.done }),
            (error: Error) => setMessage({ ok: false, text: friendlyUserError(error.message) }),
          ),
      },
    ]);
  }

  // Un Alert de Android muestra 3 botones como mucho: las opciones van en una hoja de abajo.
  function personOptions(person: UserResponse) {
    return [
      ...teamRoleOptions(person, managerRole).map((option) => ({
        key: `role-${option.role}`,
        label: option.label,
        danger: false,
        run: () => confirm({ kind: "role", user: person, role: option.role }, () => role.mutateAsync({ id: person.id, role: option.role })),
      })),
      ...(person.is_active && person.role !== "owner" && multiBranch
        ? [{ key: "branches", label: "Sucursales…", danger: false, run: () => router.push({ pathname: "/ajustes/equipo/[id]", params: { id: person.id } }) }]
        : []),
      {
        key: "status",
        label: person.is_active ? "Desactivar" : "Activar",
        danger: person.is_active,
        run: () => confirm({ kind: "status", user: person, active: !person.is_active }, () => status.mutateAsync({ id: person.id, active: !person.is_active })),
      },
    ];
  }

  return (
    <SettingsScroll>
      <SettingsIntro>Quién entra a la tienda y qué puede hacer cada uno.</SettingsIntro>
      <ReadOnlyNotice />
      {message ? <Banner variant={message.ok ? "success" : "danger"}>{message.text}</Banner> : null}
      <Card padded={false} testID="team-list">
        {people.map((person, index) => {
          const isMe = person.id === me?.id;
          const where = person.role !== "owner" ? placeOf(person.branch_ids) : "";
          const login = lastLoginText(person.last_login_at, now, me?.timezone ?? undefined);
          return (
            <View key={person.id} style={!person.is_active && styles.inactive}>
              {index > 0 ? <Separator /> : null}
              <ListRow
                left={<Avatar text={initials(person)} />}
                title={`${displayName(person)}${isMe ? " (tú)" : ""}`}
                subtitle={[where, `${person.email}${login ? ` · ${isMe && login === "Ahora" ? "ahora" : `Último ingreso: ${login.toLowerCase()}`}` : ""}`].filter(Boolean).join("\n")}
                subtitleLines={where ? 2 : 1}
                right={<RoleBadge role={person.role} active={person.is_active} />}
                onPress={isMe || !canSave ? undefined : () => setMenuFor(person)}
                testID={`team-user-${person.id}`}
              />
            </View>
          );
        })}
        {listed.map((invitation) => (
          <View key={invitation.id}>
            <Separator />
            <InvitationRow
              invitation={invitation}
              now={now}
              place={invitation.role !== "owner" ? placeOf(invitation.branch_ids) : ""}
              disabled={!canSave}
              onDone={setMessage}
              onRevoke={(run) => confirm({ kind: "revoke", invitation }, run)}
            />
          </View>
        ))}
      </Card>
      <Button
        title="Invitar persona"
        icon={<UserPlus size={18} color={theme.colors.text.inverse} />}
        onPress={() => router.push("/ajustes/equipo/invitar")}
        disabled={!canSave}
        testID="team-invite"
      />
      <CashierPermissionsCard transfers={managerRole} />
      <Card style={settingsStyles.gap} testID="team-roles">
        <AppText variant="heading" accessibilityRole="header">
          Qué puede hacer cada rol
        </AppText>
        <AppText variant="body">
          <AppText variant="bodyStrong">Cajero:</AppText> vende y cobra (también sin conexión), ve productos, stock, lotes y dónde está cada uno, y reportes básicos. No abre ni
          cierra la caja ni cambia precios o stock.{" "}
          {voidOwn ? "Anula sus propias ventas del día de caja abierto (lo permitiste arriba)." : "No anula ventas, salvo que se lo permitas arriba."}
        </AppText>
        {managerRole ? (
          <AppText variant="body">
            <AppText variant="bodyStrong">Encargado:</AppText> lleva sus sucursales: abre y cierra la caja, ajusta stock, anula ventas y ve sus reportes. No cambia precios,
            personas ni la configuración.
          </AppText>
        ) : null}
        <AppText variant="body">
          <AppText variant="bodyStrong">Dueño:</AppText> todo, incluida la caja, la configuración y las personas.
        </AppText>
      </Card>
      <Sheet
        visible={menuFor !== null}
        title={menuFor ? displayName(menuFor) : ""}
        subtitle={menuFor ? `${ROLE_LABEL[menuFor.role]} · ${menuFor.email}` : undefined}
        onClose={() => setMenuFor(null)}
        testID="team-menu"
      >
        <Card padded={false}>
          {menuFor
            ? personOptions(menuFor).map((option, index) => (
                <View key={option.key}>
                  {index > 0 ? <Separator /> : null}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setMenuFor(null);
                      option.run();
                    }}
                    style={({ pressed }) => [styles.option, pressed && styles.pressed]}
                    testID={`team-menu-${option.key}`}
                  >
                    <AppText variant="bodyStrong" tone={option.danger ? "danger" : undefined}>
                      {option.label}
                    </AppText>
                  </Pressable>
                </View>
              ))
            : null}
        </Card>
      </Sheet>
    </SettingsScroll>
  );
}

function Avatar({ text, dashed = false }: { text: string; dashed?: boolean }) {
  return (
    <View style={[styles.avatar, dashed && styles.avatarDashed]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <AppText variant="label" style={dashed ? styles.avatarDashedText : styles.avatarText}>
        {text}
      </AppText>
    </View>
  );
}

function RoleBadge({ role, active }: { role: UserRoleValue; active: boolean }) {
  if (!active) return <Badge label="Desactivado" tone="danger" />;
  return <Badge label={ROLE_LABEL[role] ?? ROLE_LABEL.cashier} tone={role === "owner" ? "brand" : "neutral"} />;
}

function InvitationRow({
  invitation,
  now,
  place,
  disabled,
  onDone,
  onRevoke,
}: {
  invitation: UserInvitationResponse;
  now: number;
  place: string;
  disabled: boolean;
  onDone: (m: { ok: boolean; text: string }) => void;
  onRevoke: (run: () => Promise<unknown>) => void;
}) {
  const action = useInvitationAction();
  const open = isInvitationOpen(invitation, now);
  function resend() {
    action.mutate(
      { id: invitation.id, action: "resend" },
      {
        onSuccess: () => onDone({ ok: true, text: `Invitación reenviada a ${invitation.email}` }),
        onError: (error) => onDone({ ok: false, text: friendlyUserError(error.message) }),
      },
    );
  }
  return (
    <ListRow
      left={<Avatar text="@" dashed />}
      title={invitation.email}
      subtitle={`${invitationText(invitation, now)}${place ? ` · ${place}` : ""}`}
      right={<Badge label={ROLE_LABEL[invitation.role]} tone="neutral" />}
      onPress={
        disabled
          ? undefined
          : () =>
              Alert.alert(invitation.email, invitationText(invitation, now), [
                { text: "Reenviar", onPress: resend },
                ...(open ? [{ text: "Revocar", style: "destructive" as const, onPress: () => onRevoke(() => action.mutateAsync({ id: invitation.id, action: "revoke" })) }] : []),
                { text: "Cancelar", style: "cancel" as const },
              ])
      }
      testID={`team-invitation-${invitation.id}`}
    />
  );
}

/** Los mismos permisos y textos de la web. */
const GRANTS = [
  {
    key: CASHIER_VOID_OWN,
    label: "Anular sus propias ventas",
    hint: "Solo las que hizo él, mientras la caja del día sigue abierta y con un motivo. Útil cuando el cliente se equivoca o cambia de producto. En el cierre de caja ves quién anuló cuánto.",
  },
  {
    key: CASHIER_TRANSFERS_RECEIVE,
    label: "Recibir transferencias",
    hint: "Confirmar lo que llega de otra sucursal a la suya, y anotar si faltó algo. No puede enviar ni cancelar.",
  },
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
      <AppText variant="heading" accessibilityRole="header">
        Permisos del cajero
      </AppText>
      <AppText variant="caption">Lo que le dejas hacer además de vender. Todo viene apagado.</AppText>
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
  inactive: { opacity: 0.7 },
  option: { minHeight: 52, justifyContent: "center", paddingHorizontal: theme.space.lg },
  pressed: { opacity: 0.6 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.brand[50] },
  avatarText: { color: theme.colors.brand[700], fontFamily: theme.fonts.extrabold },
  avatarDashed: { backgroundColor: "transparent", borderWidth: 1, borderStyle: "dashed", borderColor: theme.colors.app.borderStrong },
  avatarDashedText: { color: theme.colors.text.muted },
});
