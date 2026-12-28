import type { ParsedRow, StockLoadCheck } from "@inventory/core/transfers/stockLoad";
import { FileUp } from "lucide-react-native";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useStockLoad, useTransferSummary } from "@/data/queries/transfers";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Banner, Button, Card, EmptyState, Skeleton, theme } from "@/ui";
import { pickStockFile } from "./stockFile";

/**
 * Transferencias › Cargar por planilla (plan móvil F5, como la web): una planilla
 * `codigo,cantidad` que se SUMA al stock de esta sucursal. Primero la revisa el servidor
 * (filas en rojo si un código no existe); después se carga con la clave de esa revisión, así
 * un reintento por mala señal no suma dos veces. Dueño o encargado, con Multi-sucursal.
 */
export function StockLoadScreen() {
  const user = useSession((state) => state.user);
  const summary = useTransferSummary();
  if (summary.isPending && summary.fetchStatus !== "idle") return <Skeleton height={200} />;
  if (!summary.data?.can_send || accessLevel(user) !== "full") {
    return <EmptyState title="No disponible" body="Cargar stock por sucursal es del dueño y del encargado, con Multi-sucursal." />;
  }
  return <StockLoad branchName={user?.branch_name ?? "esta sucursal"} />;
}

function StockLoad({ branchName }: { branchName: string }) {
  const fmt = useStoreFormat();
  const online = useIsOnline() !== false;
  const load = useStockLoad();
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedRow[] | null>(null);
  const [checked, setChecked] = useState<StockLoadCheck | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState<{ units: number; before: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  const busy = picking || load.isPending;

  async function pick() {
    setPicking(true);
    try {
      const picked = await pickStockFile();
      if (!picked) return;
      setFileName(picked.name);
      setChecked(null);
      setParsed(null);
      setMessage(null);
      setDone(null);
      setFailed(false);
      if (!picked.result.ok) {
        setMessage(picked.result.message);
        return;
      }
      setParsed(picked.result.rows);
      try {
        setChecked(await load.mutateAsync({ rows: picked.result.rows, apply: false }));
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "No se pudo revisar. Revisa tu conexión.");
      }
    } finally {
      setPicking(false);
    }
  }

  async function apply() {
    if (!parsed || !checked || checked.errors > 0) return;
    setMessage(null);
    try {
      const result = await load.mutateAsync({ rows: parsed, apply: true, loadKey: checked.load_key, confirmRepeat: checked.repeat !== null });
      setFailed(false);
      setChecked(result);
      if (result.already_applied) setDone({ units: result.units, before: true });
      else if (result.applied) setDone({ units: result.units, before: false });
      else
        setMessage(
          result.repeat && result.errors === 0
            ? "Este archivo se acaba de cargar. Mira el aviso antes de sumar otra vez."
            : "Algo cambió desde que se revisó. No se cargó nada: mira las filas en rojo.",
        );
    } catch {
      setFailed(true);
      setMessage("No se pudo confirmar la carga. Revisa tu conexión y toca Reintentar: si ya había entrado, no se suma dos veces.");
    }
  }

  const canApply = checked !== null && checked.errors === 0 && done === null;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      {!online ? (
        <Banner variant="offline" title="Sin conexión">
          La planilla la revisa el servidor: se carga con internet.
        </Banner>
      ) : null}
      <Card>
        <View style={styles.gap}>
          <AppText>
            Una planilla con dos columnas, <AppText variant="bodyStrong">codigo</AppText> (SKU o código de barras) y{" "}
            <AppText variant="bodyStrong">cantidad</AppText>. Se <AppText variant="bodyStrong">suma</AppText> a lo que hay en{" "}
            <AppText variant="bodyStrong">{branchName}</AppText>. No crea productos: si un código no existe, esa fila sale en rojo y no se carga nada hasta corregirla.
          </AppText>
          <View style={styles.sample}>
            <AppText style={styles.mono}>{"codigo,cantidad\nARR-1,24\n7771234567890,12"}</AppText>
          </View>
          <AppText variant="caption" tone="muted">
            Desde Excel o Google Sheets: Guardar como / Descargar › CSV. Si viene de otra sucursal, mejor usa una transferencia.
          </AppText>
          <Button
            title={fileName ? "Elegir otro archivo" : "Elegir archivo CSV"}
            variant="secondary"
            icon={<FileUp size={18} color={theme.colors.text.strong} />}
            onPress={() => void pick()}
            loading={picking}
            disabled={!online || busy}
            testID="stock-load-pick"
          />
          {fileName ? (
            <AppText variant="caption" tone="muted" testID="stock-load-file">
              {fileName}
            </AppText>
          ) : null}
        </View>
      </Card>

      {message ? (
        <Banner variant="danger">
          {message}
        </Banner>
      ) : null}
      {load.isPending && !checked ? <AppText tone="muted">Revisando…</AppText> : null}

      {checked ? (
        <Card padded={false}>
          <AppText variant="bodyStrong" style={styles.head} testID="stock-load-title">
            {checked.errors > 0
              ? `${checked.errors} ${checked.errors === 1 ? "fila tiene" : "filas tienen"} error · no se carga nada`
              : done !== null
                ? done.before
                  ? `Ya estaba cargado: ${done.units} u. (no se sumó otra vez)`
                  : `Listo: se sumaron ${done.units} u. a ${branchName}`
                : `${checked.rows.length} ${checked.rows.length === 1 ? "producto" : "productos"} · ${checked.units} u.`}
          </AppText>
          {checked.rows.map((row) => (
            <View key={row.line} style={styles.row} testID={`stock-load-row-${row.line}`}>
              <View style={styles.flex}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  <AppText tone="muted">Fila {row.line} · </AppText>
                  {row.product_name ?? (row.code || "—")}
                </AppText>
                {row.error ? (
                  <AppText variant="caption" tone="danger">
                    {row.code ? `${row.code}: ` : ""}
                    {row.error}
                  </AppText>
                ) : (
                  <AppText variant="caption">{row.code}</AppText>
                )}
              </View>
              {!row.error && row.quantity !== null ? (
                <View style={styles.right}>
                  <AppText variant="bodyStrong">+{row.quantity}</AppText>
                  {row.current !== null ? (
                    <AppText variant="caption">
                      {done?.before ? `ahora ${row.current}` : done !== null ? `ahora ${row.current + row.quantity}` : `${row.current} → ${row.current + row.quantity}`}
                    </AppText>
                  ) : null}
                </View>
              ) : null}
            </View>
          ))}
        </Card>
      ) : null}

      {canApply && checked?.repeat ? (
        <Banner variant="warning" title="Este archivo ya se cargó">
          {`En ${branchName} el ${fmt.formatDateTimeShort(checked.repeat.loaded_at)} (${checked.repeat.units} u.). Si es otra mercadería que llegó igual, súmalo otra vez; si no, no hace falta.`}
        </Banner>
      ) : null}

      {canApply && checked ? (
        <Button
          title={failed ? "Reintentar" : checked.repeat ? `Sí, sumar otra vez ${checked.units} u.` : `Sumar ${checked.units} u. a ${branchName}`}
          onPress={() => void apply()}
          loading={load.isPending}
          disabled={!online || busy}
          testID="stock-load-apply"
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.md, paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.md },
  sample: { backgroundColor: theme.colors.app.surfaceMuted, borderRadius: theme.radius.control, padding: theme.space.md, alignSelf: "flex-start" },
  mono: { fontFamily: "monospace", fontSize: 13 },
  head: { padding: theme.space.lg, paddingBottom: theme.space.sm },
  row: { flexDirection: "row", gap: theme.space.md, paddingHorizontal: theme.space.lg, paddingVertical: theme.space.sm, borderTopWidth: 1, borderTopColor: theme.colors.app.border },
  right: { alignItems: "flex-end" },
  flex: { flex: 1, minWidth: 0 },
});
