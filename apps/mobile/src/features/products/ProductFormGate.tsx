import { canManageProducts } from "@inventory/core/auth";
import { View, StyleSheet } from "react-native";
import { useProduct } from "@/data/queries/products";
import { useIsOnline } from "@/features/sync/useConnection";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { EmptyState, Skeleton, theme } from "@/ui";
import { ProductFormScreen } from "./ProductFormScreen";

/**
 * Solo el dueño crea o edita productos (como en la web); editar trae el producto del servidor.
 * `duplicateId` ("Duplicar"): trae ese producto para copiar sus datos; si ya no existe, el
 * formulario queda vacío (como la web).
 */
export function ProductFormGate({ productId, initialCode, duplicateId }: { productId?: string; initialCode?: string; duplicateId?: string }) {
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const product = useProduct(productId, online !== false && !!productId);
  const source = useProduct(duplicateId, online !== false && !productId && !!duplicateId);

  if (!canManageProducts(user?.role)) {
    return <EmptyState title="Solo el dueño" body="Crear y editar productos lo hace el dueño de la tienda." />;
  }
  if (accessLevel(user) !== "full") {
    return <EmptyState title="Solo lectura" body="Con el plan vencido puedes ver los productos, pero no cambiarlos." />;
  }
  if (!productId) {
    if (duplicateId && source.isLoading) return <FormSkeleton />;
    return <ProductFormScreen initialCode={initialCode} duplicateOf={duplicateId ? (source.data ?? undefined) : undefined} />;
  }
  if (online === false && !product.data) {
    return <EmptyState title="Sin conexión" body="Para editar el producto necesitas internet." />;
  }
  if (product.isPending) return <FormSkeleton />;
  if (!product.data) {
    return <EmptyState title="No se pudo cargar el producto" body={product.error?.message ?? "Intenta de nuevo."} />;
  }
  return <ProductFormScreen product={product.data} />;
}

function FormSkeleton() {
  return (
    <View style={styles.content} testID="product-form-loading">
      <Skeleton height={56} />
      <Skeleton height={56} />
      <Skeleton height={56} />
    </View>
  );
}

const styles = StyleSheet.create({ content: { padding: theme.space.lg, gap: theme.space.md } });
