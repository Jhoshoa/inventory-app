import { ORDER_TABS, orderLine, relativeTime, statusCounts, type OrderTab } from "@inventory/core/orders/list";
import type { StorefrontRequestResponse } from "@inventory/core/orders/types";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { canManageSettings } from "@inventory/core/auth";
import { Inbox } from "lucide-react-native";
import { useState } from "react";
import { Pressable, RefreshControl, Share, StyleSheet, View } from "react-native";
import { useOrders, usePendingOrders } from "@/data/queries/orders";
import { useStore } from "@/data/queries/store";
import { storefrontUrl } from "@/features/store-settings/StorefrontScreen";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { AppText, Banner, EmptyState, SkeletonRows, theme } from "@/ui";
import { OrderBadges } from "./OrderBadges";

/**
 * Pedidos de la vitrina (tablero P07 en el celular): pendientes primero, contactados,
 * cerrados o todos. Toca uno para escribirle al cliente, cambiar el estado o cobrarlo.
 */
export function OrdersScreen() {
  const router = useRouter();
  const fmt = useStoreFormat();
  const online = useIsOnline();
  const offline = online === false;
  const [tab, setTab] = useState<OrderTab>("pending");
  const list = useOrders(tab, !offline);
  const pending = usePendingOrders(!offline);
  const role = useSession((state) => state.user?.role);
  const store = useStore(!offline).data;
  const slug = store?.storefront_enabled && store.storefront_slug ? store.storefront_slug : null;
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const first = list.data?.pages[0];
  const counts = first ? statusCounts(first) : null;
  // "hace 25 min" se cuenta desde que llegó la lista (se renueva al tirar hacia abajo).
  const now = list.dataUpdatedAt;

  if (offline && !list.data) {
    return <EmptyState title="Sin conexión" body="Los pedidos de la vitrina se ven con internet." />;
  }

  const count = (key: OrderTab) => (key === "all" ? undefined : key === "pending" ? (counts?.pending ?? pending.data ?? undefined) : counts?.[key]);

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <AppText variant="body" tone="muted">
          Lo que te piden desde tu catálogo
        </AppText>
        {/* Como la web: pestañas en fichas, con el número al lado ("Pendientes · 2"). */}
        <View style={styles.tabs} accessibilityRole="tablist" accessibilityLabel="Estado del pedido">
          {ORDER_TABS.map(({ value, label }) => {
            // Los cerrados no llevan número (solo crecen).
            const n = value === "closed" ? undefined : count(value);
            const active = tab === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={n ? `${label}, ${n}` : label}
                onPress={() => setTab(value)}
                style={[styles.tab, active && styles.tabActive]}
                testID={`orders-${value}`}
              >
                <AppText variant="label" style={{ color: active ? theme.colors.text.inverse : theme.colors.text.body }} numberOfLines={1}>
                  {n ? `${label} · ${n}` : label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        {offline ? (
          <Banner variant="offline" title="Sin conexión">
            Lo que ves puede no estar al día.
          </Banner>
        ) : null}
      </View>

      {list.isPending ? (
        <View style={styles.padded}>
          <SkeletonRows rows={5} />
        </View>
      ) : list.isError && items.length === 0 ? (
        <EmptyState title="No se pudieron cargar" body={list.error.message} actionLabel="Reintentar" onAction={() => void list.refetch()} />
      ) : (
        <FlashList
          data={items}
          keyExtractor={(item) => item.id}
          ItemSeparatorComponent={() => <View style={styles.gap} />}
          contentContainerStyle={styles.listContent}
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
          }}
          refreshControl={
            <RefreshControl
              refreshing={list.isRefetching && !list.isFetchingNextPage}
              onRefresh={() => {
                void list.refetch();
                void pending.refetch();
              }}
              colors={[theme.colors.brand[600]]}
              tintColor={theme.colors.brand[600]}
            />
          }
          ListEmptyComponent={
            <EmptyOrders
              tab={tab}
              slug={slug}
              canManageCatalog={canManageSettings(role)}
              onActivate={() => router.push("/ajustes/vitrina")}
            />
          }
          renderItem={({ item }) => <Row order={item} now={now} timeZone={fmt.locale.timezone} total={item.total ? fmt.formatCurrency(item.total) : null} onPress={() => router.push(`/pedidos/${item.id}`)} />}
        />
      )}
    </View>
  );
}

function EmptyOrders({ tab, slug, canManageCatalog, onActivate }: { tab: OrderTab; slug: string | null; canManageCatalog: boolean; onActivate: () => void }) {
  const title =
    tab === "pending" ? "No tienes pedidos por responder" : tab === "contacted" ? "Sin pedidos contactados" : tab === "closed" ? "Sin pedidos cerrados" : "Todavía no llegaron pedidos";
  const share = tab === "pending" || tab === "all";
  return (
    <EmptyState
      icon={<Inbox size={32} color={theme.colors.text.muted} />}
      title={title}
      body={share ? "Comparte tu catálogo para que te lleguen pedidos." : undefined}
      actionLabel={share ? (slug ? "Compartir link" : canManageCatalog ? "Activar el catálogo" : undefined) : undefined}
      onAction={
        share ? (slug ? () => void Share.share({ message: `Mira mi catálogo: ${storefrontUrl(slug)}` }) : canManageCatalog ? onActivate : undefined) : undefined
      }
    />
  );
}

/** Como la web en el celular: cada pedido en su tarjeta (cliente y hace cuánto, lo pedido y el total, estado y pago). */
function Row({ order, now, timeZone, total, onPress }: { order: StorefrontRequestResponse; now: number; timeZone: string; total: string | null; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Pedido de ${order.customer_name}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      testID={`order-${order.id}`}
    >
      <View style={styles.line}>
        <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
          {order.customer_name}
        </AppText>
        <AppText variant="caption">{relativeTime(order.created_at, now, timeZone)}</AppText>
      </View>
      <View style={styles.line}>
        <AppText variant="caption" numberOfLines={1} style={styles.flex}>
          {orderLine(order)}
        </AppText>
        {total ? <AppText variant="money">{total}</AppText> : null}
      </View>
      <View style={styles.start}>
        <OrderBadges order={order} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { padding: theme.space.lg, gap: theme.space.md },
  padded: { paddingHorizontal: theme.space.lg },
  listContent: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.xxl },
  gap: { height: theme.space.sm },
  pressed: { opacity: 0.7 },
  start: { alignSelf: "flex-start" },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tab: {
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: theme.space.md,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    backgroundColor: theme.colors.app.surface,
  },
  tabActive: { borderColor: theme.colors.text.strong, backgroundColor: theme.colors.text.strong },
  card: {
    gap: 6,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    backgroundColor: theme.colors.app.surface,
  },
  line: { flexDirection: "row", alignItems: "baseline", gap: theme.space.md },
});
