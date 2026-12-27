import { businessDateKey, dayHeading, itemsSummary, paymentLabel, STATUS_CHIPS } from "@inventory/core/sales/list";
import type { Sale, SaleStatusFilter } from "@inventory/core/sales/types";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { ReceiptText } from "lucide-react-native";
import { useState } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useSalesList, useSalesSummary } from "@/data/queries/sales";
import { useSyncStatus } from "@/data/sync/syncEngine";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { AppText, Badge, Banner, Card, Chip, ChipRow, EmptyState, ListRow, Separator, Skeleton, SkeletonRows, theme } from "@/ui";
import { quickRanges, rangeFor, salesCount, salesRows, type QuickRange, type SalesRow } from "./salesView";

/**
 * Ventas registradas (tablero P06 en el celular): hoy, ayer o los últimos 7 días, por
 * estado, con el total del rango y cada día con el suyo. Toca una para ver el detalle,
 * compartir el recibo o anularla. Lo que no se envió todavía está en Ventas por revisar.
 */
export function SalesScreen() {
  const router = useRouter();
  const fmt = useStoreFormat();
  const zone = fmt.locale.timezone;
  const online = useIsOnline();
  const offline = online === false;
  const sync = useSyncStatus();
  const today = businessDateKey(new Date(), zone);
  const [preset, setPreset] = useState<QuickRange>("today");
  const [status, setStatus] = useState<SaleStatusFilter>("all");
  const [firstDay, setFirstDay] = useState<string | null>(null);
  const range = rangeFor(preset, today, firstDay, status);
  const list = useSalesList(range, !offline);
  const summary = useSalesSummary(range, !offline);
  const sales = list.data?.pages.flatMap((page) => page.items) ?? [];
  const known = list.data?.pages[0]?.first_business_date ?? null;
  // El primer día de la tienda llega con la lista: recorta "7 días" y esconde "Ayer" el primer día.
  if (known !== firstDay && known) setFirstDay(known);
  const rows = salesRows(sales, zone);
  const chips = quickRanges(today, firstDay);

  const header = (
    <View style={styles.header}>
      <AppText variant="title" accessibilityRole="header">
        Ventas
      </AppText>
      {offline ? (
        <Banner variant="offline" title="Sin conexión">
          Las ventas registradas se ven con internet. Las de este teléfono se envían solas.
        </Banner>
      ) : null}
      {sync.conflicts > 0 ? (
        <Banner
          variant="warning"
          title={sync.conflicts === 1 ? "1 venta por revisar" : `${sync.conflicts} ventas por revisar`}
          actionLabel="Revisar"
          onAction={() => router.push("/ventas-por-revisar")}
        >
          El servidor no las aceptó: no aparecen abajo hasta que se registren.
        </Banner>
      ) : sync.pending > 0 ? (
        <AppText variant="caption" testID="sales-pending">
          {sync.pending === 1 ? "1 venta de este teléfono" : `${sync.pending} ventas de este teléfono`} todavía por enviar.
        </AppText>
      ) : null}
      <ChipRow label="Rango" radio>
        {chips.map((chip) => (
          <Chip key={chip.value} label={chip.label} active={preset === chip.value} radio onPress={() => setPreset(chip.value)} testID={`range-${chip.value}`} />
        ))}
      </ChipRow>
      <ChipRow label="Estado" radio>
        {STATUS_CHIPS.map((chip) => (
          <Chip key={chip.value} label={chip.label} active={status === chip.value} radio onPress={() => setStatus(chip.value)} testID={`status-${chip.value}`} />
        ))}
      </ChipRow>
      {summary.isPending && !offline ? (
        <Skeleton height={88} radius={theme.radius.card} />
      ) : summary.data ? (
        <Card style={styles.gap} testID="sales-summary">
          <AppText variant="caption">{salesCount(summary.data.count)}</AppText>
          <AppText variant="display" style={styles.money}>
            {fmt.formatCurrency(summary.data.total)}
          </AppText>
          {summary.data.byMethod.length > 0 ? (
            <AppText variant="caption">
              {summary.data.byMethod.map((item) => `${paymentLabel(item.method)} ${fmt.formatAmount(item.total)}`).join(" · ")}
            </AppText>
          ) : null}
          {summary.data.voided ? (
            <AppText variant="caption" tone="danger">
              {summary.data.voided === 1 ? "1 anulada (no suma)" : `${summary.data.voided} anuladas (no suman)`}
            </AppText>
          ) : null}
        </Card>
      ) : null}
    </View>
  );

  if (offline && !list.data) {
    return (
      <SafeAreaView style={styles.safe} edges={["top"]}>
        {header}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <FlashList<SalesRow>
        data={list.isPending ? [] : rows}
        keyExtractor={(row) => (row.kind === "day" ? `day-${row.date}` : row.sale.id)}
        getItemType={(row) => row.kind}
        ListHeaderComponent={header}
        contentContainerStyle={styles.listContent}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
        }}
        refreshControl={
          <RefreshControl
            refreshing={list.isRefetching && !list.isFetchingNextPage}
            onRefresh={() => {
              void list.refetch();
              void summary.refetch();
            }}
            colors={[theme.colors.brand[600]]}
            tintColor={theme.colors.brand[600]}
          />
        }
        ListEmptyComponent={
          list.isPending ? (
            <View style={styles.padded}>
              <SkeletonRows rows={6} />
            </View>
          ) : list.isError ? (
            <EmptyState title="No se pudieron cargar las ventas" body={list.error.message} actionLabel="Reintentar" onAction={() => void list.refetch()} />
          ) : (
            <EmptyState
              icon={<ReceiptText size={32} color={theme.colors.brand[600]} />}
              title={status === "voided" ? "No hay anuladas" : "No hay ventas"}
              body={preset === "today" ? "Las ventas de hoy aparecen acá cuando se registran." : "Prueba con otro rango."}
            />
          )
        }
        renderItem={({ item, index }) =>
          item.kind === "day" ? (
            <DayHeader date={item.date} total={fmt.formatCurrency(item.total)} count={item.count} first={index === 0} />
          ) : (
            <SaleRow sale={item.sale} onPress={() => router.push(`/ventas/${item.sale.id}`)} />
          )
        }
      />
    </SafeAreaView>
  );
}

