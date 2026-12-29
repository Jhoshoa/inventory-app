import { chipLabel, directionLabels, SORT_FIELD_LABEL, STOCK_CHIPS, type ProductListCounts } from "@inventory/core/products";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText, Button, Chip, ChipRow, Sheet, theme } from "@/ui";
import { DEFAULT_FILTERS, SORT_FIELDS, withSort, type ListFilters } from "./listFilters";

/** "Filtrar productos" (tablero P01, la hoja de la web en el celular): stock, categoría y orden. */
export function ProductFiltersSheet({
  visible,
  filters,
  categories,
  counts,
  onChange,
  onClose,
}: {
  visible: boolean;
  filters: ListFilters;
  categories: string[];
  counts: Partial<ProductListCounts> | null;
  onChange: (next: ListFilters) => void;
  onClose: () => void;
}) {
  const directions = directionLabels(filters.sort);
  return (
    <Sheet visible={visible} title="Filtrar productos" onClose={onClose} testID="products-filter-sheet">
      <Pressable
        onPress={() => onChange(DEFAULT_FILTERS)}
        accessibilityRole="button"
        hitSlop={8}
        style={styles.clear}
        testID="products-filter-clear"
      >
        <AppText variant="bodyStrong" tone="brand">
          Limpiar
        </AppText>
      </Pressable>
      <View style={styles.group}>
        <AppText variant="label" tone="strong">
          Stock
        </AppText>
        <ChipRow radio label="Stock">
          {STOCK_CHIPS.map((chip) => (
            <Chip
              key={chip.value}
              radio
              label={chipLabel(chip.label, chip.count ? counts?.[chip.count] : undefined)}
              active={filters.stock === chip.value}
              onPress={() => onChange({ ...filters, stock: chip.value })}
              testID={`products-filter-stock-${chip.value}`}
            />
          ))}
        </ChipRow>
      </View>
      <View style={styles.group}>
        <AppText variant="label" tone="strong">
          Categoría
        </AppText>
        <ChipRow radio label="Categoría">
          <Chip radio label="Todas" active={!filters.category} onPress={() => onChange({ ...filters, category: null })} testID="products-filter-category-all" />
          {categories.map((name) => (
            <Chip
              key={name}
              radio
              label={name}
              active={filters.category === name}
              onPress={() => onChange({ ...filters, category: name })}
              testID={`products-filter-category-${name}`}
            />
          ))}
        </ChipRow>
        {categories.length === 0 ? <AppText variant="caption">Todavía no hay productos con categoría.</AppText> : null}
      </View>
      <View style={styles.group}>
        <AppText variant="label" tone="strong">
          Ordenar por
        </AppText>
        <ChipRow radio label="Ordenar por">
          {SORT_FIELDS.map((field) => (
            <Chip
              key={field}
              radio
              label={SORT_FIELD_LABEL[field]}
              active={filters.sort === field}
              onPress={() => onChange(withSort(filters, field))}
              testID={`products-filter-sort-${field}`}
            />
          ))}
        </ChipRow>
        <ChipRow radio label="Sentido">
          {(["asc", "desc"] as const).map((direction) => (
            <Chip
              key={direction}
              radio
              label={directions[direction]}
              active={filters.direction === direction}
              onPress={() => onChange({ ...filters, direction })}
              testID={`products-filter-direction-${direction}`}
            />
          ))}
        </ChipRow>
      </View>
      <Button title="Ver productos" onPress={onClose} testID="products-filter-done" />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  clear: { alignSelf: "flex-end", marginTop: -theme.space.sm },
  group: { gap: theme.space.sm },
});
