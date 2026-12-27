import {
  changeDue,
  PAYMENT_METHOD_LABEL,
  PAYMENT_METHODS,
  quickCashAmounts,
  receiptText,
  validateCheckout,
  type CartItem,
  type PaymentMethod,
} from "@inventory/core/pos";
import { useRouter } from "expo-router";
import { CheckCircle2, CloudOff, Minus, Plus, Share2, Trash2 } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { openCatalog } from "@/data/db/database";
import { useUpdateOrder } from "@/data/queries/orders";
import * as sync from "@/data/sync/syncEngine";
import { useStoreFormat } from "@/lib/format";
import { sessionScope, useSession } from "@/session/sessionStore";
import { AppText, Banner, Button, Card, TextField, theme } from "@/ui";
import { cartSummary, toPosProduct, usePosCart } from "./cartStore";
import { completeSale, type CheckoutResult } from "./checkout";
import { usePosOrder, type ChargingOrder } from "./orderStore";

interface Finished {
  result: Exclude<CheckoutResult, { kind: "rejected" }>;
  items: CartItem[];
  total: number;
  received: string;
  change: number;
  /** El pedido de la vitrina que se cobró (Cobrar en Vender), para ofrecer cerrarlo. */
  order: ChargingOrder | null;
}

/** Vuelve a leer del catálogo del teléfono el stock y precio de lo que está en la venta. */
async function refreshCartStock() {
  const scope = sessionScope(useSession.getState().user);
  if (!scope) return;
  const repo = await openCatalog(scope);
  const items = usePosCart.getState().items;
  const fresh = (await Promise.all(items.map((item) => repo.getById(item.product.id)))).flatMap((product) => (product ? [toPosProduct(product)] : []));
  usePosCart.getState().dispatch({ type: "syncProducts", products: fresh });
}

