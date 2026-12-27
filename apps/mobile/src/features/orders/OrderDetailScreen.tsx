import { formatPhone } from "@inventory/core/format";
import { customerWhatsappMessage, DELIVERY_LABEL, receivedAt, STATUS_LABEL, STATUS_ORDER, toPosOrder, whatsappToHref } from "@inventory/core/orders/list";
import type { StorefrontRequestResponse, StorefrontRequestStatus } from "@inventory/core/orders/types";
import { useLocalSearchParams, useRouter } from "expo-router";
import { MessageCircle, ShoppingCart } from "lucide-react-native";
import { useState } from "react";
import { Alert, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, View } from "react-native";
import { ApiError } from "@/data/api/errors";
import { useOrder, useUpdateOrder, type OrderChange } from "@/data/queries/orders";
import { usePosCart } from "@/features/pos/cartStore";
import { chargeOrder } from "@/features/pos/orderStore";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { sessionScope, useSession } from "@/session/sessionStore";
import { AppText, Banner, Button, Card, EmptyState, Skeleton, theme } from "@/ui";
import { OrderBadges } from "./OrderBadges";

/**
 * Un pedido de la vitrina: lo que pidió y el total, la entrega y la nota, WhatsApp con el
 * pedido escrito (al volver sugiere "Contactado"), el estado, el pago y Cobrar en Vender.
 */
