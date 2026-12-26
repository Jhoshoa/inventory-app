import { MOVEMENT_TYPES, validateMoneyAmount, validateStoreDayNote, validateVoidReason, type CashMovementDirection } from "@inventory/core/cash";
import { openingQuickAmounts } from "@inventory/core/format";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import type { CashAction } from "@/data/queries/cash";
import { useStoreFormat } from "@/lib/format";
import { AppText, Button, Card, TextField, theme } from "@/ui";
import { differenceText } from "./cashView";

type Submit = (action: CashAction) => Promise<boolean>;

/** "Falta Bs 3,50" → "falta Bs 3,50" (sin tocar el símbolo de la moneda). */
function lowerFirst(text: string) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function noteOrNull(note: string) {
  return note.trim() ? note.trim() : null;
}

/** Abrir la caja con el efectivo con el que se empieza (puede ser 0). */
export function OpenCashForm({
  onSubmit,
  pending,
  disabled,
  lastOpeningAmount,
}: {
  onSubmit: Submit;
  pending: boolean;
  disabled: boolean;
  lastOpeningAmount: string | null;
}) {
  const fmt = useStoreFormat();
  const decimals = fmt.locale.currencyDecimals;
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ amount?: string; note?: string }>({});
  const parsed = fmt.parseMoney(amount);
  const lastText = lastOpeningAmount !== null ? fmt.toMoneyInput(lastOpeningAmount) : null;

  async function submit() {
    const next = {
      amount: validateMoneyAmount(amount, "El dinero inicial", { allowZero: true, decimals }) || undefined,
      note: validateStoreDayNote(note) || undefined,
    };
    setErrors(next);
    if (next.amount || next.note) return;
    await onSubmit({ kind: "open", opening_cash_amount: parsed.ok ? parsed.value : null, opening_note: noteOrNull(note) });
  }

  return (
    <Card style={styles.form}>
      <AppText variant="heading">Abrir caja</AppText>
      <TextField
        label="Dinero con el que empiezas (cambio)"
        value={amount}
        onChangeText={setAmount}
        placeholder={fmt.moneyPlaceholder}
        keyboardType="decimal-pad"
        error={errors.amount}
        hint={`Puedes dejarlo en 0. ${decimals === 0 ? "Solo números, sin centavos." : "Hasta 2 decimales."}`}
        testID="cash-opening-amount"
      />
      <View style={styles.chips} accessibilityLabel="Montos rápidos">
        {openingQuickAmounts(fmt.locale.currency).map((value) => (
          <Chip key={value} label={fmt.formatCurrency(value)} active={amount === String(value)} onPress={() => setAmount(String(value))} />
        ))}
        {lastOpeningAmount !== null && lastText !== null ? (
          <Chip label={`Igual que la última (${fmt.formatCurrency(lastOpeningAmount)})`} active={amount === lastText} onPress={() => setAmount(lastText)} />
        ) : null}
      </View>
      <TextField label="Nota (opcional)" value={note} onChangeText={setNote} maxLength={255} error={errors.note} />
      <Button
        title={parsed.ok ? `Abrir caja con ${fmt.formatCurrency(parsed.value)}` : "Abrir caja"}
        onPress={() => void submit()}
        loading={pending}
        disabled={disabled}
        testID="cash-open"
      />
    </Card>
  );
}

/** La jornada de hoy ya se cerró: no se abre otra, se reabre (regla de la API). */
export function ReopenForm({ onSubmit, pending, disabled, closedAt }: { onSubmit: Submit; pending: boolean; disabled: boolean; closedAt: string | null }) {
  const fmt = useStoreFormat();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  return (
    <Card style={styles.form}>
      <AppText variant="heading">Reabrir la jornada de hoy</AppText>
      <AppText variant="body" tone="muted">
        {closedAt ? `Se cerró a las ${fmt.formatTimeShort(closedAt)}. ` : ""}Al reabrir se puede volver a vender; el cierre anterior queda en el historial.
      </AppText>
      <TextField label="Nota (opcional)" value={note} onChangeText={setNote} maxLength={255} error={error} />
      <Button
        title="Reabrir caja"
        loading={pending}
        disabled={disabled}
        testID="cash-reopen"
        onPress={() => {
          const message = validateStoreDayNote(note);
          setError(message);
          if (!message) void onSubmit({ kind: "reopen", opening_note: noteOrNull(note) });
        }}
      />
    </Card>
  );
}

