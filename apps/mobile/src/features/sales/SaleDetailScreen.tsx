import { canVoidThisSale } from "@inventory/core/auth";
import { businessDateKey, paymentLabel, saleReceiptText, saleUnits, saleWhen, shortSaleId, VOID_REASONS } from "@inventory/core/sales/list";
import { discountLabel, VOID_REASON_MAX, validateVoidSale } from "@inventory/core/sales/schemas";
import type { Sale } from "@inventory/core/sales/types";
import { Stack, useLocalSearchParams } from "expo-router";
import { Share2 } from "lucide-react-native";
import { type ComponentRef, useRef, useState } from "react";
import { RefreshControl, ScrollView, Share, StyleSheet, View } from "react-native";
import { ApiError } from "@/data/api/errors";
import { useSale, useVoidSale } from "@/data/queries/sales";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { peekDeviceId } from "@/session/secureStorage";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Badge, Banner, Button, Card, Chip, ChipRow, EmptyState, Skeleton, TextField, theme } from "@/ui";
import { saleOriginLabel } from "./salesView";

/**
 * Una venta registrada: productos, descuento, total, cómo se pagó y quién vendió. Se
 * comparte el recibo (WhatsApp u otra app) y, si la API lo permite, se anula con razón.
 */
export function SaleDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const fmt = useStoreFormat();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const offline = online === false;
  const sale = useSale(id, !offline);
  const [voiding, setVoiding] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  if (offline && !sale.data) {
    return <EmptyState title="Sin conexión" body="Para ver la venta necesitas internet." />;
  }
  if (sale.isPending) {
    return (
      <View style={styles.content}>
        <Skeleton height={80} radius={theme.radius.card} />
        <Skeleton height={180} radius={theme.radius.card} />
      </View>
    );
  }
  if (!sale.data) {
    return (
      <EmptyState
        title="No se pudo cargar la venta"
        body={sale.error?.message ?? "Intenta de nuevo."}
        actionLabel="Reintentar"
        onAction={() => void sale.refetch()}
      />
    );
  }

  const item = sale.data;
  const zone = fmt.locale.timezone;
  const today = businessDateKey(new Date(), zone);
  const voided = item.status === "voided";
  const canVoid = canVoidThisSale(item, user?.role) && accessLevel(user) === "full";
  const discount = Number(item.discount_amount);

  async function share() {
    const text = saleReceiptText(item, user?.store_name ?? "", today, fmt.formatCurrencyText, zone);
    await Share.share({ message: text }).catch(() => undefined);
  }

  return (
    <ScrollView
      ref={scroll}
      // El panel de anular crece al final: lo llevamos a la vista para que el botón no quede escondido.
      onContentSizeChange={() => {
        if (voiding) scroll.current?.scrollToEnd({ animated: true });
      }}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={sale.isRefetching} onRefresh={() => void sale.refetch()} colors={[theme.colors.brand[600]]} tintColor={theme.colors.brand[600]} />}
    >
      <Stack.Screen options={{ title: `Venta ${shortSaleId(item.id)}` }} />
      <Card style={styles.gap}>
        <View style={styles.titleRow}>
          <AppText variant="display" style={voided ? styles.struck : undefined} testID="sale-total">
            {fmt.formatCurrency(item.total)}
          </AppText>
          <Badge label={voided ? "Anulada" : "Completada"} tone={voided ? "danger" : "success"} />
        </View>
        <AppText variant="caption">{[saleWhen(item.created_at, today, zone), item.created_by_name].filter(Boolean).join(" · ")}</AppText>
      </Card>

      {notice ? (
        <Banner variant={notice.tone} title={notice.tone === "success" ? "Listo" : "No se pudo anular"}>
          {notice.text}
        </Banner>
      ) : null}

      {voided ? (
        <Banner variant="danger" title={`Anulada${item.voided_at ? ` ${saleWhen(item.voided_at, today, zone).replace(/^(Hoy|Ayer)/, (d) => d.toLowerCase())}` : ""}${item.voided_by_name ? ` por ${item.voided_by_name}` : ""}`}>
          {`Razón: ${item.void_reason?.trim() || "Sin razón registrada"}`}
        </Banner>
      ) : null}

      <Card style={styles.gap}>
        <AppText variant="heading">Productos</AppText>
        {item.items.length === 0 ? <AppText variant="body">Sin productos</AppText> : null}
        {item.items.map((line) => (
          <View key={line.product_id} style={styles.line}>
            <View style={styles.flex}>
              <AppText variant="bodyStrong" style={voided ? styles.struck : undefined}>
                {line.product_name}
              </AppText>
              <AppText variant="caption">
                × {line.quantity} · {fmt.formatAmount(line.unit_price)}
              </AppText>
            </View>
            <AppText variant="money">{fmt.formatAmount(line.subtotal)}</AppText>
          </View>
        ))}
        <View style={styles.totals}>
          {discount > 0 ? (
            <>
              <Row label="Subtotal" value={fmt.formatCurrency(item.subtotal)} />
              <Row label={discountLabel(item)} value={`− ${fmt.formatCurrency(discount)}`} tone="success" />
            </>
          ) : null}
          <Row label="Total" value={fmt.formatCurrency(item.total)} strong />
        </View>
      </Card>

      <Card style={styles.gap}>
        <Row label="Pago" value={paymentLabel(item.payment_method)} />
        <Row label="Cliente" value={item.customer_name?.trim() || "—"} />
        <Row label="Registrada" value={saleOriginLabel(item.device_id, peekDeviceId())} />
        {item.synced_by_name ? <Row label="Enviada por" value={item.synced_by_name} /> : null}
      </Card>

      {/* Un recibo anulado no se comparte: el texto no dice que se anuló y el cliente lo tomaría como válido. */}
      {voided ? null : (
        <Button title="Compartir recibo" variant="secondary" icon={<Share2 size={18} color={theme.colors.text.strong} />} onPress={() => void share()} testID="sale-share" />
      )}

      {canVoid && !voided ? (
        voiding ? (
          <VoidPanel
            sale={item}
            offline={offline}
            onCancel={() => setVoiding(false)}
            onDone={(text, tone) => {
              setVoiding(false);
              setNotice({ tone, text });
            }}
            onConflict={() => void sale.refetch()}
          />
        ) : (
          <Button title="Anular venta" variant="danger" onPress={() => setVoiding(true)} disabled={offline} testID="sale-void" />
        )
      ) : null}
    </ScrollView>
  );
}

