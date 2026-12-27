import { canOpenCloseStore } from "@inventory/core/auth";
import { useRouter } from "expo-router";
import { AlertTriangle, ArrowRightLeft, ChevronRight, PackageX, Receipt, ShoppingBag, Wallet } from "lucide-react-native";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useDashboardSummary, useStoreDay } from "@/data/queries/home";
import { usePendingOrders } from "@/data/queries/orders";
import { useTransferSummary } from "@/data/queries/transfers";
import { SessionBanners } from "@/features/sync/SessionBanners";
import { greeting, PAYMENT_LABELS, useStoreFormat, zoneCity } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { AppText, Badge, Banner, Card, Skeleton, theme } from "@/ui";

/** Inicio: caja, ventas de hoy, lo que espera (pedidos, transferencias), alertas de stock y últimas ventas. */
export function HomeScreen() {
  const user = useSession((state) => state.user);
  const fmt = useStoreFormat();
  const router = useRouter();
  const summary = useDashboardSummary();
  const storeDay = useStoreDay();
  const [refreshing, setRefreshing] = useState(false);
  const transfers = useTransferSummary();
  const orders = usePendingOrders();
  const owner = canOpenCloseStore(user?.role);
  const firstName = (user?.full_name || "").split(" ")[0];
  const today = new Date().toISOString();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.allSettled([summary.refetch(), storeDay.refetch(), transfers.refetch(), orders.refetch()]);
    setRefreshing(false);
  }, [summary, storeDay, transfers, orders]);

  const data = summary.data;
  // El backend cuenta "poco stock" como stock <= mínimo (incluye los agotados): acá van aparte, como en el filtro.
  const outCount = data?.out_of_stock_count ?? 0;
  const lowCount = Math.max(0, (data?.low_stock_count ?? 0) - outCount);
  const day = storeDay.data;
  const error = summary.error ?? storeDay.error;
  const incoming = transfers.data?.incoming ?? 0;
  const pendingOrders = orders.data ?? 0;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.brand[600]]} tintColor={theme.colors.brand[600]} />}
      >
        <View>
          <AppText variant="caption">{fmt.formatDateLong(today)}</AppText>
          <AppText variant="title" accessibilityRole="header">
            Inicio
          </AppText>
          <AppText variant="body" tone="muted">
            {greeting(new Date(), fmt.timeZone)}
            {firstName ? `, ${firstName}` : ""}. {user?.store_name ?? ""}
            {user?.branch_name && (user?.branches_count ?? 0) > 1 ? ` · ${user.branch_name}` : ""}
          </AppText>
        </View>

        <SessionBanners />

        {error && !data ? (
          <Banner variant="danger" title="No se pudo cargar el Inicio" actionLabel="Reintentar" onAction={onRefresh}>
            {error.message}
          </Banner>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityHint={owner ? "Abre la caja: abrir, movimientos y cierre" : "Abre la caja"}
          onPress={() => router.push("/caja")}
          style={({ pressed }) => pressed && styles.pressed}
          testID="home-cash"
        >
        <Card style={styles.row}>
          <View style={[styles.icon, { backgroundColor: day?.status === "open" ? theme.colors.status.successBg : theme.colors.app.surfaceMuted }]}>
            <Wallet size={22} color={day?.status === "open" ? theme.colors.status.success : theme.colors.text.muted} />
          </View>
          <View style={styles.flex}>
            {storeDay.isPending ? (
              <>
                <Skeleton width="50%" height={18} />
                <Skeleton width="70%" height={13} style={styles.gapTop} />
              </>
            ) : (
              <>
                <AppText variant="heading">{day?.status === "open" ? "Caja abierta" : "Caja cerrada"}</AppText>
                <AppText variant="caption">
                  {day?.status === "open" && day.opened_at
                    ? `Desde ${fmt.formatTimeShort(day.opened_at)} · ${zoneCity(fmt.timeZone)}`
                    : owner
                      ? "Tócala para abrirla y empezar a vender."
                      : "Pídele al dueño o encargado que la abra."}
                </AppText>
              </>
            )}
          </View>
          <ChevronRight size={20} color={theme.colors.text.muted} />
        </Card>
        </Pressable>

        <Card>
          <AppText variant="label">Ventas de hoy</AppText>
          {summary.isPending ? (
            <>
              <Skeleton width="60%" height={30} style={styles.gapTop} />
              <Skeleton width="30%" height={14} style={styles.gapTop} />
            </>
          ) : (
            <>
              <AppText variant="display" style={[styles.gapTop, styles.money]} accessibilityLabel={`Ventas de hoy: ${fmt.formatCurrency(data?.sales_today_total ?? 0)}`}>
                {fmt.formatCurrency(data?.sales_today_total ?? 0)}
              </AppText>
              <AppText variant="caption">
                {data?.sales_today_count === 1 ? "1 venta" : `${data?.sales_today_count ?? 0} ventas`}
              </AppText>
            </>
          )}
          <Pressable
            accessibilityRole="link"
            onPress={() => router.push("/reportes")}
            style={styles.reportLink}
            hitSlop={8}
            testID="home-report"
          >
            <AppText variant="bodyStrong" tone="brand">
              Ver reporte
            </AppText>
          </Pressable>
        </Card>

        {pendingOrders > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Abre los pedidos pendientes"
            onPress={() => router.push("/pedidos")}
            style={({ pressed }) => pressed && styles.pressed}
            testID="home-orders"
          >
            <Card style={styles.row}>
              <View style={[styles.icon, { backgroundColor: theme.colors.status.warningBg }]}>
                <ShoppingBag size={22} color={theme.colors.status.warning} />
              </View>
              <View style={styles.flex}>
                <AppText variant="heading">{pendingOrders === 1 ? "1 pedido pendiente" : `${pendingOrders} pedidos pendientes`}</AppText>
                <AppText variant="caption">De tu vitrina en línea: escríbele al cliente.</AppText>
              </View>
              <ChevronRight size={20} color={theme.colors.text.muted} />
            </Card>
          </Pressable>
        ) : null}

        {incoming > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Abre las transferencias por recibir"
            onPress={() => router.push("/transferencias")}
            style={({ pressed }) => pressed && styles.pressed}
            testID="home-transfers"
          >
            <Card style={styles.row}>
              <View style={[styles.icon, { backgroundColor: theme.colors.status.warningBg }]}>
                <ArrowRightLeft size={22} color={theme.colors.status.warning} />
              </View>
              <View style={styles.flex}>
                <AppText variant="heading">{incoming === 1 ? "1 transferencia por recibir" : `${incoming} transferencias por recibir`}</AppText>
                <AppText variant="caption">Revisa lo que llegó y confírmalo.</AppText>
              </View>
              <ChevronRight size={20} color={theme.colors.text.muted} />
            </Card>
          </Pressable>
        ) : null}

        {data && (lowCount > 0 || outCount > 0) ? (
          <View style={styles.alerts}>
            {outCount > 0 ? (
              <Pressable
                style={styles.flex}
                accessibilityRole="button"
                accessibilityHint="Abre Productos con este filtro"
                onPress={() => router.push({ pathname: "/(app)/(tabs)/productos", params: { stock: "out" } })}
              >
                <Card style={styles.alert}>
                  <PackageX size={20} color={theme.colors.status.danger} />
                  <AppText variant="bodyStrong">
                    {outCount === 1 ? "1 agotado" : `${outCount} agotados`}
                  </AppText>
                </Card>
              </Pressable>
            ) : null}
            {lowCount > 0 ? (
              <Pressable
                style={styles.flex}
                accessibilityRole="button"
                accessibilityHint="Abre Productos con este filtro"
                onPress={() => router.push({ pathname: "/(app)/(tabs)/productos", params: { stock: "low" } })}
              >
                <Card style={styles.alert}>
                  <AlertTriangle size={20} color={theme.colors.status.warning} />
                  <AppText variant="bodyStrong">
                    {lowCount} con poco stock
                  </AppText>
                </Card>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <Card padded={false}>
          <View style={styles.sectionHeader}>
            <Receipt size={18} color={theme.colors.text.muted} />
            <AppText variant="heading">Últimas ventas</AppText>
          </View>
          {summary.isPending ? (
            <View style={styles.listPad}>
              <Skeleton height={16} />
              <Skeleton height={16} width="80%" />
            </View>
          ) : data?.latest_sales.length ? (
            data.latest_sales.slice(0, 5).map((sale) => (
              <Pressable
                key={sale.id}
                style={({ pressed }) => [styles.saleRow, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`Venta de ${fmt.formatCurrency(sale.total)} a las ${fmt.formatTimeShort(sale.created_at)}`}
                onPress={() => router.push(`/ventas/${sale.id}`)}
                testID={`home-sale-${sale.id}`}
              >
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">{fmt.formatTimeShort(sale.created_at)}</AppText>
                  <AppText variant="caption">{PAYMENT_LABELS[sale.payment_method] ?? sale.payment_method}</AppText>
                </View>
                {sale.status === "voided" ? <Badge label="Anulada" tone="danger" /> : null}
                <AppText variant="money">{fmt.formatCurrency(sale.total)}</AppText>
              </Pressable>
            ))
          ) : (
            <AppText variant="body" tone="muted" style={styles.listPad}>
              Todavía no hay ventas hoy.
            </AppText>
          )}
          {data?.latest_sales.length ? (
            <Pressable accessibilityRole="button" onPress={() => router.navigate("/ventas")} style={({ pressed }) => [styles.seeAll, pressed && styles.pressed]} testID="home-all-sales">
              <AppText variant="bodyStrong" tone="brand">
                Ver todas las ventas
              </AppText>
            </Pressable>
          ) : null}
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  reportLink: { alignSelf: "flex-start", marginTop: theme.space.sm, minHeight: 44, justifyContent: "center" },
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  seeAll: { minHeight: 48, alignItems: "center", justifyContent: "center", borderTopWidth: 1, borderTopColor: theme.colors.app.border },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  gapTop: { marginTop: theme.space.xs },
  money: { fontVariant: ["tabular-nums"] },
  alerts: { flexDirection: "row", gap: theme.space.md },
  alert: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: theme.space.sm, padding: theme.space.lg, paddingBottom: theme.space.sm },
  listPad: { padding: theme.space.lg, gap: theme.space.sm },
  saleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.app.border,
  },
});
