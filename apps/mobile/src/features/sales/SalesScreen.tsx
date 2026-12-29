import { activePreset, businessDateKey, dayHeading, itemsSummary, paymentLabel, rangeLabel, STATUS_CHIPS, validateRange } from "@inventory/core/sales/list";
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
import { dateFromIso } from "@/ui/DateField";
import { AppText, Badge, Banner, Card, Chip, ChipRow, DateField, EmptyState, ListRow, Skeleton, SkeletonRows, theme } from "@/ui";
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
  const [status, setStatus] = useState<SaleStatusFilter>("all");
  const [firstDay, setFirstDay] = useState<string | null>(null);
  // Como la web: los chips son atajos de fechas y "Elegir fechas" abre Desde/Hasta.
  const [dates, setDates] = useState<{ from_date: string; to_date: string } | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [draft, setDraft] = useState<{ from: string; to: string }>({ from: today, to: today });
  const [dateError, setDateError] = useState<string | null>(null);
  const range = dates ? { ...dates, status } : rangeFor("today", today, firstDay, status);
  const preset = activePreset(range.from_date, range.to_date, today, firstDay);
  const label = rangeLabel(range.from_date, range.to_date, today, firstDay);
  const list = useSalesList(range, !offline);
  const summary = useSalesSummary(range, !offline);
  const sales = list.data?.pages.flatMap((page) => page.items) ?? [];
  const known = list.data?.pages[0]?.first_business_date ?? null;
  // El primer día de la tienda llega con la lista: recorta "7 días" y esconde "Ayer" el primer día.
  if (known !== firstDay && known) setFirstDay(known);
  const rows = salesRows(sales, zone);
  const chips = quickRanges(today, firstDay);

  function pickPreset(value: QuickRange) {
    const next = rangeFor(value, today, firstDay, status);
    setCustomOpen(false);
    setDateError(null);
    setDraft({ from: next.from_date, to: next.to_date });
    setDates({ from_date: next.from_date, to_date: next.to_date });
  }

  function applyDates(from: string, to: string) {
    setDraft({ from, to });
    const invalid = validateRange(from, to, firstDay);
    setDateError(invalid);
    if (!invalid) setDates({ from_date: from, to_date: to });
  }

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
      <ChipRow label="Fechas" radio>
        {chips.map((chip) => (
          <Chip key={chip.value} label={chip.label} active={!customOpen && preset === chip.value} radio onPress={() => pickPreset(chip.value)} testID={`range-${chip.value}`} />
        ))}
        <Chip label="Elegir fechas" active={customOpen || preset === "custom"} radio onPress={() => setCustomOpen((open) => !open)} testID="range-custom" />
      </ChipRow>
      {customOpen ? (
        <View style={styles.dates} testID="sales-dates">
          <View style={styles.flex}>
            <DateField
              label="Desde"
              value={draft.from}
              display={(iso) => iso.split("-").reverse().join("/")}
              minimumDate={firstDay ? dateFromIso(firstDay) : undefined}
              maximumDate={dateFromIso(today)}
              onChange={(iso) => applyDates(iso, draft.to)}
              testID="sales-from"
            />
          </View>
          <View style={styles.flex}>
            <DateField
              label="Hasta"
              value={draft.to}
              display={(iso) => iso.split("-").reverse().join("/")}
              minimumDate={firstDay ? dateFromIso(firstDay) : undefined}
              maximumDate={dateFromIso(today)}
              onChange={(iso) => applyDates(draft.from, iso)}
              testID="sales-to"
            />
          </View>
        </View>
      ) : null}
      {dateError ? (
        <AppText variant="caption" tone="danger" accessibilityLiveRegion="polite" testID="sales-dates-error">
          {dateError}
        </AppText>
      ) : null}
      <ChipRow label="Estado" radio>
        {STATUS_CHIPS.map((chip) => (
          <Chip
            key={chip.value}
            label={chip.value === "voided" && summary.data?.voided ? `${chip.label} · ${summary.data.voided}` : chip.label}
            active={status === chip.value}
            radio
            onPress={() => setStatus(chip.value)}
            testID={`status-${chip.value}`}
          />
        ))}
      </ChipRow>
      {summary.isPending && !offline ? (
        <Skeleton height={88} radius={theme.radius.card} />
      ) : summary.data ? (
        <Card style={styles.summary} testID="sales-summary">
          <View style={styles.flex}>
            <AppText variant="caption">
              {label} · {salesCount(summary.data.count)}
            </AppText>
            <AppText variant="title" style={styles.money}>
              {fmt.formatCurrency(summary.data.total)}
            </AppText>
            {summary.data.voided ? (
              <AppText variant="caption" tone="danger">
                {summary.data.voided === 1 ? "1 anulada (no suma)" : `${summary.data.voided} anuladas (no suman)`}
              </AppText>
            ) : null}
          </View>
          {summary.data.byMethod.length > 0 ? (
            <View style={styles.methods}>
              {summary.data.byMethod.slice(0, 2).map((item) => (
                <AppText key={item.method} variant="caption" style={styles.money}>
                  {paymentLabel(item.method)} {Number.isInteger(item.total) ? fmt.formatNumber(item.total, { maximumFractionDigits: 0 }) : fmt.formatAmount(item.total)}
                </AppText>
              ))}
            </View>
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
              icon={<ReceiptText size={32} color={theme.colors.text.muted} />}
              title={
                status === "voided"
                  ? "Sin ventas anuladas"
                  : status === "completed"
                    ? "Sin ventas completadas"
                    : label === "Hoy"
                      ? "Todavía no hay ventas hoy"
                      : "Sin ventas en estas fechas"
              }
              body={label === "Hoy" && status === "all" ? "Las ventas que registres en Vender aparecen aquí." : "Prueba con otras fechas."}
              actionLabel={label === "Hoy" && status === "all" ? "Ir a Vender" : undefined}
              onAction={label === "Hoy" && status === "all" ? () => router.navigate("/vender") : undefined}
            />
          )
        }
        renderItem={({ item, index }) =>
          item.kind === "day" ? (
            <DayHeader date={item.date} total={fmt.formatCurrency(item.total)} count={item.count} first={index === 0} />
          ) : (
            <SaleRow
              sale={item.sale}
              first={rows[index - 1]?.kind !== "sale"}
              last={rows[index + 1]?.kind !== "sale"}
              onPress={() => router.push(`/ventas/${item.sale.id}`)}
            />
          )
        }
      />
    </SafeAreaView>
  );
}

