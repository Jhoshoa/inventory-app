import { canOpenCloseStore, canViewStoreDayReports } from "@inventory/core/auth";
import { cashDifference, eventLabel, isClosedToday, movementTypeLabel, personName, type CashMovementDirection } from "@inventory/core/cash";
import { useRouter } from "expo-router";
import { ArrowDownLeft, ArrowUpRight, LockKeyhole, ShoppingCart } from "lucide-react-native";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import {
  useCashAction,
  useCashMovements,
  useClosingPreview,
  useCloseReports,
  useStoreDayEvents,
  useStoreLocale,
  type CashAction,
  type CloseReport,
  type StoreDayEvent,
  type CashMovement,
  type ClosingPreview,
} from "@/data/queries/cash";
import { useStoreDay, type StoreDay } from "@/data/queries/home";
import { SessionBanners } from "@/features/sync/SessionBanners";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat, zoneCity } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { usePeopleNames } from "@/data/queries/reportSections";
import { AppText, Badge, Banner, Button, Card, Separator, Skeleton, theme } from "@/ui";
import { CloseCashForm, MovementForm, OpenCashForm, ReopenForm, VoidMovementForm } from "./CashForms";
import { businessDateText, savedDifferenceText } from "./cashView";

type Panel = { kind: "movement"; direction: CashMovementDirection } | { kind: "close" } | null;

/**
 * Caja (plan móvil M4): el dueño o encargado la abre, registra entradas y salidas y la cierra
 * contando el efectivo; el cajero solo ve si está abierta. Todo necesita red.
 */
