import { validateDiscountPolicyForm, type DiscountPolicyFormValues, type StoreResponse } from "@inventory/core/settings";
import { parseMoney } from "@inventory/core/format/currency";
import { useState } from "react";
import { useStore, useUpdateStore } from "@/data/queries/store";
import { useStoreFormat } from "@/lib/format";
import { Banner, Button, Card, EmptyState, Separator, SwitchRow, TextField } from "@/ui";
import { ReadOnlyNotice, SettingsGate, SettingsIntro, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "./common";

/** Precios y descuentos: qué descuentos se dan al vender y sus topes (como la web). */
export function DiscountPolicyScreen() {
  return (
    <SettingsGate>
      <Loader />
    </SettingsGate>
  );
}

function Loader() {
  const store = useStore();
  if (store.isPending) return <SettingsLoading />;
  if (!store.data) return <EmptyState title="No se pudo cargar la tienda" body={store.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void store.refetch()} />;
  return <DiscountPolicyForm store={store.data} />;
}

/** El tope que guardó la API ("10.00") como se escribe aquí ("10" o "10,5"). */
function shown(value: string, allowed: boolean) {
  const number = Number(value);
  if (!allowed && !number) return "";
  return String(number).replace(".", ",");
}

export function DiscountPolicyForm({ store }: { store: StoreResponse }) {
  const fmt = useStoreFormat();
  const decimals = fmt.locale.currencyDecimals;
  const save = useUpdateStore();
  const canSave = useCanSave();
  const [values, setValues] = useState<DiscountPolicyFormValues>({
    allowPercentageDiscount: store.allow_percentage_discount,
    maxPercentageDiscount: shown(store.max_percentage_discount, store.allow_percentage_discount),
    allowManualDiscount: store.allow_manual_discount,
    maxManualDiscountAmount: shown(store.max_manual_discount_amount, store.allow_manual_discount),
    allowCashierDiscountOverride: store.allow_cashier_discount_override,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  function set<K extends keyof DiscountPolicyFormValues>(key: K, value: DiscountPolicyFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setSaved(false);
    setErrors((current) => ({ ...current, [key]: "" }));
  }

  function submit() {
    const found = validateDiscountPolicyForm(values, decimals);
    setErrors(found);
    if (Object.keys(found).length) return;
    const amount = parseMoney(values.maxManualDiscountAmount, decimals);
    save.mutate(
      {
        allow_percentage_discount: values.allowPercentageDiscount,
        max_percentage_discount: values.maxPercentageDiscount.replace(",", ".") || "0",
        allow_manual_discount: values.allowManualDiscount,
        max_manual_discount_amount: amount.ok ? amount.value : "0",
        allow_cashier_discount_override: values.allowCashierDiscountOverride,
      },
      { onSuccess: () => setSaved(true) },
    );
  }

  return (
    <SettingsScroll>
      <SettingsIntro>Límites para los descuentos al cobrar y en los productos.</SettingsIntro>
      <ReadOnlyNotice />
      <Card style={settingsStyles.gap}>
        <SwitchRow
          label="Descuento en porcentaje"
          hint="Ej. 10% de la venta"
          value={values.allowPercentageDiscount}
          onChange={(v) => set("allowPercentageDiscount", v)}
          testID="discount-percentage"
        />
        <TextField
          label="Hasta (%)"
          value={values.maxPercentageDiscount}
          onChangeText={(v) => set("maxPercentageDiscount", v.replace(/[^\d.,]/g, ""))}
          keyboardType="decimal-pad"
          editable={values.allowPercentageDiscount}
          error={errors.maxPercentageDiscount || undefined}
          placeholder="15"
          testID="discount-percentage-max"
        />
        <Separator />
        <SwitchRow
          label={fmt.locale.currency === "BOB" ? "Rebaja en bolivianos" : "Rebaja en monto fijo"}
          hint={`Ej. ${fmt.formatCurrency(decimals === 0 ? 500 : 5).replace(/[.,]00$/, "")} menos`}
          value={values.allowManualDiscount}
          onChange={(v) => set("allowManualDiscount", v)}
          testID="discount-amount"
        />
        <TextField
          label={`Hasta (${fmt.currencySymbol})`}
          value={values.maxManualDiscountAmount}
          onChangeText={(v) => set("maxManualDiscountAmount", v)}
          keyboardType="decimal-pad"
          editable={values.allowManualDiscount}
          error={errors.maxManualDiscountAmount || undefined}
          hint={values.allowManualDiscount ? undefined : "Define un monto máximo mayor a 0 para habilitar esta opción."}
          placeholder={decimals === 0 ? "500" : "5,00"}
          testID="discount-amount-max"
        />
      </Card>
      <Card style={settingsStyles.gap}>
        <SwitchRow
          label="El cajero elige qué descuento aplicar"
          hint="Si no, se aplica el que más conviene al cliente."
          value={values.allowCashierDiscountOverride}
          onChange={(v) => set("allowCashierDiscountOverride", v)}
          testID="discount-cashier"
        />
      </Card>
      {save.error ? <Banner variant="danger">{save.error.message}</Banner> : null}
      {saved ? <Banner variant="success">Guardado</Banner> : null}
      <Button title="Guardar" onPress={submit} loading={save.isPending} disabled={!canSave} testID="discount-save" />
    </SettingsScroll>
  );
}