/** Entrada o salida de efectivo (gasto, retiro, depósito al banco…). */
export function MovementForm({
  direction,
  onSubmit,
  onCancel,
  pending,
  disabled,
}: {
  direction: CashMovementDirection;
  onSubmit: Submit;
  onCancel: () => void;
  pending: boolean;
  disabled: boolean;
}) {
  const fmt = useStoreFormat();
  const types = MOVEMENT_TYPES[direction];
  const [type, setType] = useState(types[0].value);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ amount?: string; note?: string }>({});

  async function submit() {
    const next = {
      amount: validateMoneyAmount(amount, "El monto", { required: true, decimals: fmt.locale.currencyDecimals }) || undefined,
      note: validateStoreDayNote(note) || undefined,
    };
    setErrors(next);
    const parsed = fmt.parseMoney(amount);
    if (next.amount || next.note || !parsed.ok) return;
    if (await onSubmit({ kind: "movement", movement_type: type, amount: parsed.value, note: noteOrNull(note) })) onCancel();
  }

  return (
    <Card style={styles.form}>
      <AppText variant="heading">{direction === "in" ? "Entrada de efectivo" : "Salida de efectivo"}</AppText>
      {types.length > 1 ? (
        <View style={styles.chips} accessibilityRole="radiogroup">
          {types.map((option) => (
            <Chip key={option.value} label={option.label} active={type === option.value} onPress={() => setType(option.value)} radio />
          ))}
        </View>
      ) : null}
      <TextField
        label="Monto"
        value={amount}
        onChangeText={setAmount}
        placeholder={fmt.moneyPlaceholder}
        keyboardType="decimal-pad"
        error={errors.amount}
        testID="cash-movement-amount"
      />
      <TextField label="Nota (opcional)" value={note} onChangeText={setNote} maxLength={255} error={errors.note} placeholder={direction === "in" ? "Ej. cambio del banco" : "Ej. pan para la vitrina"} />
      <View style={styles.actions}>
        <Button title="Cancelar" variant="secondary" onPress={onCancel} disabled={pending} />
        <View style={styles.flex}>
          <Button title="Registrar" onPress={() => void submit()} loading={pending} disabled={disabled} testID="cash-movement-save" />
        </View>
      </View>
    </Card>
  );
}

/** Anular un movimiento: la razón es obligatoria (queda en el historial). */
export function VoidMovementForm({ onSubmit, onCancel, pending, disabled }: { onSubmit: (reason: string) => Promise<boolean>; onCancel: () => void; pending: boolean; disabled: boolean }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  return (
    <View style={styles.voidForm}>
      <TextField label="¿Por qué lo anulas?" value={reason} onChangeText={setReason} maxLength={255} error={error} autoFocus testID="cash-void-reason" />
      <View style={styles.actions}>
        <Button title="No anular" variant="secondary" onPress={onCancel} disabled={pending} />
        <View style={styles.flex}>
          <Button
            title="Anular"
            variant="danger"
            loading={pending}
            disabled={disabled}
            testID="cash-void-confirm"
            onPress={() => {
              const message = validateVoidReason(reason);
              setError(message);
              if (!message) void onSubmit(reason.trim());
            }}
          />
        </View>
      </View>
    </View>
  );
}