/** Cobrar: revisar la venta, cómo pagan, cuánto reciben y el cambio; después, el recibo. */
export function CheckoutScreen() {
  const router = useRouter();
  const fmt = useStoreFormat();
  const items = usePosCart((state) => state.items);
  const dispatch = usePosCart((state) => state.dispatch);
  const [payment, setPayment] = useState<PaymentMethod>("efectivo");
  const [received, setReceived] = useState("");
  // Cobrar en Vender: el cliente del pedido ya escrito (se puede cambiar).
  const [customer, setCustomer] = useState(() => usePosOrder.getState().order?.customerName ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [finished, setFinished] = useState<Finished | null>(null);

  const decimals = fmt.locale.currencyDecimals;
  const summary = cartSummary(items);
  const cash = payment === "efectivo";
  // Lo recibido se escribe como en el país ("5.000" en Chile son cinco mil).
  const due = cash ? changeDue(received, summary.total, decimals) : null;
  const quick = quickCashAmounts(summary.total, fmt.locale.currency);
  const missing = cash && due ? due.missing : 0;

  if (finished) return <SaleDone finished={finished} onNewSale={() => router.back()} />;

  async function confirm() {
    if (saving) return;
    setError(null);
    // El stock pudo cambiar con un sync mientras se armaba la venta: se lee de nuevo.
    await refreshCartStock();
    const current = usePosCart.getState().items;
    const errors = validateCheckout(current, payment);
    if (errors.items || errors.payment_method) {
      setError(errors.items ?? errors.payment_method ?? null);
      return;
    }
    if (missing > 0) {
      setError(`Faltan ${fmt.formatCurrency(missing)} para cubrir el total.`);
      return;
    }
    setSaving(true);
    try {
      const totals = cartSummary(current);
      const result = await completeSale(
        { queueSale: sync.queueSale, flushNow: sync.flushNow, getSale: sync.getSale, discardSale: sync.discardSale },
        { items: current, paymentMethod: payment, customerName: customer },
      );
      if (result.kind === "rejected") {
        setError(result.message);
        // Trae el stock real del servidor y lo muestra en la venta para ajustarla.
        await sync.syncNow();
        await refreshCartStock();
        return;
      }
      // Antes de vaciar la venta: al quedar vacía, Vender deja de mostrar el pedido.
      const order = usePosOrder.getState().order;
      setFinished({ result, items: current, total: totals.total, received, change: due?.change ?? 0, order });
      dispatch({ type: "clear" });
      usePosOrder.getState().set(null);
    } catch {
      Alert.alert("No se pudo guardar la venta", "Intenta de nuevo. Si sigue pasando, reinicia la app.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={["bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Card padded={false}>
            {items.length === 0 ? (
              <AppText variant="body" tone="muted" style={styles.empty}>
                La venta está vacía.
              </AppText>
            ) : (
              items.map((item, index) => (
                <View key={item.product.id} style={[styles.item, index > 0 && styles.itemBorder]}>
                  <View style={styles.flex}>
                    <AppText variant="bodyStrong" numberOfLines={2}>
                      {item.product.name}
                    </AppText>
                    <AppText variant="caption">
                      {fmt.formatCurrency(item.product.effective_price)} c/u · quedan {item.product.stock}
                    </AppText>
                  </View>
                  <View style={styles.stepper}>
                    <StepButton label={item.quantity === 1 ? `Quitar ${item.product.name}` : `Uno menos de ${item.product.name}`} onPress={() => dispatch({ type: "decrement", productId: item.product.id })}>
                      {item.quantity === 1 ? <Trash2 size={18} color={theme.colors.status.danger} /> : <Minus size={18} color={theme.colors.text.strong} />}
                    </StepButton>
                    <AppText variant="bodyStrong" style={styles.qty} accessibilityLabel={`${item.quantity} unidades`}>
                      {item.quantity}
                    </AppText>
                    <StepButton
                      label={`Uno más de ${item.product.name}`}
                      disabled={item.quantity >= item.product.stock}
                      onPress={() => dispatch({ type: "increment", productId: item.product.id })}
                    >
                      <Plus size={18} color={item.quantity >= item.product.stock ? theme.colors.text.disabled : theme.colors.text.strong} />
                    </StepButton>
                  </View>
                </View>
              ))
            )}
          </Card>

          <Card style={styles.gap}>
            {summary.discount > 0 ? (
              <>
                <Line label="Subtotal" value={fmt.formatCurrency(summary.subtotal)} />
                <Line label="Descuentos de producto" value={`− ${fmt.formatCurrency(summary.discount)}`} />
              </>
            ) : null}
            <View style={styles.totalRow}>
              <AppText variant="heading">Total</AppText>
              <AppText variant="display" style={styles.total} testID="checkout-total">
                {fmt.formatCurrency(summary.total)}
              </AppText>
            </View>
          </Card>

          <View style={styles.gap}>
            <AppText variant="label" tone="strong">
              ¿Cómo te pagan?
            </AppText>
            <View style={styles.chips} accessibilityRole="radiogroup">
              {PAYMENT_METHODS.map((method) => {
                const active = payment === method;
                return (
                  <Pressable
                    key={method}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    onPress={() => setPayment(method)}
                    style={[styles.chip, active && styles.chipActive]}
                    testID={`pay-${method}`}
                  >
                    <AppText variant="bodyStrong" tone={active ? "inverse" : "strong"}>
                      {PAYMENT_METHOD_LABEL[method]}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {cash ? (
            <View style={styles.gap}>
              <TextField
                label="Recibido (opcional)"
                value={received}
                onChangeText={setReceived}
                keyboardType={decimals === 0 ? "number-pad" : "decimal-pad"}
                placeholder={fmt.moneyPlaceholder}
                testID="checkout-received"
              />
              <View style={styles.chips}>
                <QuickChip label="Justo" onPress={() => setReceived(fmt.toMoneyInput(quick.exact))} />
                {quick.notes.map((note) => (
                  <QuickChip key={note} label={fmt.formatCurrency(note)} onPress={() => setReceived(fmt.toMoneyInput(note))} />
                ))}
              </View>
              {due ? (
                due.missing > 0 ? (
                  <AppText variant="bodyStrong" tone="danger" accessibilityLiveRegion="polite">
                    Faltan {fmt.formatCurrency(due.missing)}
                  </AppText>
                ) : (
                  <AppText variant="heading" tone="success" accessibilityLiveRegion="polite" testID="checkout-change">
                    Cambio: {fmt.formatCurrency(due.change)}
                  </AppText>
                )
              ) : null}
            </View>
          ) : null}

          <TextField label="Cliente (opcional)" value={customer} onChangeText={setCustomer} maxLength={100} autoCapitalize="words" />

          {error ? (
            <Banner variant="danger" title="No se pudo cobrar">
              {error}
            </Banner>
          ) : null}
        </ScrollView>
        <View style={styles.bar}>
          <Button
            title={`Confirmar venta · ${fmt.formatCurrency(summary.total)}`}
            loading={saving}
            disabled={items.length === 0 || missing > 0}
            onPress={() => void confirm()}
            style={styles.confirm}
            testID="checkout-confirm"
          />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function SaleDone({ finished, onNewSale }: { finished: Finished; onNewSale: () => void }) {
  const fmt = useStoreFormat();
  const user = useSession((state) => state.user);
  const { result, total, change } = finished;
  const registered = result.kind === "registered";
  const received = fmt.parseMoney(finished.received);
  const method = result.sale.payment_method as PaymentMethod;
  const methodLabel = PAYMENT_METHOD_LABEL[method] ?? method;

  async function share() {
    const text = receiptText({
      storeName: user?.store_name ?? "Tu tienda",
      items: finished.items.map((item) => ({ name: item.product.name, quantity: item.quantity, amount: Number(item.product.effective_price) * item.quantity })),
      total,
      paymentLabel: methodLabel,
      when: fmt.formatDateTimeShort(result.sale.createdAt),
      formatMoney: fmt.formatCurrencyText,
    });
    await Share.share({ message: text }).catch(() => undefined);
  }

  return (
    <SafeAreaView style={styles.safe} edges={["bottom"]}>
      <ScrollView contentContainerStyle={[styles.content, styles.doneContent]}>
        <View style={[styles.doneIcon, { backgroundColor: registered ? theme.colors.status.successBg : theme.colors.status.warningBg }]}>
          {registered ? <CheckCircle2 size={40} color={theme.colors.status.success} /> : <CloudOff size={40} color={theme.colors.status.warning} />}
        </View>
        <AppText variant="title" style={styles.center} accessibilityRole="header" testID="sale-done-title">
          {registered ? "Venta registrada" : result.kind === "held" ? "Venta guardada" : "Venta guardada en el teléfono"}
        </AppText>
        <AppText variant="body" tone="muted" style={styles.center}>
          {registered
            ? `${methodLabel} · ${fmt.formatTimeShort(result.sale.createdAt)}`
            : result.kind === "held"
              ? "Se registrará cuando se renueve el plan."
              : "Se envía sola cuando vuelva la conexión. Puedes seguir vendiendo."}
        </AppText>
        <Card style={styles.gap}>
          <Line label="Total" value={fmt.formatCurrency(total)} strong />
          {method === "efectivo" && received.ok ? (
            <>
              <Line label="Recibido" value={fmt.formatCurrency(received.value)} />
              <Line label="Cambio" value={fmt.formatCurrency(change)} strong />
            </>
          ) : null}
        </Card>
        {finished.order ? <CloseOrder order={finished.order} /> : null}
        <Button title="Compartir recibo" variant="secondary" icon={<Share2 size={18} color={theme.colors.text.strong} />} onPress={() => void share()} />
        <Button title="Nueva venta" onPress={onNewSale} testID="sale-new" />
      </ScrollView>
    </SafeAreaView>
  );
}

/** Después de cobrar un pedido de la vitrina: cerrarlo acá (necesita conexión) o luego en Pedidos. */
function CloseOrder({ order }: { order: ChargingOrder }) {
  const update = useUpdateOrder();
  if (update.isSuccess) {
    return (
      <Banner variant="success" title="Pedido cerrado">
        {`El pedido de ${order.customerName} quedó cerrado.`}
      </Banner>
    );
  }
  return (
    <Card style={styles.gap}>
      <AppText variant="bodyStrong">Pedido de {order.customerName}</AppText>
      <AppText variant="caption">{update.isError ? `${update.error.message} Ciérralo después desde Pedidos.` : "¿Ya lo entregaste? Ciérralo para que no quede pendiente."}</AppText>
      <Button
        title="Cerrar pedido"
        variant="secondary"
        loading={update.isPending}
        onPress={() => update.mutate({ id: order.id, status: "closed" })}
        testID="sale-close-order"
      />
    </Card>
  );
}

function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.line}>
      <AppText variant={strong ? "bodyStrong" : "body"} tone={strong ? "strong" : "muted"}>
        {label}
      </AppText>
      <AppText variant={strong ? "heading" : "money"}>{value}</AppText>
    </View>
  );
}

function StepButton({ label, onPress, disabled = false, children }: { label: string; onPress: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.step, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

function QuickChip({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Recibido: ${label}`} onPress={onPress} style={({ pressed }) => [styles.chip, pressed && styles.pressed]}>
      <AppText variant="bodyStrong">{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  flex: { flex: 1 },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  empty: { padding: theme.space.lg },
  item: { flexDirection: "row", alignItems: "center", gap: theme.space.md, padding: theme.space.md },
  itemBorder: { borderTopWidth: 1, borderTopColor: theme.colors.app.border },
  stepper: { flexDirection: "row", alignItems: "center", gap: theme.space.xs },
  step: {
    width: 44,
    height: 44,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.app.surface,
  },
  qty: { minWidth: 28, textAlign: "center" },
  pressed: { opacity: 0.7 },
  gap: { gap: theme.space.sm },
  totalRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  total: { fontSize: 28 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm },
  chip: {
    minHeight: 44,
    paddingHorizontal: theme.space.lg,
    justifyContent: "center",
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    backgroundColor: theme.colors.app.surface,
  },
  chipActive: { backgroundColor: theme.colors.brand[600], borderColor: theme.colors.brand[600] },
  line: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  bar: { padding: theme.space.md, borderTopWidth: 1, borderTopColor: theme.colors.app.border, backgroundColor: theme.colors.app.surface },
  confirm: { minHeight: 52 },
  doneContent: { alignItems: "stretch", paddingTop: theme.space.xxl },
  doneIcon: { alignSelf: "center", width: 80, height: 80, borderRadius: 40, alignItems: "center", justifyContent: "center" },
  center: { textAlign: "center" },
});
