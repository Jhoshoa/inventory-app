import { transferLastStep, transferSize, transferTag } from "@inventory/core/transfers/format";
import type { Transfer, TransferBox } from "@inventory/core/transfers/types";
import { FlashList } from "@shopify/flash-list";
import { Stack, useRouter } from "expo-router";
import { ArrowRightLeft, FileUp, Plus } from "lucide-react-native";
import { useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useTransferList, useTransferSummary } from "@/data/queries/transfers";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Badge, Banner, Button, EmptyState, ListRow, Separator, SkeletonRows, theme } from "@/ui";
import { BOXES, firstBox, tagTone } from "./transferView";

/**
 * Transferencias de la sucursal en la que se está: por recibir, enviadas o todas. Toca
 * una para verla, recibirla o enviarla. Necesita conexión (lo decide el servidor).
 */
export function TransfersScreen() {
  const router = useRouter();
  const fmt = useStoreFormat();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const offline = online === false;
  const summary = useTransferSummary();
  const [chosen, setChosen] = useState<TransferBox | null>(null);
  const box = chosen ?? firstBox(summary.data);
  const list = useTransferList(box, !offline && !summary.isPending);
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const canSend = (summary.data?.can_send ?? false) && accessLevel(user) === "full";

  if (offline && !list.data) {
    return <EmptyState title="Sin conexión" body="Las transferencias necesitan internet: el stock lo mueve el servidor." />;
  }

  const count = (key: TransferBox) =>
    key === "incoming" ? summary.data?.incoming : key === "outgoing" ? summary.data?.outgoing : undefined;

  return (
    <View style={styles.flex}>
      <Stack.Screen options={{ title: "Transferencias" }} />
      <View style={styles.header}>
        {user?.branch_name ? (
          <AppText variant="caption">Sucursal {user.branch_name}</AppText>
        ) : null}
        <View style={styles.segment} accessibilityRole="tablist">
          {BOXES.map(({ key, label }) => {
            const n = count(key);
            const active = box === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setChosen(key)}
                style={[styles.segmentItem, active && styles.segmentActive]}
                testID={`box-${key}`}
              >
                <AppText variant="bodyStrong" tone={active ? "strong" : "muted"} numberOfLines={1}>
                  {n ? `${label} (${n})` : label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        {offline ? (
          <Banner variant="offline" title="Sin conexión">
            Lo que ves puede no estar al día.
          </Banner>
        ) : null}
        {summary.data?.branch_read_only ? (
          <Banner variant="warning" title="Sucursal en solo lectura">
            Sin Multi-sucursal activa, esta sucursal no envía ni recibe. Mira tu plan en Configuración › Plan y pagos.
          </Banner>
        ) : null}
        {canSend ? (
          <Button
            title="Nueva transferencia"
            icon={<Plus size={18} color={theme.colors.text.inverse} />}
            onPress={() => router.push("/transferencias/nueva")}
            disabled={offline}
            testID="transfer-new"
          />
        ) : null}
        {canSend ? (
          <Button
            title="Cargar por planilla"
            variant="secondary"
            icon={<FileUp size={18} color={theme.colors.text.strong} />}
            onPress={() => router.push("/transferencias/cargar")}
            disabled={offline}
            testID="transfer-stock-load"
          />
        ) : null}
      </View>

      {list.isPending ? (
        <View style={styles.padded}>
          <SkeletonRows rows={5} />
        </View>
      ) : list.isError && items.length === 0 ? (
        <EmptyState
          title="No se pudieron cargar"
          body={list.error.message}
          actionLabel="Reintentar"
          onAction={() => void list.refetch()}
        />
      ) : (
        <FlashList
          data={items}
          keyExtractor={(item) => item.id}
          ItemSeparatorComponent={Separator}
          contentContainerStyle={styles.listContent}
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
          }}
          refreshControl={
            <RefreshControl
              refreshing={list.isRefetching && !list.isFetchingNextPage}
              onRefresh={() => {
                void summary.refetch();
                void list.refetch();
              }}
              colors={[theme.colors.brand[600]]}
              tintColor={theme.colors.brand[600]}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={<ArrowRightLeft size={32} color={theme.colors.brand[600]} />}
              title={box === "incoming" ? "Nada por recibir" : box === "outgoing" ? "No enviaste transferencias" : "Todavía no hay transferencias"}
              body={canSend ? "Crea una para mandar stock a otra sucursal." : undefined}
            />
          }
          renderItem={({ item }) => <Row transfer={item} branchId={user?.branch_id ?? null} timeZone={fmt.locale.timezone} onPress={() => router.push(`/transferencias/${item.id}`)} />}
        />
      )}
    </View>
  );
}

function Row({ transfer, branchId, timeZone, onPress }: { transfer: Transfer; branchId: string | null; timeZone: string; onPress: () => void }) {
  const tag = transferTag(transfer, branchId);
  const outgoing = transfer.from_branch_id === branchId;
  return (
    <ListRow
      title={`${transfer.code} · ${outgoing ? `a ${transfer.to_branch_name}` : `de ${transfer.from_branch_name}`}`}
      subtitle={`${transferSize(transfer)} · ${transferLastStep(transfer, new Date(), timeZone)}`}
      subtitleLines={2}
      right={<Badge label={tag.label} tone={tagTone(tag)} />}
      onPress={onPress}
      accessibilityLabel={`${transfer.code}, ${tag.label}`}
      testID={`transfer-${transfer.code}`}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { padding: theme.space.lg, gap: theme.space.md },
  padded: { paddingHorizontal: theme.space.lg },
  listContent: { paddingBottom: theme.space.xxl },
  segment: { flexDirection: "row", gap: 4, padding: 4, borderRadius: theme.radius.control, backgroundColor: theme.colors.app.surfaceMuted },
  segmentItem: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.control, paddingHorizontal: 4 },
  segmentActive: { backgroundColor: theme.colors.app.surface },
});