export function CajaScreen() {
  const router = useRouter();
  const user = useSession((state) => state.user);
  const fmt = useStoreFormat();
  const online = useIsOnline();
  const runsCash = canOpenCloseStore(user?.role);
  const readOnly = accessLevel(user) !== "full";
  const storeDay = useStoreDay();
  const day = storeDay.data;
  const open = day?.status === "open";
  const closedToday = day ? isClosedToday(day) : false;
  const preview = useClosingPreview(runsCash && open);
  const movements = useCashMovements(day?.id, runsCash && open);
  const reports = useCloseReports(canViewStoreDayReports(user?.role));
  // Como la web: el historial de la jornada (abierta, o cerrada hoy) y quién hizo cada cosa.
  const events = useStoreDayEvents(day?.id, runsCash && !!day && (open || closedToday));
  const names = usePeopleNames(runsCash && online !== false).data ?? {};
  // La moneda se fija con la primera caja: mientras tanto se avisa (como en la web).
  const firstOpening = runsCash && !!day && !open && !day.first_business_date;
  const locale = useStoreLocale(firstOpening);
  const action = useCashAction();
  const [panel, setPanel] = useState<Panel>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const offline = online === false;
  const disabled = offline || readOnly;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.allSettled([storeDay.refetch(), preview.refetch(), movements.refetch(), reports.refetch(), events.refetch()]);
    setRefreshing(false);
  }, [storeDay, preview, movements, reports, events]);

  async function submit(next: CashAction): Promise<boolean> {
    setMessage(null);
    try {
      await action.mutateAsync(next);
      setMessage({ tone: "success", text: DONE_TEXT[next.kind] });
      setPanel(null);
      setVoiding(null);
      return true;
    } catch (error) {
      setMessage({ tone: "danger", text: error instanceof Error ? error.message : "No se pudo guardar. Intenta de nuevo." });
      return false;
    }
  }

  const lastReport = reports.data?.items[0] ?? null;
  const notice = locale.data && !locale.data.currency_locked ? locale.data : null;
  const countryName = notice ? notice.countries.find((country) => country.code === notice.country)?.name ?? notice.country : "";

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.brand[600]]} tintColor={theme.colors.brand[600]} />}
    >
      <SessionBanners />
      {offline && runsCash ? (
        <Banner variant="offline" title="Sin conexión">
          Abrir, cerrar y registrar movimientos necesita internet. Vender sí funciona sin red.
        </Banner>
      ) : null}
      {message ? (
        <Banner variant={message.tone} title={message.tone === "success" ? message.text : "No se pudo guardar"}>
          {message.tone === "danger" ? message.text : undefined}
        </Banner>
      ) : null}
      {storeDay.error && !day ? (
        <Banner variant="danger" title="No se pudo leer la caja" actionLabel="Reintentar" onAction={() => void storeDay.refetch()}>
          {storeDay.error.message}
        </Banner>
      ) : null}

      <Header day={day} loading={storeDay.isPending} openedBy={personName(names, day?.opened_by_user_id)} />

      {!runsCash ? (
        day ? (
          <Card style={styles.summary} testID="cash-cashier">
            <AppText variant="bodyStrong">
              {open
                ? `La caja está abierta${day.opened_at ? ` desde las ${fmt.formatTimeShort(day.opened_at)}` : ""}. Ya se puede vender.`
                : "La caja está cerrada. Pídele al dueño que la abra."}
            </AppText>
            {open ? (
              <Button title="Ir a Vender" icon={<ShoppingCart size={18} color={theme.colors.text.inverse} />} onPress={() => router.navigate("/vender")} testID="cash-go-sell" />
            ) : null}
          </Card>
        ) : null
      ) : day && !open ? (
        <>
          {notice ? (
            <Banner
              variant="warning"
              title="Es la primera caja"
              actionLabel="Cambiar país"
              onAction={() => router.push("/ajustes/pais")}
            >
              {`Al abrirla, la moneda queda fija en ${fmt.currencySymbol} (${notice.currency}) para ${countryName}. Si tu negocio está en otro país, cámbialo antes.`}
            </Banner>
          ) : null}
          <Card style={styles.summary} testID="cash-closed">
            <View style={[styles.icon, { backgroundColor: theme.colors.status.warningBg }]}>
              <LockKeyhole size={20} color={theme.colors.status.warning} />
            </View>
            <AppText variant="heading">La caja está cerrada</AppText>
            <AppText variant="body" tone="muted">
              {closedToday
                ? "La jornada de hoy ya se cerró. Si hace falta seguir vendiendo, reábrela."
                : "Para vender, abre la caja. Cuenta el dinero con el que empiezas."}
            </AppText>
          </Card>
          {closedToday ? (
            <>
              <ClosedSummary day={day} />
              <ReopenForm onSubmit={submit} pending={action.isPending} disabled={disabled} closedAt={day.closed_at ?? null} />
            </>
          ) : (
            <OpenCashForm onSubmit={submit} pending={action.isPending} disabled={disabled} lastOpeningAmount={lastReport?.opening_cash_amount ?? null} />
          )}
        </>
      ) : open ? (
        <>
          <Summary preview={preview.data} loading={preview.isPending} error={preview.error?.message} />
          {panel?.kind === "movement" ? (
            <MovementForm direction={panel.direction} onSubmit={submit} onCancel={() => setPanel(null)} pending={action.isPending} disabled={disabled} />
          ) : panel?.kind === "close" ? (
            <CloseCashForm expected={preview.data?.expected_cash_amount ?? null} onSubmit={submit} onCancel={() => setPanel(null)} pending={action.isPending} disabled={disabled} />
          ) : (
            <View style={styles.row}>
              <View style={styles.flex}>
                <Button title="Entrada" variant="secondary" icon={<ArrowDownLeft size={18} color={theme.colors.status.success} />} onPress={() => setPanel({ kind: "movement", direction: "in" })} disabled={disabled} testID="cash-in" />
              </View>
              <View style={styles.flex}>
                <Button title="Salida o gasto" variant="secondary" icon={<ArrowUpRight size={18} color={theme.colors.status.danger} />} onPress={() => setPanel({ kind: "movement", direction: "out" })} disabled={disabled} testID="cash-out" />
              </View>
            </View>
          )}
          <Movements
            items={movements.data?.items ?? []}
            loading={movements.isPending}
            voiding={voiding}
            onVoid={setVoiding}
            renderVoid={(movement) => (
              <VoidMovementForm
                onSubmit={(reason) => submit({ kind: "void", id: movement.id, void_reason: reason })}
                onCancel={() => setVoiding(null)}
                pending={action.isPending}
                disabled={disabled}
              />
            )}
            disabled={disabled}
          />
          {panel?.kind !== "close" ? (
            <Button title="Cerrar caja" variant="danger" icon={<LockKeyhole size={18} color={theme.colors.status.danger} />} onPress={() => setPanel({ kind: "close" })} disabled={disabled} testID="cash-close" />
          ) : null}
        </>
      ) : null}

      {runsCash && day && !open && lastReport ? <LastClose report={lastReport} onSee={() => router.push("/reportes/cierres")} /> : null}

      {runsCash && day && (open || closedToday) && events.data ? (
        <History events={events.data} names={names} openingCash={day.opening_cash_amount ?? null} />
      ) : null}
    </ScrollView>
  );
}