// Como la web en el celular: el día en mayúsculas con su total, y sus ventas en una tarjeta.
function DayHeader({ date, total, count, first }: { date: string; total: string; count: number; first: boolean }) {
  return (
    <View style={[styles.day, first && styles.dayFirst]} accessibilityRole="header" accessibilityLabel={`${dayHeading(date)}: ${salesCount(count)}, ${total}`}>
      <AppText variant="caption" style={styles.dayTitle}>
        {dayHeading(date).toUpperCase()}
      </AppText>
      <AppText variant="caption" style={[styles.dayTitle, styles.money]}>
        {total}
      </AppText>
    </View>
  );
}

function SaleRow({ sale, first, last, onPress }: { sale: Sale; first: boolean; last: boolean; onPress: () => void }) {
  const fmt = useStoreFormat();
  const voided = sale.status === "voided";
  const subtitle = [fmt.formatTimeShort(sale.created_at), paymentLabel(sale.payment_method), sale.created_by_name].filter(Boolean).join(" · ");
  return (
    <View style={[styles.saleCard, first && styles.saleFirst, last && styles.saleLast, !first && styles.saleDivider]}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  header: { padding: theme.space.lg, gap: theme.space.md },
  padded: { paddingHorizontal: theme.space.lg },
  listContent: { paddingBottom: theme.space.xxl },
  flex: { flex: 1, minWidth: 0 },
  dates: { flexDirection: "row", gap: theme.space.sm },
  summary: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  methods: { alignItems: "flex-end", gap: 2 },
  money: { fontVariant: ["tabular-nums"] },
  day: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: theme.space.lg + 4,
    paddingTop: theme.space.lg,
    paddingBottom: theme.space.sm,
    backgroundColor: theme.colors.app.background,
  },
  dayFirst: { paddingTop: 0 },
  dayTitle: { fontWeight: "700", letterSpacing: 0.4 },
  saleCard: {
    marginHorizontal: theme.space.lg,
    overflow: "hidden",
    backgroundColor: theme.colors.app.surface,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: theme.colors.app.border,
  },
  saleFirst: { borderTopWidth: 1, borderTopLeftRadius: theme.radius.card, borderTopRightRadius: theme.radius.card },
  saleLast: { borderBottomWidth: 1, borderBottomLeftRadius: theme.radius.card, borderBottomRightRadius: theme.radius.card },
  saleDivider: { borderTopWidth: StyleSheet.hairlineWidth },
  right: { alignItems: "flex-end", gap: 4 },
  struck: { textDecorationLine: "line-through", color: theme.colors.text.muted },
});
