import type { ImportJob, Product, ProductBatchListResponse, ProductFormValues, ProductListResponse, StockMovementListResponse } from "@inventory/core/products";
import { productCreatePayload, productUpdatePayload, stockAdjustmentPayload } from "@inventory/core/products/payload";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/data/api";
import { syncNow } from "@/data/sync/syncEngine";
import { useScopeKey } from "./home";
import { File } from "expo-file-system";

// Productos con conexión (plan móvil M5): el detalle completo (costo, descuento, lotes,
// historial), crear, editar, ajustar stock y la foto. La lista y la búsqueda siguen
// saliendo del catálogo del teléfono (funcionan sin red); después de cada cambio se
// baja el catálogo otra vez para que Vender y Productos lo vean enseguida.

export interface ProductCategory {
  id: string;
  name: string;
  sku_prefix: string | null;
  next_sku_number: number;
  is_active: boolean;
}

export interface ProductCategoryList {
  items: ProductCategory[];
}

/** Lo que el formulario necesita de GET /store: qué descuentos permite la tienda y hasta cuánto. */
export interface StoreDiscountSettings {
  allow_percentage_discount: boolean;
  max_percentage_discount: string;
  allow_manual_discount: boolean;
  max_manual_discount_amount: string;
}

export function useStoreDiscountSettings(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["store-settings", ...scope],
    queryFn: ({ signal }) => api.request<StoreDiscountSettings>("/store", { signal }),
    enabled: enabled && !!scope[0],
    staleTime: 5 * 60_000,
  });
}

export function useProduct(id: string | undefined, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["product", id, ...scope],
    queryFn: ({ signal }) => api.request<Product>(`/products/${id}`, { signal }),
    enabled: enabled && !!id && !!scope[0],
    retry: false,
  });
}

export function useProductBatches(id: string | undefined, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["product-batches", id, ...scope],
    queryFn: ({ signal }) => api.request<ProductBatchListResponse>(`/products/${id}/batches`, { signal }),
    enabled: enabled && !!id && !!scope[0],
    retry: false,
  });
}

export function useProductMovements(id: string | undefined, enabled: boolean, limit = 10) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["product-movements", id, limit, ...scope],
    queryFn: ({ signal }) =>
      api.request<StockMovementListResponse>(`/products/${id}/stock-movements`, { query: { limit, offset: 0 }, signal }),
    enabled: enabled && !!id && !!scope[0],
    retry: false,
  });
}

export function useProductCategories(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["product-categories", ...scope],
    queryFn: ({ signal }) => api.request<ProductCategoryList>("/product-categories", { signal }),
    select: (data) => data.items.filter((category) => category.is_active),
    enabled: enabled && !!scope[0],
    staleTime: 5 * 60_000,
  });
}

/**
 * El SKU que recibiría ahora un producto sin categoría (PRD000001…), para mostrarlo en
 * "Nuevo producto". No lo reserva: se toma al crear. Se vuelve a leer cada vez que se abre.
 */
export function useNextGenericSku(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["next-generic-sku", ...scope],
    queryFn: ({ signal }) => api.request<{ sku: string }>("/products/next-sku", { signal }),
    select: (data) => data.sku,
    enabled: enabled && !!scope[0],
    staleTime: 0,
    refetchOnMount: "always",
  });
}

/** Después de un cambio: vuelve a leer este producto y baja el catálogo del teléfono. */
async function afterProductChange(client: QueryClient, productId: string) {
  await Promise.all([
    client.invalidateQueries({ queryKey: ["product", productId] }),
    client.invalidateQueries({ queryKey: ["product-batches", productId] }),
    client.invalidateQueries({ queryKey: ["product-movements", productId] }),
    client.invalidateQueries({ queryKey: ["dashboard-summary"] }),
  ]);
  // Sin esperar: si falla, el catálogo se pone al día en la próxima sincronización.
  void syncNow();
}

/**
 * "Eliminar" (solo el dueño, como la web): DELETE /products/{id}. El producto deja de
 * aparecer en Productos, Vender y el catálogo; las ventas pasadas se conservan. Se espera la
 * sincronización para que la lista del teléfono ya no lo muestre al volver.
 */
export function useDeleteProduct() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (productId: string) => api.request<void>(`/products/${productId}`, { method: "DELETE" }),
    onSuccess: async (_data, productId) => {
      client.removeQueries({ queryKey: ["product", productId] });
      client.removeQueries({ queryKey: ["product-batches", productId] });
      client.removeQueries({ queryKey: ["product-movements", productId] });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["dashboard-summary"] }),
        client.invalidateQueries({ queryKey: ["products-expiring"] }),
      ]);
      try {
        await syncNow();
      } catch {
        // Ya se borró en el servidor: el catálogo se pone al día en la próxima sincronización.
      }
    },
  });
}

export type SaveProductInput =
  | { mode: "create"; values: ProductFormValues; currencyDecimals: number }
  | { mode: "edit"; productId: string; values: ProductFormValues; currencyDecimals: number };