export function OrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const fmt = useStoreFormat();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const offline = online === false;
  const order = useOrder(id, !offline);
  const update = useUpdateOrder();
  const [suggestContacted, setSuggestContacted] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  if (!order.data) {
    if (order.isPending && !offline) {
      return (
        <View style={styles.content}>
          <Skeleton height={90} radius={theme.radius.card} />
          <Skeleton height={200} radius={theme.radius.card} />
        </View>
      );
    }
    return (
      <EmptyState
        title={offline ? "Sin conexión" : "No se pudo cargar el pedido"}
        body={offline ? "Para ver el pedido necesitas internet." : (order.error?.message ?? "Intenta de nuevo.")}
        actionLabel={offline ? undefined : "Reintentar"}
        onAction={offline ? undefined : () => void order.refetch()}
      />
    );
  }

  const item = order.data;
  const zone = fmt.locale.timezone;
  const canCharge = item.status !== "closed" && toPosOrder(item).items.some((line) => line.productId);
  const busy = update.isPending;

  async function change(next: OrderChange, done: (o: StorefrontRequestResponse) => string) {
    setNotice(null);
    try {
      const result = await update.mutateAsync(next);
      setSuggestContacted(false);
      setNotice({ tone: "success", text: done(result) });
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof ApiError ? error.message : "No se pudo guardar. Revisa tu conexión." });
    }
  }

  function setStatus(status: StorefrontRequestStatus) {
    if (busy || status === item.status) return;
    void change({ id: item.id, status }, () => (status === "closed" ? "Pedido cerrado" : `Pedido marcado como ${STATUS_LABEL[status].toLowerCase()}`));
  }

  async function writeToCustomer() {
    const href = whatsappToHref(item.customer_phone, customerWhatsappMessage(item, user?.store_name ?? "", fmt.formatCurrencyText));
    try {
      await Linking.openURL(href);
      if (item.status === "pending") setSuggestContacted(true);
    } catch {
      setNotice({ tone: "danger", text: "No se pudo abrir WhatsApp en este teléfono." });
    }
  }

  async function charge() {
    const scope = sessionScope(user);
    if (!scope) return;
    const result = await chargeOrder(item, scope);
    if (result.added === 0) {
      Alert.alert("No se pudo armar la venta", [...result.notes, "Agrega los productos a mano en Vender."].join("\n"));
      return;
    }
    if (result.notes.length > 0) Alert.alert("Revisa la venta", result.notes.join("\n"));
    router.navigate("/vender");
  }

  function confirmCharge() {
    if (usePosCart.getState().items.length === 0) {
      void charge();
      return;
    }
    Alert.alert("¿Cambiar la venta actual?", "En Vender hay una venta a medio armar. Se reemplaza por este pedido.", [
      { text: "No", style: "cancel" },
      { text: "Sí, cambiar", onPress: () => void charge() },
    ]);
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={order.isRefetching} onRefresh={() => void order.refetch()} colors={[theme.colors.brand[600]]} tintColor={theme.colors.brand[600]} />}
    >
      <Card style={styles.gap}>
        <View style={styles.titleRow}>
          <AppText variant="title" accessibilityRole="header" style={styles.flex}>
            {item.customer_name}
          </AppText>
          <OrderBadges order={item} />
        </View>
        <AppText variant="caption">
          {formatPhone(item.customer_phone)} · {receivedAt(item.created_at, order.dataUpdatedAt, zone)}
        </AppText>
      </Card>

      {notice ? (
        <Banner variant={notice.tone} title={notice.tone === "success" ? "Listo" : "No se pudo guardar"}>
          {notice.text}
        </Banner>
      ) : null}
      {offline ? (
        <Banner variant="offline" title="Sin conexión">
          Para cambiar el estado o el pago necesitas internet.
        </Banner>
      ) : null}

      <Card style={styles.gap}>
        {item.items.length > 0 ? (
          <>
            {item.items.map((line, index) => (
              <View key={`${line.product_id ?? line.product_name}-${index}`} style={styles.line}>
                <AppText variant="bodyStrong" style={styles.flex}>
                  {line.product_name} <AppText variant="caption">× {line.quantity}</AppText>
                </AppText>
                <AppText variant="money">{fmt.formatAmount(line.line_total)}</AppText>
              </View>
            ))}
            {item.total ? (
              <View style={[styles.line, styles.total]}>
                <AppText variant="bodyStrong">Total</AppText>
                <AppText variant="heading" testID="order-total">
                  {fmt.formatCurrency(item.total)}
                </AppText>
              </View>
            ) : null}
          </>
        ) : (
          <AppText variant="body">Consulta por {item.product_name}</AppText>
        )}
        {item.delivery_method || item.note ? (
          <View style={styles.muted}>
            {item.delivery_method ? <AppText variant="bodyStrong">{DELIVERY_LABEL[item.delivery_method]}</AppText> : null}
            {item.note ? <AppText variant="body">Nota: “{item.note}”</AppText> : null}
          </View>
        ) : null}
      </Card>

      <Button title="Escribir por WhatsApp" icon={<MessageCircle size={18} color={theme.colors.text.inverse} />} onPress={() => void writeToCustomer()} testID="order-whatsapp" />
      {suggestContacted && item.status === "pending" ? (
        <Banner variant="info" title="¿Ya le escribiste?" actionLabel="Marcar como contactado" onAction={() => setStatus("contacted")}>
          Así sale de Pendientes.
        </Banner>
      ) : null}

      <Card style={styles.gap}>
        <AppText variant="label" tone="strong" nativeID="order-status-label">
          Estado
        </AppText>
        <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabelledBy="order-status-label">
          {STATUS_ORDER.map((status) => {
            const checked = item.status === status;
            return (
              <Pressable
                key={status}
                accessibilityRole="radio"
                accessibilityState={{ checked, disabled: busy || offline }}
                disabled={busy || offline}
                onPress={() => setStatus(status)}
                style={[styles.segmentItem, checked && styles.segmentActive]}
                testID={`order-status-${status}`}
              >
                <AppText variant="bodyStrong" tone={checked ? "strong" : "muted"}>
                  {STATUS_LABEL[status]}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.line}>
          <AppText variant="bodyStrong" nativeID="order-paid-label">
            Pago recibido
          </AppText>
          <Switch
            value={item.payment_confirmed}
            disabled={busy || offline}
            onValueChange={(paid) => void change({ id: item.id, paymentConfirmed: paid }, () => (paid ? "Pago recibido" : "Pago desmarcado"))}
            accessibilityLabelledBy="order-paid-label"
            trackColor={{ true: theme.colors.brand[600], false: theme.colors.app.borderStrong }}
            testID="order-paid"
          />
        </View>
      </Card>

      {canCharge ? (
        <Button title="Cobrar en Vender" variant="secondary" icon={<ShoppingCart size={18} color={theme.colors.text.strong} />} onPress={confirmCharge} testID="order-charge" />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.sm },
  flex: { flex: 1 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: theme.space.md },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.md },
  total: { borderTopWidth: 1, borderStyle: "dashed", borderTopColor: theme.colors.app.borderStrong, paddingTop: theme.space.sm },
  muted: { backgroundColor: theme.colors.app.surfaceMuted, borderRadius: theme.radius.control, padding: theme.space.md, gap: theme.space.xs },
  segment: { flexDirection: "row", gap: 4, padding: 4, borderRadius: theme.radius.control, backgroundColor: theme.colors.app.surfaceMuted },
  segmentItem: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.control },
  segmentActive: { backgroundColor: theme.colors.app.surface },
});
