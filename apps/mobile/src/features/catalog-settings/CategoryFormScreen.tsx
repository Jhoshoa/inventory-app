import { CATEGORY_LIMITS, categoryConflictField, nextSku, suggestSkuPrefix, validateProductCategoryForm, type ProductCategory, type ProductCategoryFormValues } from "@inventory/core/catalog/categories";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ApiError } from "@/data/api/errors";
import { useAllCategories, useSaveCategory } from "@/data/queries/catalogAdmin";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "@/features/store-settings/common";
import { AppText, Banner, Button, Card, EmptyState, TextField } from "@/ui";

/** Nueva categoría (sin id) o editar una: nombre y prefijo del SKU. */
export function CategoryFormScreen({ categoryId }: { categoryId?: string }) {
  return (
    <SettingsGate>
      <CategoryLoader categoryId={categoryId} />
    </SettingsGate>
  );
}

function CategoryLoader({ categoryId }: { categoryId?: string }) {
  const list = useAllCategories();
  if (!categoryId) return <CategoryForm initial={{ name: "", sku_prefix: "" }} />;
  if (list.isPending) return <SettingsLoading />;
  const category = list.data?.items.find((item) => item.id === categoryId);
  if (!category) return <EmptyState title="No encontramos esa categoría" body="Vuelve a Categorías e inténtalo de nuevo." />;
  return <CategoryForm categoryId={categoryId} initial={{ name: category.name, sku_prefix: category.sku_prefix }} nextNumber={category.next_sku_number} />;
}

type Errors = Partial<Record<keyof ProductCategoryFormValues, string>>;

function CategoryForm({ categoryId, initial, nextNumber }: { categoryId?: string; initial: ProductCategoryFormValues; nextNumber?: number }) {
  const router = useRouter();
  const canSave = useCanSave();
  return (
    <SettingsScroll>
      <ReadOnlyNotice />
      <CategoryEditor
        categoryId={categoryId}
        initial={initial}
        nextNumber={nextNumber}
        submitLabel={categoryId ? "Guardar" : "Crear categoría"}
        disabled={!canSave}
        onSaved={() => router.back()}
      />
    </SettingsScroll>
  );
}

/**
 * Nombre y prefijo del SKU, con el próximo SKU de muestra. Lo usan Ajustes › Categorías y
 * "+ Nueva" en el formulario del producto (como el CategoryDialog de la web).
 */
export function CategoryEditor({
  categoryId,
  initial = { name: "", sku_prefix: "" },
  nextNumber,
  submitLabel,
  disabled = false,
  onSaved,
}: {
  categoryId?: string;
  initial?: ProductCategoryFormValues;
  nextNumber?: number;
  submitLabel: string;
  disabled?: boolean;
  onSaved: (category: ProductCategory) => void;
}) {
  const save = useSaveCategory();
  const [values, setValues] = useState(initial);
  // Al crear, el prefijo se sugiere del nombre hasta que la persona lo cambie.
  const [prefixTouched, setPrefixTouched] = useState(!!categoryId);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);

  function setName(name: string) {
    setValues((current) => ({ name, sku_prefix: prefixTouched ? current.sku_prefix : suggestSkuPrefix(name) }));
  }

  function submit() {
    const found = validateProductCategoryForm(values);
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length) return;
    save.mutate(
      { id: categoryId, values },
      {
        onSuccess: (category) => onSaved(category),
        onError: (error) => {
          const conflict = error instanceof ApiError && error.status === 409 ? categoryConflictField(error.message) : {};
          if (Object.keys(conflict).length) setErrors(conflict);
          else setFailure(error.message);
        },
      },
    );
  }

  const prefix = values.sku_prefix.trim().toUpperCase();
  return (
    <>
      {failure ? <Banner variant="danger">{failure}</Banner> : null}
      <Card style={settingsStyles.gap}>
        <TextField label="Nombre" value={values.name} onChangeText={setName} error={errors.name} maxLength={CATEGORY_LIMITS.name} placeholder="Ej. Lácteos" testID="category-name" />
        <TextField
          label="Prefijo del SKU"
          value={values.sku_prefix}
          onChangeText={(sku_prefix) => {
            setPrefixTouched(true);
            setValues((current) => ({ ...current, sku_prefix: sku_prefix.toUpperCase() }));
          }}
          autoCapitalize="characters"
          autoCorrect={false}
          error={errors.sku_prefix}
          maxLength={CATEGORY_LIMITS.sku_prefix}
          hint="Letras y números. Los productos nuevos reciben LAC000001, LAC000002…"
          testID="category-prefix"
        />
        {prefix ? (
          <AppText variant="caption" tone="muted" testID="category-next-sku">
            Próximo SKU: {nextSku({ sku_prefix: prefix, next_sku_number: nextNumber ?? 1 })}
          </AppText>
        ) : null}
      </Card>
      <Button title={submitLabel} onPress={submit} loading={save.isPending} disabled={disabled} testID="category-save" />
    </>
  );
}
