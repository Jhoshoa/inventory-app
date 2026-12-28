import { X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { openCatalog } from "@/data/db/database";
import type { CatalogProduct } from "@/data/db/catalogRepository";
import { useStoreFormat } from "@/lib/format";
import { sessionScope, useSession } from "@/session/sessionStore";
import { AppText, Button, ListRow, theme } from "@/ui";

export const MAX_FEATURED = 10;

/** Los productos del carrusel de la vitrina, en orden (hasta 10). Busca en el catálogo del teléfono. */
export function FeaturedPicker({ ids, onChange, error }: { ids: string[]; onChange: (ids: string[]) => void; error?: string }) {
  const fmt = useStoreFormat();
  const [chosen, setChosen] = useState<CatalogProduct[]>([]);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CatalogProduct[]>([]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const scope = sessionScope(useSession.getState().user);
      if (!scope) return;
      const catalog = await openCatalog(scope);
      const found = await Promise.all(ids.map((id) => catalog.getById(id)));
      if (alive) setChosen(found.filter((p): p is CatalogProduct => !!p));
    })();
    return () => {
      alive = false;
    };
  }, [ids]);

  useEffect(() => {
    if (!adding) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const scope = sessionScope(useSession.getState().user);
      if (!scope) return;
      const rows = await (await openCatalog(scope)).search({ query, limit: 20 });
      if (alive) setResults(rows.filter((row) => !ids.includes(row.id)));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [adding, query, ids]);

  return (
    <View style={styles.wrap}>
      <AppText variant="caption">
        {ids.length ? `${ids.length} de ${MAX_FEATURED}` : "Sin elegir: se muestran los productos en oferta."}
      </AppText>
      {chosen.map((product) => (
        <View key={product.id} style={styles.row}>
          <View style={styles.flex}>
            <AppText variant="bodyStrong">{product.name}</AppText>
            <AppText variant="caption">{fmt.formatCurrency(product.effectivePrice)}</AppText>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Quitar ${product.name} de destacados`}
            hitSlop={10}
            onPress={() => onChange(ids.filter((id) => id !== product.id))}
            testID={`featured-remove-${product.id}`}
          >
            <X size={20} color={theme.colors.text.muted} />
          </Pressable>
        </View>
      ))}
      {error ? (
        <AppText variant="caption" tone="danger">
          {error}
        </AppText>
      ) : null}
      {adding ? (
        <View style={styles.wrap}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar producto"
            placeholderTextColor={theme.colors.text.disabled}
            accessibilityLabel="Buscar producto para destacar"
            autoFocus
            style={styles.search}
            testID="featured-search"
          />
          {results.slice(0, 8).map((product) => (
            <ListRow
              key={product.id}
              title={product.name}
              subtitle={fmt.formatCurrency(product.effectivePrice)}
              onPress={() => {
                onChange([...ids, product.id]);
                if (ids.length + 1 >= MAX_FEATURED) setAdding(false);
              }}
              testID={`featured-add-${product.id}`}
            />
          ))}
          <Button title="Listo" variant="secondary" onPress={() => setAdding(false)} />
        </View>
      ) : ids.length < MAX_FEATURED ? (
        <Button title="Agregar destacado" variant="secondary" onPress={() => setAdding(true)} testID="featured-open" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: theme.space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.md, paddingVertical: theme.space.xs },
  flex: { flex: 1 },
  search: {
    minHeight: theme.controlHeight,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    fontFamily: theme.fonts.regular,
    fontSize: 16,
    color: theme.colors.text.strong,
  },
});
