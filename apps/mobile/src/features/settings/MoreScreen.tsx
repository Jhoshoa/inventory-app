import { canOpenCloseStore, canViewSettings, roleText, type UserRole } from "@inventory/core/auth";
import { settingsPlanLine } from "@inventory/core/settings/sections";
import { showsTransfers } from "@inventory/core/transfers/visibility";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, type Href } from "expo-router";
import { ArrowRightLeft, BarChart3, ChevronDown, ChevronRight, LogOut, RefreshCw, Settings, ShoppingBag } from "lucide-react-native";
import { useState, type ComponentType } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { APP_VERSION } from "@/config/env";
import { api } from "@/data/api";
import { useClosingPreview } from "@/data/queries/cash";
import { useStoreDay } from "@/data/queries/home";
import { usePendingOrders } from "@/data/queries/orders";
import { useTransferSummary } from "@/data/queries/transfers";
import { syncNow, useSyncStatus } from "@/data/sync/syncEngine";
import { useCatalogCounts } from "@/features/products/useCatalog";
import { SessionBanners } from "@/features/sync/SessionBanners";
import { productsCount, sinceText, useStoreFormat } from "@/lib/format";
import { switchContext } from "@/session/auth";
import { useSession } from "@/session/sessionStore";
import { AppText, Button, Card, ListRow, Separator, Sheet, theme } from "@/ui";
import { unsentAfterTrying, useLogout } from "./useLogout";

interface StoreOption {
  store_id: string;
  store_name: string;
  role: string;
  unavailable_reason: string | null;
}
interface BranchOption {
  id: string;
  name: string;
  is_primary?: boolean;
  is_active?: boolean;
}

/** "Tienda Ana · Centro" cuando hay varias sucursales (o no es la principal); si no, la tienda. */
export function placeName(storeName: string, branchName: string | null | undefined, branchesCount = 1, isPrimary = true) {
  return (branchesCount > 1 || !isPrimary) && branchName ? `${storeName} · ${branchName}` : storeName;
}

type IconType = ComponentType<{ size?: number; color?: string }>;

interface MoreItem {
  key: "transferencias" | "pedidos" | "reportes" | "configuracion";
  label: string;
  href: Href;
  icon: IconType;
  /** Texto debajo: el del dueño y el encargado, y el del cajero (como la web). */
  hint: { owner: string; cashier: string };
}

const ITEMS: MoreItem[] = [
  {
    key: "transferencias",
    label: "Transferencias",
    href: "/transferencias",
    icon: ArrowRightLeft,
    hint: { owner: "Mover stock entre sucursales", cashier: "Lo que llega de otra sucursal" },
  },
  {
    key: "pedidos",
    label: "Pedidos",
    href: "/pedidos",
    icon: ShoppingBag,
    hint: { owner: "Lo que te piden desde el catálogo", cashier: "Lo que te piden desde el catálogo" },
  },
  {
    key: "reportes",
    label: "Reportes",
    href: "/reportes",
    icon: BarChart3,
    hint: { owner: "Ventas, cierres de caja y descargas", cashier: "Ventas y movimientos de stock" },
  },
  {
    key: "configuracion",
    label: "Configuración",
    href: "/ajustes",
    icon: Settings,
    hint: { owner: "Tienda, precios, catálogo y equipo", cashier: "" },
  },
];

/**
 * Más (tablero "A · Menú Más", igual que la web en el celular): cambiar de tienda o sucursal,
 * la caja, Pedidos · Reportes · Configuración y la cuenta. Abajo, lo que es solo del teléfono:
 * las ventas por enviar y el catálogo guardado.
 */
