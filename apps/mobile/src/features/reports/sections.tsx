import { datesForReportRange, RANGE_CHIPS } from "@inventory/core/reports/summary";
import type { ReportRangePreset } from "@inventory/core/reports/types";
import { useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, StyleSheet } from "react-native";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { AppText, Banner, Chip, ChipRow, EmptyState, Skeleton, theme } from "@/ui";

export type Preset = Exclude<ReportRangePreset, "custom" | "30d">;

/** El rango de una sección (Hoy · 7 días · Mes) con el día de hoy en la zona de la tienda. */
export function useSectionRange(initial: Preset = "7d") {
  const fmt = useStoreFormat();
  const [preset, setPreset] = useState<Preset>(initial);
  const range = datesForReportRange(preset, new Date(), fmt.locale.timezone);
  return { preset, setPreset, range, timeZone: fmt.locale.timezone };
}

export function RangeChips({ preset, onChange }: { preset: Preset; onChange: (preset: Preset) => void }) {
  return (
    <ChipRow label="Rango" radio>
      {RANGE_CHIPS.map((chip) => (
        <Chip key={chip.value} label={chip.label} active={preset === chip.value} radio onPress={() => onChange(chip.value)} testID={`section-range-${chip.value}`} />
      ))}
    </ChipRow>
  );
}

export function FilterChips<T extends string>({ options, value, onChange, label }: { options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void; label: string }) {
  return (
    <ChipRow label={label} radio>
      {options.map((option) => (
        <Chip key={option.value} label={option.label} active={value === option.value} radio onPress={() => onChange(option.value)} testID={`section-filter-${option.value}`} />
      ))}
    </ChipRow>
  );
}

/** El marco de cada sección: sin internet lo dice, se puede tirar para actualizar. */
export function SectionScroll({ children, refreshing, onRefresh }: { children: ReactNode; refreshing: boolean; onRefresh: () => void }) {
  const online = useIsOnline();
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.brand[600]]} tintColor={theme.colors.brand[600]} />}
    >
      {online === false ? (
        <Banner variant="offline" title="Sin conexión">
          Los reportes se calculan en el servidor: se ven con internet.
        </Banner>
      ) : null}
      {children}
    </ScrollView>
  );
}

export function SectionBody({
  query,
  empty,
  children,
  total,
  shown,
}: {
  query: { isPending: boolean; error: Error | null; refetch: () => unknown };
  empty: boolean;
  children: ReactNode;
  total?: number;
  shown?: number;
}) {
  if (query.isPending) return <Skeleton height={180} />;
  if (query.error) return <EmptyState title="No se pudo cargar" body={query.error.message} actionLabel="Reintentar" onAction={() => void query.refetch()} />;
  if (empty) return <EmptyState title="Nada en este rango" body="Prueba con otro rango o filtro." />;
  return (
    <>
      {children}
      {total !== undefined && shown !== undefined && total > shown ? (
        <AppText variant="caption" tone="muted">
          Se muestran los primeros {shown} de {total}. Para verlos todos, descarga el archivo en Descargas.
        </AppText>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.md, paddingBottom: theme.space.xxl },
});