const DONE_TEXT: Record<CashAction["kind"], string> = {
  open: "Caja abierta: ya puedes vender",
  reopen: "Caja reabierta: ya puedes vender",
  close: "Caja cerrada",
  movement: "Movimiento registrado",
  void: "Movimiento anulado",
};

/** Arriba, como la web: si está abierta y desde cuándo (y quién la abrió). */
function Header({ day, loading, openedBy }: { day: StoreDay | undefined; loading: boolean; openedBy: string | null }) {
  const fmt = useStoreFormat();
  const open = day?.status === "open";
  return (
    <View style={styles.titleRow} testID="cash-status">
      {/* El título "Caja y jornada" está en la barra de arriba (como el h1 de la web). */}
      {day ? <Badge label={open ? "Abierta" : "Cerrada"} tone={open ? "success" : "neutral"} /> : null}
      {loading || !day ? (
        <Skeleton width="60%" height={14} />
      ) : (
        <AppText variant="caption" style={styles.flex} testID="cash-since">
          {open && day.opened_at ? `Desde ${fmt.formatTimeShort(day.opened_at)}${openedBy ? ` por ${openedBy}` : ""}` : businessDateText(fmt, day.business_date)}
          {` · ${zoneCity(fmt.timeZone)}`}
        </AppText>
      )}
    </View>
  );
}

/** Con la caja cerrada: el último cierre (vendido, contado y diferencia), como la web. */
function LastClose({ report, onSee }: { report: CloseReport; onSee: () => void }) {
  const fmt = useStoreFormat();
  const difference = report.counted_cash_amount !== null ? cashDifference(report.counted_cash_amount, report.expected_cash_amount) : null;
  return (
    <Card style={styles.summary} testID="cash-last-close">
      <AppText variant="caption" style={styles.caps}>
        {`ÚLTIMO CIERRE · ${businessDateText(fmt, report.business_date).toUpperCase()}`}
      </AppText>
      <View style={styles.stats}>
        <Stat label="Vendido" value={fmt.formatCurrency(report.sales_total)} />
        <Stat label="Efectivo contado" value={report.counted_cash_amount !== null ? fmt.formatCurrency(report.counted_cash_amount) : "Sin conteo"} />
        <Stat
          label="Diferencia"
          value={!difference ? "Sin conteo" : difference.kind === "even" ? "Cuadra" : `${difference.kind === "short" ? "−" : "+"} ${fmt.formatCurrency(difference.amount)}`}
          color={!difference ? theme.colors.text.muted : difference.kind === "even" ? theme.colors.status.success : theme.colors.status.warning}
        />
      </View>
      <View style={styles.start}>
        <Button title="Ver cierre" variant="secondary" onPress={onSee} testID="cash-see-close" />
      </View>
    </Card>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={styles.flex}>
      <AppText variant="caption">{label}</AppText>
      <AppText variant="bodyStrong" style={color ? { color } : undefined}>
        {value}
      </AppText>
    </View>
  );
}

