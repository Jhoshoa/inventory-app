import { QUICK_DEDUCTION_REASONS, STOCK_REASON_MAX, liveBatches, shortDate, validateStockAdjustment } from "@inventory/core/products";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { ApiError } from "@/data/api/errors";
import { useAdjustStock, useProduct, useProductBatches } from "@/data/queries/products";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { AppText, Banner, Button, Card, Chip, ChipRow, DateField, EmptyState, Skeleton, TextField, theme } from "@/ui";
import { quantity as quantityText } from "./stock";

type Direction = "add" | "remove";
type Errors = { quantity?: string; reason?: string; expires_on?: string; alert_days?: string; batch_id?: string };

/** Lo que queda después del ajuste, o null si la cantidad todavía no es un número válido. */
export function stockAfter(current: number, direction: Direction, text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const amount = Number(text.trim());
  return direction === "add" ? current + amount : current - amount;
}

/**
 * Agregar o descontar stock (dueño o encargado). Agregar puede llevar vencimiento (lote
 * nuevo); descontar pide la razón y deja elegir de qué lote sale. Necesita conexión.
 */
export function StockAdjustScreen() {
  const { id, modo } = useLocalSearchParams<{ id: string; modo?: string }>();
  const router = useRouter();
  const fmt = useStoreFormat();
  const online = useIsOnline();
  const offline = online === false;
  const product = useProduct(id, !offline);
  const batches = useProductBatches(id, !offline);
  const adjust = useAdjustStock();
  const [direction, setDirection] = useState<Direction>(modo === "descontar" ? "remove" : "add");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [alertDays, setAlertDays] = useState("");
  const [batchId, setBatchId] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);

  if (offline && !product.data) {
    return <EmptyState title="Sin conexión" body="Para cambiar el stock necesitas internet: lo registra el servidor y queda en el historial." />;
  }
  if (product.isPending) {
    return (
      <View style={styles.content}>
        <Skeleton height={120} radius={theme.radius.card} />
        <Skeleton height={56} />
      </View>
    );
  }
  if (!product.data) {
    return <EmptyState title="No se pudo cargar el producto" body={product.error?.message ?? "Intenta de nuevo."} />;
  }

  const item = product.data;
  const lots = liveBatches(batches.data?.items ?? []);
  const selectedLot = lots.find((lot) => lot.id === batchId);
  const after = stockAfter(item.stock, direction, amount);
  const signed = direction === "add" ? amount.trim() : amount.trim() ? `-${amount.trim()}` : "";

  function choose(next: Direction) {
    setDirection(next);
    setErrors({});
    setFormError(null);
    if (next === "add") setBatchId("");
    else setExpiresOn("");
  }

  async function submit() {
    setFormError(null);
    const found: Errors = validateStockAdjustment(signed, reason, item.stock, {
      expiresOn: direction === "add" ? expiresOn : undefined,
      alertDays,
      batchId: direction === "remove" ? batchId : undefined,
      batchAvailable: selectedLot?.quantity_remaining,
    });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    try {
      await adjust.mutateAsync({
        productId: item.id,
        quantity: signed,
        reason,
        expiresOn: direction === "add" ? expiresOn : undefined,
        alertDays,
        batchId: direction === "remove" ? batchId : undefined,
      });
      router.back();
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : "No se pudo guardar. Intenta de nuevo.");
    }
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen options={{ title: direction === "add" ? "Agregar stock" : "Descontar stock" }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {offline ? (
          <Banner variant="offline" title="Sin conexión">
            Para guardar el cambio necesitas internet.
          </Banner>
        ) : null}
        <View style={styles.segment} accessibilityRole="radiogroup">
          {(
            [
              ["add", "Agregar"],
              ["remove", "Descontar"],
            ] as [Direction, string][]
          ).map(([value, label]) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ checked: direction === value }}
              onPress={() => choose(value)}
              style={[styles.segmentItem, direction === value && styles.segmentActive]}
              testID={`stock-${value}`}
            >
              <AppText variant="bodyStrong" tone={direction === value ? "strong" : "muted"}>
                {label}
              </AppText>
            </Pressable>
          ))}
        </View>

        <Card style={styles.section}>
          <AppText variant="heading" numberOfLines={2}>
            {item.name}
          </AppText>
          <AppText variant="body" tone="muted">
            Ahora: {quantityText(item.stock, item.unit)}
          </AppText>
          <TextField
            label={direction === "add" ? "Cuántas entran" : "Cuántas salen"}
            value={amount}
            onChangeText={(text) => {
              setAmount(text.replace(/[^\d]/g, ""));
              if (errors.quantity) setErrors((current) => ({ ...current, quantity: undefined }));
            }}
            error={errors.quantity}
            keyboardType="number-pad"
            autoFocus
            testID="stock-quantity"
          />
          {after !== null ? (
            <AppText variant="bodyStrong" tone={after < 0 ? "danger" : "brand"} testID="stock-after">
              {after < 0 ? `No alcanza: hay ${quantityText(item.stock, item.unit)}` : `Quedarán ${quantityText(after, item.unit)}`}
            </AppText>
          ) : null}
        </Card>

        {direction === "remove" ? (
          <Card style={styles.section}>
            <AppText variant="label" tone="strong">
              Razón
            </AppText>
            <ChipRow label="Razones rápidas">
              {QUICK_DEDUCTION_REASONS.map((quick) => (
                <Chip key={quick} label={quick} active={reason === quick} onPress={() => setReason(quick)} />
              ))}
            </ChipRow>
            <TextField
              label="O escríbela"
              value={reason}
              onChangeText={(text) => {
                setReason(text);
                if (errors.reason) setErrors((current) => ({ ...current, reason: undefined }));
              }}
              error={errors.reason}
              maxLength={STOCK_REASON_MAX}
              testID="stock-reason"
            />
            {lots.length > 0 ? (
              <>
                <AppText variant="label" tone="strong">
                  De qué lote sale
                </AppText>
                <ChipRow radio label="Lote">
                  <Chip radio label="Automático: el que vence antes" active={!batchId} onPress={() => setBatchId("")} />
                  {lots.map((lot) => (
                    <Chip
                      key={lot.id}
                      radio
                      label={`Vence ${shortDate(lot.expires_on)} · quedan ${lot.quantity_remaining}`}
                      active={batchId === lot.id}
                      onPress={() => setBatchId(lot.id)}
                    />
                  ))}
                </ChipRow>
              </>
            ) : null}
          </Card>
        ) : (
          <Card style={styles.section}>
            <DateField
              label="Vence (opcional)"
              value={expiresOn}
              onChange={setExpiresOn}
              display={(iso) => fmt.formatDateLong(`${iso}T12:00:00Z`)}
              placeholder="Sin vencimiento"
              minimumDate={new Date()}
              error={errors.expires_on}
              hint={expiresOn ? "Entra como un lote nuevo y te avisamos antes de que venza." : "Con fecha entra como un lote nuevo. Sin fecha: stock sin lote."}
              testID="stock-expires"
            />
            {expiresOn ? (
              <TextField
                label="Avisar cuántos días antes"
                value={alertDays}
                onChangeText={setAlertDays}
                error={errors.alert_days}
                keyboardType="number-pad"
                placeholder="El de la tienda"
              />
            ) : null}
            <TextField label="Nota (opcional)" value={reason} onChangeText={setReason} error={errors.reason} maxLength={STOCK_REASON_MAX} placeholder="Por ejemplo: Compra al proveedor" />
          </Card>
        )}

        {formError ? (
          <Banner variant="danger" title="No se guardó">
            {formError}
          </Banner>
        ) : null}
        <Button
          title={direction === "add" ? "Agregar al stock" : "Descontar del stock"}
          variant={direction === "add" ? "primary" : "danger"}
          onPress={() => void submit()}
          loading={adjust.isPending}
          disabled={offline}
          testID="stock-save"
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xl * 2 },
  section: { gap: theme.space.md },
  segment: { flexDirection: "row", gap: 4, padding: 4, borderRadius: theme.radius.control, backgroundColor: theme.colors.app.surfaceMuted },
  segmentItem: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.control },
  segmentActive: { backgroundColor: theme.colors.app.surface },
});
