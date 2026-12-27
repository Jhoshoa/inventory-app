import { STATUS_LABEL } from "@inventory/core/orders/list";
import type { StorefrontRequestResponse, StorefrontRequestStatus } from "@inventory/core/orders/types";
import { StyleSheet, View } from "react-native";
import { Badge } from "@/ui";

const TONE: Record<StorefrontRequestStatus, "warning" | "brand" | "neutral"> = {
  pending: "warning",
  contacted: "brand",
  closed: "neutral",
};

/** Estado del pedido y, si ya pagó, "Pagado" (los mismos colores que la web). */
export function OrderBadges({ order }: { order: Pick<StorefrontRequestResponse, "status" | "payment_confirmed"> }) {
  return (
    <View style={styles.row}>
      <Badge label={STATUS_LABEL[order.status]} tone={TONE[order.status]} />
      {order.payment_confirmed ? <Badge label="Pagado" tone="success" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" },
});
