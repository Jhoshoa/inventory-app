import { canViewSettings, roleText } from "@inventory/core/auth";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { ArrowRightLeft, BarChart3, ExternalLink, LogOut, RefreshCw, Settings, ShoppingBag, Store, UserX, Wallet } from "lucide-react-native";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { APP_VERSION, WEB_URL } from "@/config/env";
import { api } from "@/data/api";
import { flushNow, syncNow, useSyncStatus } from "@/data/sync/syncEngine";
import { showsTransfers } from "@inventory/core/transfers/visibility";
import { usePendingOrders } from "@/data/queries/orders";
import { useTransferSummary } from "@/data/queries/transfers";
import { useCatalogCounts } from "@/features/products/useCatalog";
import { summaryText } from "@/features/transfers/transferView";
import { SessionBanners } from "@/features/sync/SessionBanners";
import { productsCount, sinceText } from "@/lib/format";
import { logout, switchContext } from "@/session/auth";
import { useSession } from "@/session/sessionStore";
import { deletionRequested } from "@/session/types";
import { AppText, Button, Card, ListRow, Separator, theme } from "@/ui";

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

/** Más: quién soy, en qué tienda y sucursal, el catálogo del equipo y cerrar sesión. */
export function MoreScreen() {
  const user = useSession((state) => state.user);
  const offline = useSession((state) => state.offline);
  const sync = useSyncStatus();
  const counts = useCatalogCounts();
  const transfers = useTransferSummary();
  const orders = usePendingOrders();
  const queryClient = useQueryClient();
  const [leaving, setLeaving] = useState(false);
  const [switching, setSwitching] = useState(false);
  const router = useRouter();
  const manyStores = (user?.stores_count ?? 0) > 1;
  const manyBranches = (user?.branches_count ?? 0) > 1;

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

  /**
   * Antes de cambiar de tienda o cerrar sesión se intenta enviar lo pendiente. Devuelve
   * cuántas ventas quedarían sin enviar (sin red o rechazadas).
   */
  async function unsentAfterTrying(): Promise<number> {
    await flushNow().catch(() => undefined);
    const state = useSyncStatus.getState();
    return state.pending + state.conflicts;
  }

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

  async function confirmLogout() {
    setLeaving(true);
    const unsent = await unsentAfterTrying();
    setLeaving(false);
    Alert.alert(
      unsent > 0 ? (unsent === 1 ? "Hay 1 venta sin enviar" : `Hay ${unsent} ventas sin enviar`) : "¿Cerrar sesión?",
      unsent > 0
        ? "Si cierras sesión ahora se borran de este teléfono y NO se registran. Conéctate a internet y espera a que se envíen, o revísalas en Ventas por revisar."
        : "Se borra de este teléfono el catálogo de la tienda. Vuelve a bajarse al entrar.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: unsent > 0 ? "Cerrar y borrarlas" : "Cerrar sesión",
          style: "destructive",
          onPress: async () => {
            setLeaving(true);
            await logout();
            queryClient.clear();
          },
        },
      ],
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="title" accessibilityRole="header">
          Más
        </AppText>
        <SessionBanners />

        <Card>
          <AppText variant="heading">{user?.full_name || user?.email}</AppText>
          <AppText variant="caption">
            {user?.email} · {roleText(user?.role)}
          </AppText>
        </Card>

        <Card padded={false}>
          <ListRow
            left={<Store size={20} color={theme.colors.brand[600]} />}
            title={user?.store_name ?? "Tu tienda"}
            subtitle={user?.branch_name ? `Sucursal ${user.branch_name}` : null}
          />
          {manyStores && stores.data
            ? stores.data.items
                .filter((option) => option.store_id !== user?.store_id)
                .map((option) => (
                  <View key={option.store_id}>
                    <Separator />
                    <ListRow
                      title={`Cambiar a ${option.store_name}`}
                      subtitle={option.unavailable_reason ?? roleText(option.role)}
                      onPress={option.unavailable_reason ? undefined : () => void change(option.store_id, null)}
                    />
                  </View>
                ))
            : null}
          {manyBranches && branches.data && user?.store_id
            ? branches.data.items
                .filter((branch) => branch.id !== user.branch_id && branch.is_active !== false)
                .map((branch) => (
                  <View key={branch.id}>
                    <Separator />
                    <ListRow title={`Ir a la sucursal ${branch.name}`} onPress={() => void change(user.store_id!, branch.id)} />
                  </View>
                ))
            : null}
        </Card>

        <Card padded={false}>
          <ListRow left={<Wallet size={20} color={theme.colors.brand[600]} />} title="Caja" subtitle="Abrir, movimientos y cierre" onPress={() => router.push("/caja")} />
          <Separator />
          <ListRow
            left={<BarChart3 size={20} color={theme.colors.brand[600]} />}
            title="Reportes"
            subtitle="Ventas, pagos y más vendidos"
            onPress={() => router.push("/reportes")}
            testID="more-reports"
          />
          <Separator />
          <ListRow
            left={<ShoppingBag size={20} color={theme.colors.brand[600]} />}
            title="Pedidos"
            subtitle={orders.data ? (orders.data === 1 ? "1 pendiente" : `${orders.data} pendientes`) : "De tu vitrina en línea"}
            onPress={() => router.push("/pedidos")}
            testID="more-orders"
          />
          {transfers.data && showsTransfers({ transfers: transfers.data }) ? (
            <>
              <Separator />
              <ListRow
                left={<ArrowRightLeft size={20} color={theme.colors.brand[600]} />}
                title="Transferencias"
                subtitle={summaryText(transfers.data)}
                onPress={() => router.push("/transferencias")}
                testID="more-transfers"
              />
            </>
          ) : null}
        </Card>

        {sync.pending > 0 || sync.conflicts > 0 ? (
          <Card style={styles.gap}>
            <AppText variant="heading">Ventas en este teléfono</AppText>
            <AppText variant="caption">
              {sync.pending > 0 ? `${sync.pending} por enviar` : ""}
              {sync.pending > 0 && sync.conflicts > 0 ? " · " : ""}
              {sync.conflicts > 0 ? `${sync.conflicts} por revisar` : ""}
            </AppText>
            {sync.pending > 0 ? <Button title="Enviar ahora" variant="secondary" loading={sync.status === "syncing"} onPress={() => void syncNow()} /> : null}
            {sync.conflicts > 0 ? <Button title="Revisar ventas" variant="secondary" onPress={() => router.push("/ventas-por-revisar")} /> : null}
          </Card>
        ) : null}

        <Card style={styles.gap}>
          <AppText variant="heading">Catálogo en este teléfono</AppText>
          <AppText variant="caption">
            {productsCount(counts.data?.total ?? 0)} · actualizado {sinceText(sync.lastSyncedAt)}
            {offline ? " · sesión sin verificar (sin conexión)" : ""}
          </AppText>
          <Button
            title="Actualizar catálogo"
            variant="secondary"
            icon={<RefreshCw size={18} color={theme.colors.text.strong} />}
            loading={sync.status === "syncing"}
            onPress={() => void syncNow()}
          />
        </Card>

        {canViewSettings(user?.role) ? (
          <Card padded={false}>
            <ListRow
              left={<Settings size={20} color={theme.colors.brand[600]} />}
              title="Ajustes de la tienda"
              subtitle="Datos, vitrina, equipo y plan: en la web"
              right={<ExternalLink size={18} color={theme.colors.text.muted} />}
              onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/dashboard/settings`)}
              testID="more-settings"
            />
          </Card>
        ) : null}

        <Card padded={false}>
          <ListRow
            left={<UserX size={20} color={theme.colors.status.danger} />}
            title="Borrar mi cuenta"
            subtitle={deletionRequested(user) && user?.role === "owner" ? "Pedido en curso: ver o cancelar" : "Pedirlo, con 30 días para cancelar"}
            onPress={() => router.push("/borrar-cuenta")}
            testID="more-delete-account"
          />
        </Card>

        <Button
          title="Abrir en la web"
          variant="secondary"
          icon={<ExternalLink size={18} color={theme.colors.text.strong} />}
          accessibilityHint="Caja, ventas y configuración completas"
          onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/dashboard`)}
        />
        <Button
          title="Cerrar sesión"
          variant="danger"
          icon={<LogOut size={18} color={theme.colors.status.danger} />}
          loading={leaving}
          onPress={() => void confirmLogout()}
          testID="logout"
        />
        <AppText variant="caption" style={styles.center}>
          Versión {APP_VERSION}
        </AppText>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.sm },
  center: { textAlign: "center" },
});
