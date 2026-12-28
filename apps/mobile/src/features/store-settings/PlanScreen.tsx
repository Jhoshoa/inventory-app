import { accountSummary, historyLine, planCard, planFacts, priceRows } from "@inventory/core/settings/billing";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useBillingHistory, useBillingStatus } from "@/data/queries/billing";
import { useStoreFormat } from "@/lib/format";
import { AppText, Banner, Card, EmptyState, Separator, theme } from "@/ui";
import { SettingsGate, SettingsLoading } from "./common";

/**
 * Ajustes › Plan (plan móvil F6), solo para ver: el estado del plan, lo que se paga al mes, el
 * saldo, las fechas y el historial. Sin botón de pago ni de cambiar de plan (regla de Google
 * Play), y con los textos neutrales de `planCard`.
 */
export function PlanScreen() {
  return (
    <SettingsGate>
      <Plan />
    </SettingsGate>
  );
}

function Plan() {
  const fmt = useStoreFormat();
  const status = useBillingStatus(true);
  const history = useBillingHistory(true);
  if (status.isPending) return <SettingsLoading />;
  if (status.error) return <EmptyState title="No se pudo leer tu plan" body={status.error.message} actionLabel="Reintentar" onAction={() => void status.refetch()} />;
  const billing = status.data;
  const money = (value: string | number) => fmt.formatCurrency(value);
  const card = planCard(billing, { neutral: true });
  const price = priceRows(billing, money);
  const account = accountSummary(billing, money);
  const items = history.data ?? [];
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={status.isRefetching}
          onRefresh={() => void Promise.all([status.refetch(), history.refetch()])}
          colors={[theme.colors.brand[600]]}
          tintColor={theme.colors.brand[600]}
        />
      }
    >
      <Banner variant={card.tone} title={card.title}>
        {`${card.headline}. ${card.detail}`}
      </Banner>

      {price ? (
        <Card>
          <View style={styles.gap}>
            <AppText variant="bodyStrong">Lo que pagas al mes</AppText>
            {price.rows.map((row) => (
              <Line key={row.label} label={row.detail ? `${row.label} · ${row.detail}` : row.label} value={row.amount} />
            ))}
            <Separator />
            <Line label="Total al mes" value={price.total} strong />
            <AppText variant="caption" tone="muted">
              Cuentan las sucursales activas. Si desactivas una, deja de contar desde el próximo cobro.
            </AppText>
          </View>
        </Card>
      ) : null}

      {account ? (
        <Card>
          <View style={styles.gap}>
            <AppText variant="bodyStrong">Tu cuenta</AppText>
            {account.balance ? (
              <AppText variant="title" tone={account.owes ? "danger" : "success"} testID="plan-balance">
                {account.balance}
              </AppText>
            ) : null}
            {account.pending.map((charge, index) => (
              <Line key={index} label={charge.concept} hint={charge.detail.join(" · ")} value={charge.remaining} />
            ))}
          </View>
        </Card>
      ) : null}

      <Card>
        <View style={styles.gap}>
          <AppText variant="bodyStrong">Suscripción</AppText>
          {planFacts(billing).map(([label, value]) => (
            <Line key={label} label={label} value={value} />
          ))}
        </View>
      </Card>

      <Card>
        <View style={styles.gap}>
          <AppText variant="bodyStrong">Historial</AppText>
          {history.isPending ? (
            <AppText tone="muted">Cargando…</AppText>
          ) : items.length === 0 ? (
            <AppText tone="muted">Todavía no hay cambios en tu plan.</AppText>
          ) : (
            items.map((entry) => {
              const line = historyLine(entry, fmt.locale.timezone);
              return <Line key={entry.id} label={`${line.date} · ${line.reason}`} value={line.who} muted />;
            })
          )}
        </View>
      </Card>
    </ScrollView>
  );
}

function Line({ label, value, hint, strong = false, muted = false }: { label: string; value: string; hint?: string; strong?: boolean; muted?: boolean }) {
  return (
    <View style={styles.line}>
      <View style={styles.flex}>
        <AppText variant={strong ? "bodyStrong" : "body"}>{label}</AppText>
        {hint ? <AppText variant="caption">{hint}</AppText> : null}
      </View>
      <AppText variant={strong ? "bodyStrong" : muted ? "caption" : "bodyStrong"}>{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.sm },
  line: { flexDirection: "row", gap: theme.space.md, alignItems: "flex-start" },
  flex: { flex: 1, minWidth: 0 },
});