/** La razón es obligatoria; los chips la llenan. 409/403: ya anulada o ya no se puede, se vuelve a leer. */
function VoidPanel({
  sale,
  offline,
  onCancel,
  onDone,
  onConflict,
}: {
  sale: Sale;
  offline: boolean;
  onCancel: () => void;
  onDone: (text: string, tone: "success" | "danger") => void;
  onConflict: () => void;
}) {
  const fmt = useStoreFormat();
  const mutation = useVoidSale();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const units = saleUnits(sale);

  async function confirm() {
    const invalid = validateVoidSale(reason).reason;
    if (invalid) {
      setError(invalid);
      return;
    }
    try {
      await mutation.mutateAsync({ id: sale.id, reason });
      onDone("Venta anulada. El stock volvió a sus lotes.", "success");
    } catch (failure) {
      if (failure instanceof ApiError && (failure.status === 409 || failure.status === 403)) {
        onDone(failure.message, "danger");
        onConflict();
        return;
      }
      setError(failure instanceof ApiError ? failure.message : "No se pudo anular. Revisa tu conexión.");
    }
  }

  return (
    <Card style={styles.gap} testID="void-panel">
      <AppText variant="heading">¿Anular la venta de {fmt.formatCurrency(sale.total)}?</AppText>
      <AppText variant="body">
        {units === 1 ? "La unidad vuelve" : `Las ${units} unidades vuelven`} al stock (a sus mismos lotes) y la venta queda como anulada en reportes. No se puede deshacer.
      </AppText>
      <ChipRow label="Razones rápidas">
        {VOID_REASONS.map((option) => (
          <Chip
            key={option}
            label={option}
            active={reason.trim() === option}
            onPress={() => {
              setReason(option);
              setError(undefined);
            }}
          />
        ))}
      </ChipRow>
      <TextField
        label="Razón"
        value={reason}
        onChangeText={(text) => {
          setReason(text);
          setError(undefined);
        }}
        maxLength={VOID_REASON_MAX}
        multiline
        error={error}
        testID="void-reason"
      />
      <Button title="Anular venta" variant="danger" loading={mutation.isPending} disabled={offline} onPress={() => void confirm()} testID="void-confirm" />
      <Button title="No anular" variant="ghost" disabled={mutation.isPending} onPress={onCancel} />
    </Card>
  );
}

function Row({ label, value, strong = false, tone }: { label: string; value: string; strong?: boolean; tone?: "success" }) {
  return (
    <View style={styles.line}>
      <AppText variant={strong ? "bodyStrong" : "body"} tone={tone ?? (strong ? "strong" : "muted")}>
        {label}
      </AppText>
      <AppText variant={strong ? "heading" : "bodyStrong"} tone={tone} style={styles.value}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.sm },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.md },
  line: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: theme.space.md },
  flex: { flex: 1 },
  totals: { borderTopWidth: 1, borderStyle: "dashed", borderTopColor: theme.colors.app.borderStrong, paddingTop: theme.space.sm, gap: theme.space.xs },
  value: { flexShrink: 1, textAlign: "right" },
  struck: { textDecorationLine: "line-through", color: theme.colors.text.muted },
});
