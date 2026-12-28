import { canExport } from "@inventory/core/auth";
import { Download } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useCanSeeAllBranches } from "@/data/queries/reports";
import { useIsOnline } from "@/features/sync/useConnection";
import { useSession } from "@/session/sessionStore";
import { AppText, Banner, Button, Card, EmptyState, SwitchRow, theme } from "@/ui";
import { downloadExport, type ExportKind } from "./exportFile";
import { RangeChips, SectionScroll, useSectionRange } from "./sections";

const EXPORTS: { kind: ExportKind; label: string; description: string }[] = [
  { kind: "products", label: "Productos", description: "Catálogo actual, sin fechas" },
  { kind: "sales", label: "Ventas", description: "Completadas y anuladas" },
  { kind: "stock-movements", label: "Movimientos de stock", description: "Entradas y salidas" },
  { kind: "cash-movements", label: "Movimientos de caja", description: "Entradas, gastos, retiros" },
];

/** Reportes › Descargas: los CSV de la web, para abrir en Excel o guardar (solo el dueño). */
export function DownloadsScreen() {
  const role = useSession((state) => state.user?.role);
  if (!canExport(role)) return <EmptyState title="Solo el dueño" body="Las descargas son del dueño de la tienda." />;
  return <Downloads />;
}

function Downloads() {
  const online = useIsOnline() !== false;
  const branchName = useSession((state) => state.user?.branch_name);
  const { preset, setPreset, range } = useSectionRange("month");
  const canSeeAll = useCanSeeAllBranches(online);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<ExportKind | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function download(kind: ExportKind) {
    setBusy(kind);
    setMessage(null);
    try {
      await downloadExport(kind, { ...range, all: canSeeAll && all });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "No se pudo descargar." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <SectionScroll refreshing={false} onRefresh={() => undefined}>
      <RangeChips preset={preset} onChange={setPreset} />
      {canSeeAll ? (
        <SwitchRow
          label="Todas las sucursales"
          hint={all ? "El archivo trae la columna de la sucursal." : `Solo ${branchName ?? "esta sucursal"}.`}
          value={all}
          onChange={setAll}
          testID="downloads-all"
        />
      ) : null}
      {message ? <Banner variant={message.ok ? "success" : "danger"}>{message.text}</Banner> : null}
      <Card padded={false}>
        {EXPORTS.map((item, index) => (
          <View key={item.kind} style={[styles.row, index > 0 && styles.border]}>
            <View style={styles.flex}>
              <AppText variant="bodyStrong">{item.label}</AppText>
              <AppText variant="caption">{item.description}</AppText>
            </View>
            <Button
              title="Descargar"
              variant="secondary"
              icon={<Download size={18} color={theme.colors.text.strong} />}
              loading={busy === item.kind}
              disabled={!online || (busy !== null && busy !== item.kind)}
              onPress={() => void download(item.kind)}
              testID={`download-${item.kind}`}
            />
          </View>
        ))}
      </Card>
      <AppText variant="caption" tone="muted">
        Se abre Compartir: guárdalo en Archivos o Drive, o mándalo por WhatsApp o correo. Con el plan vencido, cada archivo se puede bajar una vez al día.
      </AppText>
    </SectionScroll>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.md, padding: theme.space.lg },
  border: { borderTopWidth: 1, borderTopColor: theme.colors.app.border },
  flex: { flex: 1, minWidth: 0 },
});
