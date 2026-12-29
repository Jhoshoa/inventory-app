import { MAX_ALERT_DAYS, validateDefaultAlertDays } from "@inventory/core/products";
import { useRouter, type Href } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { ApiError } from "@/data/api";
import { useStore, useUpdateStore } from "@/data/queries/store";
import { downloadExport } from "@/features/reports/exportFile";
import { AppText, Banner, Button, Sheet, TextField, theme } from "@/ui";

export function alertDaysHint(days: number) {
  return days === 1 ? "1 día antes" : `${days} días antes`;
}

/**
 * "Más acciones" de Productos (tablero P01B, la hoja ⋯ de la web en el celular): importar,
 * etiquetas, descargar la lista, categorías, lugares y el aviso de vencimiento. Solo el dueño.
 * Lo que necesita la API se apaga sin conexión.
 */
export function ProductMoreActions({
  visible,
  onClose,
  online,
  canExport,
  onNotice,
}: {
  visible: boolean;
  onClose: () => void;
  online: boolean;
  canExport: boolean;
  /** Mensaje para mostrar en la lista ("Aviso de vencimiento guardado"). */
  onNotice: (message: string) => void;
}) {
  const router = useRouter();
  const store = useStore(visible && online);
  const [alertOpen, setAlertOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alertDays = store.data?.default_alert_days ?? null;

  function go(href: Href) {
    onClose();
    router.push(href);
  }

  async function download() {
    setError(null);
    setDownloading(true);
    try {
      await downloadExport("products", { from: "", to: "" });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo descargar la lista. Intenta de nuevo.");
    } finally {
      setDownloading(false);
    }
  }

  const offlineHint = "Necesita internet";
  return (
    <>
      <Sheet visible={visible && !alertOpen} title="Más acciones" onClose={onClose} testID="products-more-sheet">
        {error ? <Banner variant="danger">{error}</Banner> : null}
        <View>
          <ActionRow title="Importar desde CSV" hint={online ? "Muchos productos de una vez" : offlineHint} disabled={!online} onPress={() => go("/productos/importar")} testID="products-more-import" first />
          <ActionRow title="Imprimir etiquetas" hint="QR y precio" onPress={() => go("/ajustes/etiquetas")} testID="products-more-labels" />
          {canExport ? (
            <ActionRow
              title="Descargar lista (CSV)"
              hint={online ? "Para Excel" : offlineHint}
              disabled={!online || downloading}
              loading={downloading}
              onPress={() => void download()}
              testID="products-more-export"
            />
          ) : null}
          <ActionRow title="Categorías" hint="Prefijo del SKU" onPress={() => go("/ajustes/categorias")} testID="products-more-categories" />
          <ActionRow title="Lugares en la tienda" hint="Pasillo, estante, heladera…" onPress={() => go("/ajustes/lugares")} testID="products-more-locations" />
          {online && alertDays !== null ? (
            <ActionRow title="Aviso de vencimiento" hint={alertDaysHint(alertDays)} onPress={() => setAlertOpen(true)} testID="products-more-alert" />
          ) : null}
        </View>
        <Button title="Cerrar" variant="secondary" onPress={onClose} testID="products-more-close" />
      </Sheet>
      {alertDays !== null ? (
        <ExpiryAlertSheet
          visible={visible && alertOpen}
          days={alertDays}
          onClose={() => setAlertOpen(false)}
          onSaved={(days) => {
            setAlertOpen(false);
            onClose();
            onNotice(`Aviso de vencimiento guardado: ${alertDaysHint(days)}.`);
          }}
        />
      ) : null}
    </>
  );
}

function ActionRow({
  title,
  hint,
  onPress,
  disabled = false,
  loading = false,
  first = false,
  testID,
}: {
  title: string;
  hint: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  first?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${hint}`}
      accessibilityState={{ disabled, busy: loading }}
      style={({ pressed }) => [styles.row, !first && styles.rowBorder, pressed && styles.pressed, disabled && !loading && styles.disabled]}
      testID={testID}
    >
      <AppText variant="bodyStrong" style={styles.flex}>
        {title}
      </AppText>
      {loading ? <ActivityIndicator color={theme.colors.brand[600]} /> : <AppText variant="caption">{hint}</AppText>}
      <ChevronRight size={16} color={theme.colors.text.disabled} />
    </Pressable>
  );
}

/** Aviso de vencimiento de la tienda (PATCH /store): se usa al cargar un lote sin otro número. */
function ExpiryAlertSheet({ visible, days, onClose, onSaved }: { visible: boolean; days: number; onClose: () => void; onSaved: (days: number) => void }) {
  const update = useUpdateStore();
  const [value, setValue] = useState(String(days));
  const [error, setError] = useState<string | null>(null);
  const [lastDays, setLastDays] = useState(days);
  if (days !== lastDays) {
    setLastDays(days);
    setValue(String(days));
  }

  async function save() {
    const problem = validateDefaultAlertDays(value);
    setError(problem);
    if (problem) return;
    const next = Number(value.trim());
    if (next === days) {
      onClose();
      return;
    }
    try {
      const store = await update.mutateAsync({ default_alert_days: next });
      onSaved(store.default_alert_days);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "No se pudo guardar. Intenta de nuevo.");
    }
  }

  return (
    <Sheet visible={visible} title="Aviso de vencimiento" onClose={update.isPending ? () => undefined : onClose} testID="products-alert-sheet">
      <TextField
        label="Avisar por defecto (días antes)"
        value={value}
        onChangeText={(text) => {
          setValue(text.replace(/[^0-9]/g, ""));
          setError(null);
        }}
        keyboardType="number-pad"
        maxLength={3}
        error={error}
        hint={`Se usa al cargar un lote si no escribes otro número. Entero de 0 a ${MAX_ALERT_DAYS}.`}
        testID="products-alert-days"
      />
      <Banner variant="info" title="Así funciona">
        Al vender sale primero el lote que vence antes. Los vencidos no se venden solos: se retiran desde el producto. En Inicio ves los que están por vencer.
      </Banner>
      <Button title="Guardar" onPress={() => void save()} loading={update.isPending} testID="products-alert-save" />
      <Button title="Cancelar" variant="secondary" onPress={onClose} disabled={update.isPending} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.sm, minHeight: 52 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.app.border },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
  flex: { flex: 1 },
});