/** El pedido exacto a la API (separado para probarlo sin red). */
export function saveProductRequest(input: SaveProductInput): { path: string; method: "POST" | "PATCH"; body: object } {
  if (input.mode === "create") {
    return { path: "/products", method: "POST", body: productCreatePayload(input.values, input.currencyDecimals) };
  }
  return { path: `/products/${input.productId}`, method: "PATCH", body: productUpdatePayload(input.values, input.currencyDecimals) };
}

export function useSaveProduct() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveProductInput) => {
      const { path, method, body } = saveProductRequest(input);
      return api.request<Product>(path, { method, body });
    },
    onSuccess: (product) => afterProductChange(client, product.id),
  });
}

/** Un lugar elegido para el producto: el primero suele ir como Exhibición. */
export interface PickedLocation {
  location_id: string;
  kind: "display" | "storage";
}

/** "Dónde está": PUT /products/{id}/locations reemplaza los lugares (hasta 6), como en la web. */
export function useSetProductLocations() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, items }: { productId: string; items: PickedLocation[] }) =>
      api.request<unknown>(`/products/${productId}/locations`, { method: "PUT", body: { items } }),
    onSuccess: (_data, { productId }) => afterProductChange(client, productId),
  });
}

export interface StockAdjustmentInput {
  productId: string;
  quantity: string;
  reason: string;
  expiresOn?: string;
  alertDays?: string;
  batchId?: string;
}

export function useAdjustStock() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, ...input }: StockAdjustmentInput) =>
      api.request<Product>(`/products/${productId}/stock`, { method: "PATCH", body: stockAdjustmentPayload(input) }),
    onSuccess: (product) => afterProductChange(client, product.id),
  });
}

export interface PhotoFile {
  uri: string;
  mimeType: string;
  name: string;
}

/** multipart/form-data como lo espera POST /products/{id}/photo (campo "file"). */
export function photoFormData(photo: PhotoFile, version?: number) {
  const form = new FormData();
  // El fetch de Expo (el global en este SDK) no acepta el objeto { uri, type, name } de React
  // Native: falla con "Unsupported FormDataPart implementation". Un File de expo-file-system sí
  // sirve, porque lee los bytes del archivo local.
  form.append("file", new File(photo.uri) as unknown as Blob);
  if (version !== undefined) form.append("version", String(version));
  return form;
}

export function useProductPhoto() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { productId: string; version?: number; photo: PhotoFile | null }) =>
      input.photo
        ? api.request<Product>(`/products/${input.productId}/photo`, {
            method: "POST",
            body: photoFormData(input.photo, input.version),
            // Una foto por datos móviles puede tardar más que un pedido normal.
            timeoutMs: 60_000,
          })
        : api.request<Product>(`/products/${input.productId}/photo`, { method: "DELETE" }),
    onSuccess: (product) => afterProductChange(client, product.id),
  });
}

const EXPIRING_PAGE = 100;
const EXPIRING_MAX_PAGES = 5;

/**
 * "Por vencer" (vencidos o dentro del aviso, con unidades): lo sabe la API, no el catálogo del
 * teléfono. Trae los ids (hasta 500) para filtrar la lista local y el total para el chip.
 */
export function useExpiringProducts(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["products-expiring", ...scope],
    enabled: enabled && !!scope[0],
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const ids: string[] = [];
      let total = 0;
      for (let page = 0; page < EXPIRING_MAX_PAGES; page += 1) {
        const data = await api.request<ProductListResponse>("/products", {
          signal,
          query: { stock: "expiring", limit: EXPIRING_PAGE, offset: page * EXPIRING_PAGE },
        });
        total = data.total;
        ids.push(...data.items.map((item) => item.id));
        if (ids.length >= total || data.items.length < EXPIRING_PAGE) break;
      }
      return { ids, total };
    },
  });
}

/** Subir la planilla (tablero P05): todo o nada; si una fila falla vuelve con los errores. */
/**
 * El CSV elegido como parte del multipart, con tipo text/csv (el servidor solo acepta CSV).
 * El archivo del selector de documentos no siempre se deja leer como File: en Expo Go falla con
 * "Missing 'READ' permission", aunque fetch sí lo lee. Se mandan los bytes tal cual (no el
 * texto) para no dañar un CSV que Excel guardó en otra codificación. El fetch de Expo acepta
 * cualquier parte con name, type y bytes().
 */
export async function csvUploadPart(uri: string, name: string) {
  let bytes: Uint8Array;
  try {
    bytes = await new File(uri).bytes();
  } catch {
    const response = await fetch(uri);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  return { name, type: "text/csv", bytes: async () => bytes };
}

export function useImportProducts() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (file: { uri: string; name: string }) => {
      const form = new FormData();
      form.append("file", (await csvUploadPart(file.uri, file.name)) as unknown as Blob);
      return api.request<ImportJob>("/products/import", { method: "POST", body: form, timeoutMs: 120_000 });
    },
    onSuccess: async (job) => {
      if (job.imported_count > 0) {
        await client.invalidateQueries({ queryKey: ["products-expiring"] });
        await syncNow();
      }
    },
  });
}
