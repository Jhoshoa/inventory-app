import { discountSummary, filterSettingsGroups, settingsPlanLine, teamSummary, type SettingsSectionKey } from "@inventory/core/settings/sections";
import { branchUsageText, showsBranches } from "@inventory/core/team/branches";
import { useRouter, type Href } from "expo-router";
import { Search } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { useStore } from "@/data/queries/store";
import { useBranchList, useInvitations, useUsers } from "@/data/queries/team";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { AppText, Badge, Card, ListRow, Separator, theme } from "@/ui";
import { SettingsGate, SettingsScroll } from "./common";

/**
 * A dónde lleva cada sección en el celular. Los grupos, nombres, palabras del buscador y
 * resúmenes son los de la web (@inventory/core/settings/sections), para que se vea igual.
 */
export const SETTINGS_ROUTES: Record<SettingsSectionKey, Href> = {
  tienda: "/ajustes/tienda",
  pais: "/ajustes/pais",
  sucursales: "/ajustes/sucursales",
  precios: "/ajustes/precios",
  catalogo: "/ajustes/vitrina",
  usuarios: "/ajustes/equipo",
  plan: "/ajustes/plan",
  perfil: "/ajustes/perfil",
};

interface RowInfo {
  summary?: string;
  tag?: { label: string; tone: "success" | "neutral" };
}

/** Configuración (tablero P10, como la web en el celular): la tienda y su plan, el buscador y tres grupos. */
export function SettingsHomeScreen() {
  return (
    <SettingsGate>
      <SettingsIndex />
    </SettingsGate>
  );
}

function SettingsIndex() {
  const router = useRouter();
  const user = useSession((state) => state.user);
  const fmt = useStoreFormat();
  const [query, setQuery] = useState("");
  const store = useStore();
  const users = useUsers();
  const invitations = useInvitations();
  const branches = useBranchList();

  const people = users.data ? users.data.items.filter((person) => person.is_active).length : null;
  const pending = invitations.data ? invitations.data.items.filter((invitation) => invitation.status === "pending").length : 0;
  const rows: Partial<Record<SettingsSectionKey, RowInfo>> = {
    precios: store.data ? { summary: discountSummary(store.data, fmt) } : undefined,
    catalogo: store.data
      ? { tag: store.data.storefront_enabled ? { label: "Activo", tone: "success" } : { label: "Apagado", tone: "neutral" } }
      : undefined,
    usuarios: people !== null ? { summary: teamSummary(people, pending) } : undefined,
    sucursales: branches.data ? { summary: branchUsageText(branches.data) } : undefined,
  };
  const groups = filterSettingsGroups(query, { sucursales: showsBranches(branches.data ?? null) });
  const plan = settingsPlanLine(user?.subscription_status, user?.days_until_trial_ends);

  return (
    <SettingsScroll>
      <Card style={styles.storeCard}>
        <View style={styles.flex}>
          <AppText variant="heading" numberOfLines={1}>
            {store.data?.name ?? user?.store_name ?? "Tu tienda"}
          </AppText>
          {plan ? <AppText variant="caption">{plan}</AppText> : null}
        </View>
        <Pressable
          onPress={() => router.push("/ajustes/plan")}
          accessibilityRole="button"
          hitSlop={8}
          style={({ pressed }) => pressed && styles.pressed}
          testID="settings-see-plans"
        >
          <AppText variant="bodyStrong" tone="brand">
            Ver planes
          </AppText>
        </Pressable>
      </Card>

      <View style={styles.search}>
        <Search size={18} color={theme.colors.text.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Buscar: WhatsApp, descuentos, cajero…"
          placeholderTextColor={theme.colors.text.disabled}
          accessibilityLabel="Buscar en Configuración"
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          clearButtonMode="while-editing"
          style={styles.searchInput}
          testID="settings-search"
        />
      </View>

      {groups.length === 0 ? (
        <Card>
          <AppText variant="body" tone="muted" style={styles.center} accessibilityLiveRegion="polite">
            Nada coincide con “{query.trim()}”.
          </AppText>
        </Card>
      ) : (
        groups.map((group) => (
          <View key={group.title} style={styles.group}>
            <AppText variant="label" style={styles.groupTitle} accessibilityRole="header">
              {group.title.toUpperCase()}
            </AppText>
            <Card padded={false}>
              {group.sections.map((section, index) => {
                const row = rows[section.key];
                return (
                  <View key={section.key}>
                    {index > 0 ? <Separator /> : null}
                    <ListRow
                      left={<SectionBadge text={section.badge} />}
                      title={section.label}
                      subtitle={row?.summary ?? section.hint}
                      right={row?.tag ? <Badge label={row.tag.label} tone={row.tag.tone} /> : undefined}
                      onPress={() => router.push(SETTINGS_ROUTES[section.key])}
                      testID={`settings-${section.key}`}
                    />
                  </View>
                );
              })}
            </Card>
          </View>
        ))
      )}
    </SettingsScroll>
  );
}

/** Las dos letras de cada sección (tablero P10), como en la web. */
function SectionBadge({ text }: { text: string }) {
  return (
    <View style={styles.badge} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <AppText variant="label" style={styles.badgeText}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  storeCard: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.6 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.sm,
    minHeight: theme.controlHeight,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    backgroundColor: theme.colors.app.surface,
  },
  searchInput: { flex: 1, fontFamily: theme.fonts.regular, fontSize: 16, color: theme.colors.text.strong, paddingVertical: theme.space.sm },
  group: { gap: theme.space.sm },
  groupTitle: { paddingHorizontal: theme.space.xs, letterSpacing: 0.5, fontSize: 12 },
  center: { textAlign: "center" },
  badge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.brand[50],
  },
  badgeText: { color: theme.colors.brand[700], fontFamily: theme.fonts.extrabold, fontSize: 13 },
});
