import type { PendingSale } from "@inventory/core/sync";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react-native";
import { useState } from "react";
import { Alert, FlatList, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { discardSale, listSalesToReview, retrySale, useSyncStatus } from "@/data/sync/syncEngine";
import { PAYMENT_LABELS, useStoreFormat } from "@/lib/format";
import { AppText, Button, Card, EmptyState, theme } from "@/ui";

/**
 * Ventas que el servidor no aceptó (sin stock, caja cerrada, sucursal que ya no es tuya).
 * Nunca se borran solas: se reintenta (si ya se arregló) o se descarta (vuelve el stock).
 */
export function SalesToReviewScreen() {
  const fmt = useStoreFormat();
  const conflicts = useSyncStatus((state) => state.conflicts);
  const sales = useQuery({ queryKey: ["sales-to-review", conflicts], queryFn: listSalesToReview, networkMode: "always" });
  const [busy, setBusy] = useState<string | null>(null);

  async function run(id: string, action: () => Promise<void>) {
    setBusy(id);
    try {
      await action();
    } catch {
      Alert.alert("No se pudo", "Intenta de nuevo.");
    } finally {
      setBusy(null);
      void sales.refetch();
    }
  }

  function confirmDiscard(sale: PendingSale) {
    Alert.alert("¿Descartar la venta?", "No se registra y el stock vuelve al catálogo del teléfono. No se puede deshacer.", [
      { text: "Cancelar", style: "cancel" },
      { text: "Descartar", style: "destructive", onPress: () => void run(sale.id, () => discardSale(sale.id)) },
    ]);
  }

  return (
    <SafeAreaView style={styles.safe} edges={["bottom"]}>
      <FlatList
        data={sales.data ?? []}
        keyExtractor={(sale) => sale.id}
        contentContainerStyle={styles.content}
        ListEmptyComponent={
          sales.isPending ? undefined : (
            <EmptyState icon={<CheckCircle2 size={26} color={theme.colors.status.success} />} title="Nada por revisar" body="Todas las ventas del teléfono llegaron bien." />
          )
        }
        renderItem={({ item: sale }) => (
          <Card style={styles.card}>
            <View style={styles.row}>
              <AppText variant="heading">{fmt.formatCurrency(sale.totalEstimate)}</AppText>
              <AppText variant="caption">
                {fmt.formatDateTimeShort(sale.createdAt)} · {PAYMENT_LABELS[sale.payment_method] ?? sale.payment_method}
              </AppText>
            </View>
            <AppText variant="body">
              {sale.items.map((item) => `${item.quantity} × ${item.product_name}`).join(", ")}
            </AppText>
            <AppText variant="bodyStrong" tone="danger">
              {sale.errorMessage ?? "El servidor no la aceptó."}
            </AppText>
            <View style={styles.actions}>
              <Button title="Reintentar" variant="secondary" loading={busy === sale.id} onPress={() => void run(sale.id, () => retrySale(sale.id))} style={styles.flex} />
              <Button title="Descartar" variant="danger" disabled={busy === sale.id} onPress={() => confirmDiscard(sale)} style={styles.flex} />
            </View>
          </Card>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  content: { padding: theme.space.lg, gap: theme.space.md },
  card: { gap: theme.space.sm },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: theme.space.sm },
  actions: { flexDirection: "row", gap: theme.space.sm },
  flex: { flex: 1 },
});
