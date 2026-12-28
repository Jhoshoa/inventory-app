import { movementLabel } from "@inventory/core/products/detail";
import { STOCK_MOVEMENT_FILTERS } from "@inventory/core/reports/movements";
import { businessDateKey, saleWhen } from "@inventory/core/sales/list";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useStockMovementReport } from "@/data/queries/reportSections";
import { useIsOnline } from "@/features/sync/useConnection";
import { AppText, Card, ListRow } from "@/ui";
import { FilterChips, RangeChips, SectionBody, SectionScroll, useSectionRange } from "./sections";

type StockFilter = (typeof STOCK_MOVEMENT_FILTERS)[number]["value"];

/** Reportes › Movimientos de stock: qué entró y salió, y con cuánto quedó (también lo ve el cajero). */
export function StockMovementsScreen() {
  const router = useRouter();
  const online = useIsOnline() !== false;
  const { preset, setPreset, range, timeZone } = useSectionRange("today");
  const [type, setType] = useState<StockFilter>("all");
  const query = useStockMovementReport(range, type, timeZone, online);
  const items = query.data?.items ?? [];
  const today = businessDateKey(new Date(), timeZone);
  return (
    <SectionScroll refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
      <RangeChips preset={preset} onChange={setPreset} />
      <FilterChips label="Tipo de movimiento" options={STOCK_MOVEMENT_FILTERS} value={type} onChange={setType} />
      <SectionBody query={query} empty={items.length === 0} total={query.data?.total} shown={items.length}>
        <Card padded={false}>
          {items.map((movement) => {
            const positive = movement.quantity_delta > 0;
            return (
              <ListRow
                key={movement.id}
                title={movement.product_name ?? "Producto borrado"}
                subtitle={`${saleWhen(movement.created_at, today, timeZone)} · ${movementLabel(movement)}`}
                subtitleLines={2}
                right={
                  <AppText variant="bodyStrong" tone={positive ? "success" : "strong"}>
                    {positive ? "+" : "−"}
                    {Math.abs(movement.quantity_delta)} → {movement.stock_after}
                  </AppText>
                }
                onPress={movement.product_name ? () => router.push({ pathname: "/productos/[id]", params: { id: movement.product_id } }) : undefined}
                testID={`stock-report-${movement.id}`}
              />
            );
          })}
        </Card>
      </SectionBody>
    </SectionScroll>
  );
}