export function MoreScreen() {
  const user = useSession((state) => state.user);
  const offline = useSession((state) => state.offline);
  const role = user?.role as UserRole | undefined;
  const sync = useSyncStatus();
  const counts = useCatalogCounts();
  const transfers = useTransferSummary();
  const orders = usePendingOrders();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { leaving, confirmLogout } = useLogout();
  const [switching, setSwitching] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const storesCount = user?.stores_count ?? 0;
  const branchesCount = user?.branches_count ?? 0;
  const manyStores = storesCount > 1;
  const manyBranches = branchesCount > 1;
  const plan = settingsPlanLine(user?.subscription_status, user?.days_until_trial_ends);
  const where = placeName(user?.store_name ?? "Tu tienda", user?.branch_name, branchesCount, user?.branch_is_primary ?? true);

  const stores = useQuery({
    queryKey: ["my-stores", user?.id],
    queryFn: () => api.request<{ items: StoreOption[] }>("/me/memberships"),
    enabled: manyStores,
  });
  const branches = useQuery({
    queryKey: ["my-branches", user?.store_id],
    queryFn: () => api.request<{ items: BranchOption[] }>("/branches"),
    enabled: manyBranches,
  });

  const items = ITEMS.filter((item) => {
    if (item.key === "transferencias") return !!transfers.data && showsTransfers({ transfers: transfers.data });
    if (item.key === "configuracion") return canViewSettings(role);
    return true;
  });

  async function change(storeId: string, branchId: string | null) {
    if (switching) return;
    setSwitching(true);
    const unsent = await unsentAfterTrying();
    if (unsent > 0) {
      // Las ventas quedan guardadas en la base de esta tienda: se envían al volver a ella.
      const go = await new Promise<boolean>((resolve) =>
        Alert.alert(
          unsent === 1 ? "Hay 1 venta sin enviar" : `Hay ${unsent} ventas sin enviar`,
          "Quedan guardadas en este teléfono y se envían cuando vuelvas a esta tienda o sucursal.",
          [
            { text: "Quedarme", style: "cancel", onPress: () => resolve(false) },
            { text: "Cambiar igual", onPress: () => resolve(true) },
          ],
        ),
      );
      if (!go) {
        setSwitching(false);
        return;
      }
    }
    try {
      await switchContext(storeId, branchId);
      setSwitchOpen(false);
      // Lo del servidor era de la tienda anterior. Solo se borra lo que nadie mira: las
      // pantallas abiertas (Inicio queda montado en su pestaña) ya piden lo de la sucursal
      // nueva, y borrarles esa consulta las dejaba cargando para siempre. Las claves llevan
      // tienda y sucursal, así que lo anterior nunca se muestra.
      queryClient.removeQueries({ type: "inactive", predicate: (query) => query.queryKey[0] !== "catalog" });
    } catch (error) {
      Alert.alert("No se pudo cambiar", error instanceof Error ? error.message : "Intenta de nuevo.");
    } finally {
      setSwitching(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="title" accessibilityRole="header">
          Más
        </AppText>
        <SessionBanners />

        {manyStores || manyBranches ? (
          <Pressable
            onPress={() => setSwitchOpen(true)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.card, styles.row, pressed && styles.pressed]}
            testID="more-switch"
          >
            <View style={styles.flex}>
              <AppText variant="heading">{manyStores ? "Cambiar de tienda" : "Cambiar de sucursal"}</AppText>
              <AppText variant="caption">
                Estás en {where} · {manyStores ? `${storesCount} tiendas` : `${branchesCount} sucursales`}
              </AppText>
            </View>
            <ChevronDown size={18} color={theme.colors.text.muted} />
          </Pressable>
        ) : null}

        <CashCard role={role} onPress={() => router.push("/caja")} />

        <Card padded={false}>
          {items.map((item, index) => {
            const Icon = item.icon;
            const hint = role === "owner" || (role === "manager" && item.key !== "configuracion") ? item.hint.owner : item.hint.cashier;
            const badge = item.key === "pedidos" ? orders.data || null : item.key === "transferencias" ? transfers.data?.incoming || null : null;
            return (
              <View key={item.key}>
                {index > 0 ? <Separator /> : null}
                <ListRow
                  left={
                    <View style={styles.icon}>
                      <Icon size={18} color={theme.colors.brand[700]} />
                    </View>
                  }
                  title={item.label}
                  subtitle={hint || null}
                  right={badge ? <CountBadge count={badge} label={item.key === "transferencias" ? "por recibir" : "sin responder"} /> : undefined}
                  onPress={() => router.push(item.href)}
                  testID={`more-${item.key}`}
                />
              </View>
            );
          })}
        </Card>

        <Card style={styles.gap}>
          <AppText variant="heading">En este teléfono</AppText>
          <AppText variant="caption">
            {productsCount(counts.data?.total ?? 0)} · actualizado {sinceText(sync.lastSyncedAt)}
            {offline ? " · sesión sin verificar (sin conexión)" : ""}
          </AppText>
          {sync.pending > 0 || sync.conflicts > 0 ? (
            <AppText variant="bodyStrong" tone="warning">
              {sync.pending > 0 ? `${sync.pending} por enviar` : ""}
              {sync.pending > 0 && sync.conflicts > 0 ? " · " : ""}
              {sync.conflicts > 0 ? `${sync.conflicts} por revisar` : ""}
            </AppText>
          ) : null}
          {sync.conflicts > 0 ? <Button title="Revisar ventas" variant="secondary" onPress={() => router.push("/ventas-por-revisar")} /> : null}
          <Button
            title={sync.pending > 0 ? "Enviar y actualizar" : "Actualizar catálogo"}
            variant="secondary"
            icon={<RefreshCw size={18} color={theme.colors.text.strong} />}
            loading={sync.status === "syncing"}
            onPress={() => void syncNow()}
            testID="more-sync"
          />
        </Card>

        <Card style={styles.gap}>
          <View>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {user?.full_name || user?.email}
            </AppText>
            <AppText variant="caption" numberOfLines={2}>
              {user?.full_name ? `${user.email} · ` : ""}
              {roleText(role)} de {user?.store_name ?? "tu tienda"}
            </AppText>
            {plan ? (
              <AppText variant="label" tone="warning">
                {plan}
              </AppText>
            ) : null}
          </View>
          <Pressable
            onPress={() => router.push("/ajustes/perfil")}
            accessibilityRole="button"
            style={({ pressed }) => [styles.profile, pressed && styles.pressed]}
            testID="more-profile"
          >
            <AppText variant="bodyStrong">Mi perfil</AppText>
            <ChevronRight size={16} color={theme.colors.text.disabled} />
          </Pressable>
          <Button
            title="Cerrar sesión"
            variant="secondary"
            icon={<LogOut size={18} color={theme.colors.text.strong} />}
            loading={leaving}
            onPress={() => void confirmLogout()}
            testID="logout"
          />
        </Card>

        <AppText variant="caption" style={styles.center}>
          Versión {APP_VERSION}
        </AppText>
      </ScrollView>

      <Sheet
        visible={switchOpen}
        title={manyStores ? "Cambiar de tienda" : "Cambiar de sucursal"}
        subtitle={`Estás en ${where}`}
        onClose={() => setSwitchOpen(false)}
        testID="more-switch-sheet"
      >
        <Card padded={false}>
          {manyStores && stores.data
            ? stores.data.items
                .filter((option) => option.store_id !== user?.store_id)
                .map((option, index) => (
                  <View key={option.store_id}>
                    {index > 0 ? <Separator /> : null}
                    <ListRow
                      title={option.store_name}
                      subtitle={option.unavailable_reason ?? roleText(option.role as UserRole)}
                      onPress={option.unavailable_reason || switching ? undefined : () => void change(option.store_id, null)}
                      testID={`more-store-${option.store_id}`}
                    />
                  </View>
                ))
            : null}
          {manyBranches && branches.data && user?.store_id
            ? branches.data.items
                .filter((branch) => branch.id !== user.branch_id && branch.is_active !== false)
                .map((branch, index) => (
                  <View key={branch.id}>
                    {index > 0 || (manyStores && stores.data) ? <Separator /> : null}
                    <ListRow
                      title={`Sucursal ${branch.name}`}
                      subtitle={user.store_name ?? null}
                      onPress={switching ? undefined : () => void change(user.store_id!, branch.id)}
                      testID={`more-branch-${branch.id}`}
                    />
                  </View>
                ))
            : null}
        </Card>
        <Button title="Cerrar" variant="secondary" onPress={() => setSwitchOpen(false)} />
      </Sheet>
    </SafeAreaView>
  );
}

/** La caja de hoy, como en Más de la web: abierta desde qué hora y el efectivo esperado. */
function CashCard({ role, onPress }: { role: UserRole | undefined; onPress: () => void }) {
  const { formatCurrency, formatTimeShort } = useStoreFormat();
  const day = useStoreDay();
  const isOpen = day.data?.status === "open";
  const canManage = canOpenCloseStore(role);
  const preview = useClosingPreview(isOpen && canManage);
  const parts: string[] = [];
  if (day.data) {
    if (isOpen) {
      if (day.data.opened_at) parts.push(`Desde ${formatTimeShort(day.data.opened_at)}`);
      if (canManage && preview.data) parts.push(`Efectivo esperado ${formatCurrency(preview.data.expected_cash_amount)}`);
    } else {
      parts.push(canManage ? "Ábrela para empezar a vender" : "El dueño la abre para vender");
    }
  }
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.card, styles.row, pressed && styles.pressed]} testID="more-cash">
      <View style={[styles.dot, isOpen ? styles.dotOpen : styles.dotClosed]} />
      <View style={styles.flex}>
        <AppText variant="heading">{day.data ? (isOpen ? "Caja abierta" : "Caja cerrada") : "Caja"}</AppText>
        {parts.length > 0 ? <AppText variant="caption">{parts.join(" · ")}</AppText> : null}
      </View>
      <ChevronRight size={18} color={theme.colors.text.disabled} />
    </Pressable>
  );
}

function CountBadge({ count, label }: { count: number; label: string }) {
  return (
    <View style={styles.count} accessible accessibilityLabel={`${count} ${label}`}>
      <AppText variant="label" style={styles.countText}>
        {count}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  card: {
    backgroundColor: theme.colors.app.surface,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    padding: theme.space.lg,
  },
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  pressed: { backgroundColor: theme.colors.app.surfaceMuted },
  flex: { flex: 1, gap: 2 },
  gap: { gap: theme.space.md },
  icon: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.brand[50] },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotOpen: { backgroundColor: theme.colors.status.success },
  dotClosed: { backgroundColor: theme.colors.app.borderStrong },
  count: { minWidth: 22, paddingHorizontal: 8, borderRadius: theme.radius.pill, backgroundColor: theme.colors.status.danger, alignItems: "center" },
  countText: { color: theme.colors.text.inverse, fontFamily: theme.fonts.extrabold, fontSize: 12, lineHeight: 20 },
  profile: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
  },
  center: { textAlign: "center" },
});