function DayHeader({ date, total, count, first }: { date: string; total: string; count: number; first: boolean }) {
  return (
    <View style={[styles.day, first && styles.dayFirst]} accessibilityRole="header">
      <AppText variant="bodyStrong">{dayHeading(date)}</AppText>
      <AppText variant="caption">
        {salesCount(count)} · {total}
      </AppText>
    </View>
  );
}

function SaleRow({ sale, onPress }: { sale: Sale; onPress: () => void }) {
  const fmt = useStoreFormat();
  const voided = sale.status === "voided";
  const subtitle = [fmt.formatTimeShort(sale.created_at), paymentLabel(sale.payment_method), sale.created_by_name].filter(Boolean).join(" · ");
  return (
    <>
      <ListRow
        title={itemsSummary(sale)}
        subtitle={subtitle}
        right={
          <View style={styles.right}>
            <AppText variant="money" style={voided ? styles.struck : undefined}>
              {fmt.formatCurrency(sale.total)}
            </AppText>
            {voided ? <Badge label="Anulada" tone="danger" /> : null}
          </View>
        }
        onPress={onPress}
        accessibilityLabel={`Venta de ${fmt.formatCurrency(sale.total)} a las ${fmt.formatTimeShort(sale.created_at)}${voided ? ", anulada" : ""}`}
        testID={`sale-${sale.id}`}
      />
      <Separator />
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  header: { padding: theme.space.lg, gap: theme.space.md },
  padded: { paddingHorizontal: theme.space.lg },
  listContent: { paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.xs },
  money: { fontVariant: ["tabular-nums"] },
  day: { paddingHorizontal: theme.space.lg, paddingTop: theme.space.lg, paddingBottom: theme.space.sm, gap: 2, backgroundColor: theme.colors.app.background },
  dayFirst: { paddingTop: 0 },
  right: { alignItems: "flex-end", gap: 4 },
  struck: { textDecorationLine: "line-through", color: theme.colors.text.muted },
});
