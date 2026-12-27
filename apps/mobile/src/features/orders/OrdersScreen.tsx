import { ORDER_TABS, orderLine, relativeTime, statusCounts, type OrderTab } from "@inventory/core/orders/list";
import type { StorefrontRequestResponse } from "@inventory/core/orders/types";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { ShoppingBag } from "lucide-react-native";
import { useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useOrders, usePendingOrders } from "@/data/queries/orders";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { AppText, Banner, EmptyState, ListRow, Separator, SkeletonRows, theme } from "@/ui";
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
        <View style={styles.segment} accessibilityRole="tablist">
          {ORDER_TABS.map(({ value, label }) => {
            const n = count(value);
            const active = tab === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={n ? `${label}, ${n}` : label}
                onPress={() => setTab(value)}
                style={[styles.segmentItem, active && styles.segmentActive]}
                testID={`orders-${value}`}
              >
                <AppText variant="label" tone={active ? "strong" : "muted"} numberOfLines={1}>
                  {label}
                </AppText>
                {n ? (
                  <AppText variant="caption" tone={active ? "strong" : "muted"}>
                    {n}
                  </AppText>
                ) : null}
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
          ItemSeparatorComponent={Separator}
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
            <EmptyState
              icon={<ShoppingBag size={32} color={theme.colors.brand[600]} />}
              title={tab === "pending" ? "No hay pedidos pendientes" : "No hay pedidos acá"}
              body={tab === "pending" ? "Los pedidos de tu vitrina en línea aparecen acá." : undefined}
            />
          }
          renderItem={({ item }) => <Row order={item} now={now} timeZone={fmt.locale.timezone} total={item.total ? fmt.formatCurrency(item.total) : null} onPress={() => router.push(`/pedidos/${item.id}`)} />}
        />
      )}
    </View>
  );
}

function Row({ order, now, timeZone, total, onPress }: { order: StorefrontRequestResponse; now: number; timeZone: string; total: string | null; onPress: () => void }) {
  return (
    <ListRow
      title={order.customer_name}
      subtitle={`${orderLine(order)} · ${relativeTime(order.created_at, now, timeZone)}`}
      subtitleLines={2}
      right={
        <View style={styles.right}>
          {total ? <AppText variant="money">{total}</AppText> : null}
          <OrderBadges order={order} />
        </View>
      }
      onPress={onPress}
      accessibilityLabel={`Pedido de ${order.customer_name}`}
      testID={`order-${order.id}`}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { padding: theme.space.lg, gap: theme.space.md },
  padded: { paddingHorizontal: theme.space.lg },
  listContent: { paddingBottom: theme.space.xxl },
  right: { alignItems: "flex-end", gap: 4 },
  segment: { flexDirection: "row", gap: 4, padding: 4, borderRadius: theme.radius.control, backgroundColor: theme.colors.app.surfaceMuted },
  segmentItem: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.control, paddingHorizontal: 2 },
  segmentActive: { backgroundColor: theme.colors.app.surface },
});
