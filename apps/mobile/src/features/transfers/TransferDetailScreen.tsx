import { canCancelTransfer } from "@inventory/core/auth";
import { shortDate } from "@inventory/core/products";
import { REASON_TEXT, receivedLines, stepWhen, transferTag } from "@inventory/core/transfers/format";
import { transferActions } from "@inventory/core/transfers/payload";
import type { DifferenceReason, Transfer } from "@inventory/core/transfers/types";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { ApiError } from "@/data/api/errors";
import { useTransfer, useTransferStep, useTransferSummary, type TransferStep } from "@/data/queries/transfers";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Badge, Banner, Button, Card, Chip, ChipRow, EmptyState, QuantityStepper, Skeleton, theme } from "@/ui";
import { tagTone } from "./transferView";

const REASONS: DifferenceReason[] = ["missing", "damaged", "other"];

/**
 * Una transferencia. Lo que se puede hacer depende de la sucursal en la que se está: en la
 * que envía, editar y enviar el borrador o cancelar mientras no llegue; en la destino,
 * recibir (con lo que faltó y por qué). La API vuelve a revisar todo.
 */
export function TransferDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const fmt = useStoreFormat();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const offline = online === false;
  const transfer = useTransfer(id, !offline);
  const summary = useTransferSummary();
  const step = useTransferStep();
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  if (offline && !transfer.data) {
    return <EmptyState title="Sin conexión" body="Para ver la transferencia necesitas internet." />;
  }
  if (transfer.isPending) {
    return (
      <View style={styles.content}>
        <Skeleton height={90} radius={theme.radius.card} />
        <Skeleton height={200} radius={theme.radius.card} />
      </View>
    );
  }
  if (!transfer.data) {
    return (
      <EmptyState
        title="No se pudo cargar la transferencia"
        body={transfer.error?.message ?? "Intenta de nuevo."}
        actionLabel="Reintentar"
        onAction={() => void transfer.refetch()}
      />
    );
  }

  const item = transfer.data;
  const branchId = user?.branch_id ?? null;
  const writable = accessLevel(user) === "full";
  const actions = transferActions(item, branchId, {
    canSend: (summary.data?.can_send ?? false) && writable,
    canCancel: canCancelTransfer(user?.role) && writable,
  });
  const tag = transferTag(item, branchId);
  const zone = fmt.locale.timezone;

  async function run(next: TransferStep, done: (t: Transfer) => string) {
    setNotice(null);
    try {
      const result = await step.mutateAsync(next);
      setNotice({ tone: "success", text: done(result) });
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof ApiError ? error.message : "No se pudo guardar. Revisa tu conexión." });
    }
  }

  function confirmCancel() {
    Alert.alert(
      `¿Cancelar ${item.code}?`,
      item.status === "sent"
        ? `Las ${item.units} u. vuelven a ${item.from_branch_name}, a los mismos lotes.`
        : "El borrador se cancela. El stock no cambia.",
      [
        { text: "No", style: "cancel" },
        { text: "Sí, cancelar", style: "destructive", onPress: () => void run({ kind: "cancel", id: item.id }, (t) => `${t.code} cancelada`) },
      ],
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl refreshing={transfer.isRefetching} onRefresh={() => void transfer.refetch()} colors={[theme.colors.brand[600]]} tintColor={theme.colors.brand[600]} />
      }
    >
      <Card style={styles.gap}>
        <View style={styles.titleRow}>
          <AppText variant="title" accessibilityRole="header">
            {item.code}
          </AppText>
          <Badge label={tag.label} tone={tagTone(tag)} />
        </View>
        <AppText variant="bodyStrong" testID="transfer-route">
          {item.from_branch_name} → {item.to_branch_name}
        </AppText>
        <AppText variant="caption">
          {item.products === 1 ? "1 producto" : `${item.products} productos`} · {item.units} u.
          {item.note ? ` · nota: ${item.note}` : ""}
        </AppText>
      </Card>

      {offline ? (
        <Banner variant="offline" title="Sin conexión">
          Para enviar, recibir o cancelar necesitas internet.
        </Banner>
      ) : null}
      {notice ? (
        <Banner variant={notice.tone} title={notice.tone === "success" ? "Listo" : "No se guardó"}>
          {notice.text}
        </Banner>
      ) : null}

      {actions.receive ? (
        <ReceivePanel
          key={item.id}
          transfer={item}
          pending={step.isPending}
          disabled={offline}
          onReceive={(lines) =>
            void run({ kind: "receive", id: item.id, items: lines }, (t) => `Recibida: entraron ${t.units - t.missing} u. a ${t.to_branch_name}`)
          }
        />
      ) : (
        <Card style={styles.gap}>
          <AppText variant="heading">Productos</AppText>
          {(item.items ?? []).map((line, index) => {
            const short = line.quantity_received !== null && line.quantity_received < line.quantity;
            return (
              <View key={line.product_id} style={[styles.line, index > 0 && styles.lineBorder]}>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong" numberOfLines={2}>
                    {line.product_name}
                  </AppText>
                  {line.batches.length > 0 ? (
                    <AppText variant="caption">{line.batches.map((batch) => `${batch.quantity} vence ${shortDate(batch.expires_on)}`).join(" · ")}</AppText>
                  ) : null}
                  {short ? (
                    <AppText variant="caption" tone="danger">
                      Llegaron {line.quantity_received} de {line.quantity}
                      {line.difference_reason ? ` · ${REASON_TEXT[line.difference_reason]}` : ""}
                    </AppText>
                  ) : null}
                </View>
                <AppText variant="bodyStrong">{line.quantity}</AppText>
              </View>
            );
          })}
        </Card>
      )}

      <Card style={styles.gap}>
        <AppText variant="heading">Historial</AppText>
        <AppText variant="body">
          {stepWhen(item.created_at, new Date(), zone)} · {item.created.name ?? "Alguien"} creó el borrador
        </AppText>
        {item.sent?.at ? (
          <AppText variant="body">
            {stepWhen(item.sent.at, new Date(), zone)} · {item.sent.name ?? "Alguien"} la envió
          </AppText>
        ) : null}
        {item.received?.at ? (
          <AppText variant="body">
            {stepWhen(item.received.at, new Date(), zone)} · {item.received.name ?? "Alguien"} la recibió
            {item.missing > 0 ? ` (faltaron ${item.missing} u.)` : ""}
          </AppText>
        ) : null}
        {item.cancelled?.at ? (
          <AppText variant="body">
            {stepWhen(item.cancelled.at, new Date(), zone)} · {item.cancelled.name ?? "Alguien"} la canceló
          </AppText>
        ) : null}
      </Card>

      {actions.send ? (
        <Button
          title={`Enviar ${item.units} u. a ${item.to_branch_name}`}
          onPress={() => void run({ kind: "send", id: item.id }, (t) => `${t.code} enviada a ${t.to_branch_name}`)}
          loading={step.isPending}
          disabled={offline}
          testID="transfer-send"
        />
      ) : null}
      {actions.edit ? (
        <Button title="Editar borrador" variant="secondary" onPress={() => router.push(`/transferencias/editar/${item.id}`)} disabled={offline || step.isPending} testID="transfer-edit" />
      ) : null}
      {actions.cancel ? (
        <>
          <Button title="Cancelar transferencia" variant="danger" onPress={confirmCancel} disabled={offline || step.isPending} testID="transfer-cancel" />
          {item.status === "sent" ? (
            <AppText variant="caption">
              Cancelar devuelve las {item.units} u. a {item.from_branch_name}. Solo mientras no se haya recibido.
            </AppText>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

function ReceivePanel({
  transfer,
  pending,
  disabled,
  onReceive,
}: {
  transfer: Transfer;
  pending: boolean;
  disabled: boolean;
  onReceive: (lines: NonNullable<ReturnType<typeof receivedLines>>) => void;
}) {
  const items = transfer.items ?? [];
  const [arrived, setArrived] = useState<Record<string, number>>({});
  const [reasons, setReasons] = useState<Record<string, DifferenceReason | undefined>>({});
  const lines = receivedLines(items, arrived, reasons);
  const total = items.reduce((sum, item) => sum + Math.min(item.quantity, arrived[item.product_id] ?? item.quantity), 0);

  return (
    <Card style={styles.gap}>
      <AppText variant="heading">Recibir</AppText>
      <AppText variant="caption">
        De {transfer.from_branch_name}
        {transfer.sent?.name ? ` · envió ${transfer.sent.name}` : ""}. Si llegó menos, baja la cantidad y di por qué.
      </AppText>
      {items.map((item, index) => {
        const value = Math.min(item.quantity, arrived[item.product_id] ?? item.quantity);
        const missing = item.quantity - value;
        return (
          <View key={item.product_id} style={[styles.receive, index > 0 && styles.lineBorder]}>
            <View style={styles.line}>
              <View style={styles.flex}>
                <AppText variant="bodyStrong" numberOfLines={2}>
                  {item.product_name}
                </AppText>
                <AppText variant="caption">Enviaron {item.quantity}</AppText>
              </View>
              <QuantityStepper
                value={value}
                min={0}
                max={item.quantity}
                name={item.product_name}
                onChange={(next) => setArrived((current) => ({ ...current, [item.product_id]: next }))}
                testID={`arrived-${item.product_id}`}
              />
            </View>
            {missing > 0 ? (
              <>
                <AppText variant="label" tone="danger">
                  Falta {missing} · ¿por qué?
                </AppText>
                <ChipRow radio label={`Por qué faltó ${item.product_name}`}>
                  {REASONS.map((reason) => (
                    <Chip
                      key={reason}
                      radio
                      label={REASON_TEXT[reason]}
                      active={reasons[item.product_id] === reason}
                      onPress={() => setReasons((current) => ({ ...current, [item.product_id]: reason }))}
                      testID={`reason-${item.product_id}-${reason}`}
                    />
                  ))}
                </ChipRow>
              </>
            ) : null}
          </View>
        );
      })}
      <AppText variant="caption" testID="receive-total">
        Entran {total} u. a {transfer.to_branch_name}. La diferencia queda registrada en la transferencia.
      </AppText>
      <Button
        title={lines === null ? "Di por qué faltó" : "Confirmar recepción"}
        onPress={() => lines && onReceive(lines)}
        loading={pending}
        disabled={disabled || lines === null}
        testID="transfer-receive"
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.sm },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.sm },
  line: { flexDirection: "row", alignItems: "center", gap: theme.space.md, paddingVertical: theme.space.sm },
  lineBorder: { borderTopWidth: 1, borderTopColor: theme.colors.app.border },
  receive: { gap: theme.space.sm, paddingVertical: theme.space.sm },
});