/** Cerrar la caja: contar el efectivo (se ve lo que falta o sobra) o cerrar sin contar. */
export function CloseCashForm({
  expected,
  onSubmit,
  onCancel,
  pending,
  disabled,
}: {
  expected: string | null;
  onSubmit: Submit;
  onCancel: () => void;
  pending: boolean;
  disabled: boolean;
}) {
  const fmt = useStoreFormat();
  const decimals = fmt.locale.currencyDecimals;
  const [skip, setSkip] = useState(false);
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ counted?: string; note?: string }>({});
  const difference = skip ? null : differenceText(fmt, counted, expected, decimals);

  function submit() {
    const next = {
      counted: skip ? undefined : validateMoneyAmount(counted, "El efectivo contado", { required: true, allowZero: true, decimals }) || undefined,
      note: validateStoreDayNote(note) || undefined,
    };
    setErrors(next);
    if (next.counted || next.note) return;
    const parsed = fmt.parseMoney(counted);
    const action: CashAction = {
      kind: "close",
      skip_cash_count: skip,
      counted_cash_amount: skip || !parsed.ok ? null : parsed.value,
      closing_note: noteOrNull(note),
    };
    const summary = skip ? "Se cierra sin contar el efectivo." : `Contaste ${fmt.formatCurrency(action.counted_cash_amount ?? 0)}${difference ? ` (${lowerFirst(difference.text)})` : ""}.`;
    Alert.alert("¿Cerrar la caja?", `${summary} Después no se puede vender hasta abrirla o reabrirla.`, [
      { text: "Cancelar", style: "cancel" },
      { text: "Cerrar caja", style: "destructive", onPress: () => void onSubmit(action) },
    ]);
  }

  return (
    <Card style={styles.form}>
      <AppText variant="heading">Cerrar caja</AppText>
      <View style={styles.segment} accessibilityRole="radiogroup">
        {[
          { value: false, label: "Contar el efectivo" },
          { value: true, label: "Cerrar sin contar" },
        ].map((option) => (
          <Pressable
            key={option.label}
            accessibilityRole="radio"
            accessibilityState={{ checked: skip === option.value }}
            onPress={() => setSkip(option.value)}
            style={[styles.segmentItem, skip === option.value && styles.segmentActive]}
          >
            <AppText variant="bodyStrong" tone={skip === option.value ? "strong" : "muted"}>
              {option.label}
            </AppText>
          </Pressable>
        ))}
      </View>
      {skip ? (
        <AppText variant="body" tone="muted">
          El cierre queda sin conteo: no se sabe si faltó o sobró efectivo.
        </AppText>
      ) : (
        <>
          {expected !== null ? (
            <AppText variant="body" tone="muted">
              Debería haber {fmt.formatCurrency(expected)} en la caja.
            </AppText>
          ) : null}
          <TextField
            label="Efectivo que contaste"
            value={counted}
            onChangeText={setCounted}
            placeholder={fmt.moneyPlaceholder}
            keyboardType="decimal-pad"
            error={errors.counted}
            testID="cash-counted"
          />
          {difference ? (
            <AppText variant="bodyStrong" tone={difference.tone} accessibilityLiveRegion="polite" testID="cash-difference">
              {difference.text}
            </AppText>
          ) : null}
        </>
      )}
      <TextField label="Nota (opcional)" value={note} onChangeText={setNote} maxLength={255} error={errors.note} />
      <View style={styles.actions}>
        <Button title="Cancelar" variant="secondary" onPress={onCancel} disabled={pending} />
        <View style={styles.flex}>
          <Button title="Cerrar caja" variant="danger" onPress={submit} loading={pending} disabled={disabled} testID="cash-close-confirm" />
        </View>
      </View>
    </Card>
  );
}

function Chip({ label, active, onPress, radio = false }: { label: string; active: boolean; onPress: () => void; radio?: boolean }) {
  return (
    <Pressable
      accessibilityRole={radio ? "radio" : "button"}
      accessibilityState={radio ? { checked: active } : { selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.pressed]}
    >
      <AppText variant="bodyStrong" tone={active ? "inverse" : "strong"}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  form: { gap: theme.space.md },
  flex: { flex: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm },
  chip: {
    minHeight: 44,
    paddingHorizontal: theme.space.lg,
    justifyContent: "center",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    backgroundColor: theme.colors.app.surface,
  },
  chipActive: { backgroundColor: theme.colors.brand[600], borderColor: theme.colors.brand[600] },
  pressed: { opacity: 0.7 },
  actions: { flexDirection: "row", gap: theme.space.sm },
  voidForm: { gap: theme.space.sm, paddingTop: theme.space.sm },
  segment: { flexDirection: "row", gap: 4, padding: 4, borderRadius: theme.radius.control, backgroundColor: theme.colors.app.surfaceMuted },
  segmentItem: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.control },
  segmentActive: { backgroundColor: theme.colors.app.surface },
});