/** "Historial de la jornada": apertura, cierres y reaperturas de hoy, con quién y a qué hora. */
function History({ events, names, openingCash }: { events: StoreDayEvent[]; names: Record<string, string>; openingCash: string | null }) {
  const fmt = useStoreFormat();
  return (
    <View style={styles.summary} testID="cash-history">
      <AppText variant="heading" accessibilityRole="header">
        Historial de la jornada
      </AppText>
      {events.length === 0 ? (
        <AppText variant="body" tone="muted">
          Aquí aparecen la apertura, los cierres y las reaperturas del día.
        </AppText>
      ) : (
        events.map((event) => {
          const who = personName(names, event.created_by_user_id);
          return (
            <Card key={event.id} style={styles.event}>
              <AppText variant="body">
                <AppText variant="bodyStrong">{eventLabel(event)}</AppText>
                <AppText variant="body" tone="muted">{` · ${fmt.formatTimeShort(event.created_at)}${who ? ` · ${who}` : ""}`}</AppText>
              </AppText>
              {event.event_type === "open" && openingCash !== null ? <AppText variant="caption">Caja inicial {fmt.formatCurrency(openingCash)}</AppText> : null}
              {event.note ? <AppText variant="caption">{event.note}</AppText> : null}
            </Card>
          );
        })
      )}
    </View>
  );
}

function ClosedSummary({ day }: { day: StoreDay }) {
  const fmt = useStoreFormat();
  return (
    <Card style={styles.summary}>
      <AppText variant="label">Cierre de hoy</AppText>
      <Line label="Contado" value={day.counted_cash_amount ? fmt.formatCurrency(day.counted_cash_amount) : "Sin contar"} />
      <Line label="Diferencia" value={savedDifferenceText(fmt, day.cash_difference_amount)} />
    </Card>
  );
}

function Summary({ preview, loading, error }: { preview: ClosingPreview | undefined; loading: boolean; error?: string }) {
  const fmt = useStoreFormat();
  if (error && !preview) return <Banner variant="danger" title="No se pudo leer el resumen">{error}</Banner>;
  if (loading || !preview) {
    return (
      <Card style={styles.summary}>
        <Skeleton width="40%" height={14} />
        <Skeleton width="70%" height={28} />
        <Skeleton width="90%" height={14} />
      </Card>
    );
  }
  return (
    <Card style={styles.summary}>
      <AppText variant="label">Debería haber en la caja</AppText>
      <AppText variant="display" style={styles.money} testID="cash-expected">
        {fmt.formatCurrency(preview.expected_cash_amount)}
      </AppText>
      <AppText variant="caption">Inicial + ventas en efectivo + entradas − salidas</AppText>
      <Separator />
      <Line label="Dinero inicial" value={fmt.formatCurrency(preview.opening_cash_amount)} />
      <Line label="Ventas en efectivo" value={fmt.formatCurrency(preview.cash_sales_total)} />
      <Line label="Entradas" value={`+ ${fmt.formatCurrency(preview.cash_movements_in_total)}`} />
      <Line label="Salidas" value={`− ${fmt.formatCurrency(preview.cash_movements_out_total)}`} />
      <Separator />
      <Line label={preview.sales_count === 1 ? "1 venta hoy" : `${preview.sales_count} ventas hoy`} value={fmt.formatCurrency(preview.sales_total)} strong />
      {Number(preview.qr_sales_total) > 0 ? <Line label="QR" value={fmt.formatCurrency(preview.qr_sales_total)} /> : null}
      {Number(preview.transfer_sales_total) > 0 ? <Line label="Transferencia" value={fmt.formatCurrency(preview.transfer_sales_total)} /> : null}
      {Number(preview.card_sales_total) > 0 ? <Line label="Tarjeta" value={fmt.formatCurrency(preview.card_sales_total)} /> : null}
      {preview.voided_sales_count > 0 ? <Line label="Anuladas" value={String(preview.voided_sales_count)} /> : null}
    </Card>
  );
}

function Movements({
  items,
  loading,
  voiding,
  onVoid,
  renderVoid,
  disabled,
}: {
  items: CashMovement[];
  loading: boolean;
  voiding: string | null;
  onVoid: (id: string | null) => void;
  renderVoid: (movement: CashMovement) => React.ReactNode;
  disabled: boolean;
}) {
  const fmt = useStoreFormat();
  return (
    <Card padded={false}>
      <AppText variant="label" style={styles.cardTitle}>
        Movimientos de hoy
      </AppText>
      {loading ? (
        <View style={styles.reportRow}>
          <Skeleton width="80%" height={16} />
        </View>
      ) : items.length === 0 ? (
        <AppText variant="caption" style={styles.reportRow}>
          Todavía no hay movimientos. Registra una entrada (por ejemplo, sencillo del banco) o una salida (un gasto, un retiro).
        </AppText>
      ) : (
        items.map((movement, index) => {
          const voided = !!movement.voided_at;
          const out = movement.direction === "out";
          return (
            <View key={movement.id}>
              {index > 0 ? <Separator /> : null}
              <View style={styles.movement}>
                <View style={styles.reportRow}>
                  <View style={styles.flex}>
                    <AppText variant="bodyStrong" style={voided && styles.voided}>
                      {movementTypeLabel(movement.movement_type)}
                    </AppText>
                    <AppText variant="caption" numberOfLines={2}>
                      {fmt.formatTimeShort(movement.occurred_at)}
                      {movement.note ? ` · ${movement.note}` : ""}
                      {voided ? ` · Anulado${movement.void_reason ? `: ${movement.void_reason}` : ""}` : ""}
                    </AppText>
                  </View>
                  <AppText variant="bodyStrong" tone={voided ? "muted" : out ? "danger" : "success"} style={voided && styles.voided}>
                    {out ? "− " : "+ "}
                    {fmt.formatCurrency(movement.amount)}
                  </AppText>
                </View>
                {!voided && voiding !== movement.id ? (
                  <Pressable accessibilityRole="button" onPress={() => onVoid(movement.id)} disabled={disabled} style={styles.voidLink} hitSlop={8}>
                    <AppText variant="label" tone={disabled ? "muted" : "danger"}>
                      Anular
                    </AppText>
                  </Pressable>
                ) : null}
                {voiding === movement.id ? <View style={styles.voidBox}>{renderVoid(movement)}</View> : null}
              </View>
            </View>
          );
        })
      )}
    </Card>
  );
}

function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.line}>
      <AppText variant={strong ? "bodyStrong" : "body"} tone={strong ? "strong" : "muted"}>
        {label}
      </AppText>
      <AppText variant={strong ? "bodyStrong" : "body"} tone="strong">
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  flex: { flex: 1 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: theme.space.sm, flexWrap: "wrap" },
  caps: { fontWeight: "700", letterSpacing: 0.4 },
  stats: { flexDirection: "row", gap: theme.space.md },
  start: { alignSelf: "flex-start" },
  event: { gap: 2, paddingVertical: theme.space.md },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  gapTop: { marginTop: theme.space.xs },
  summary: { gap: theme.space.sm },
  money: { fontVariant: ["tabular-nums"] },
  line: { flexDirection: "row", justifyContent: "space-between", gap: theme.space.md },
  cardTitle: { paddingHorizontal: theme.space.lg, paddingTop: theme.space.lg, paddingBottom: theme.space.sm },
  reportRow: { flexDirection: "row", alignItems: "center", gap: theme.space.md, paddingHorizontal: theme.space.lg, paddingVertical: theme.space.md },
  movement: { paddingBottom: theme.space.xs },
  voided: { textDecorationLine: "line-through" },
  voidLink: { alignSelf: "flex-end", paddingHorizontal: theme.space.lg, paddingBottom: theme.space.sm },
  voidBox: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
});
