import type { ProductCategory, ProductCategoryFormValues, ProductCategoryListResponse } from "@inventory/core/catalog/categories";
import { storeLocationPayload, type StoreLocation, type StoreLocationListResponse, type StoreLocationValues } from "@inventory/core/catalog/locations";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/data/api";
import { useScopeKey } from "./home";

// Categorías y lugares en el celular (plan móvil F4): los mismos pedidos que la web.

export function useAllCategories() {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["product-categories-all", ...scope],
    queryFn: ({ signal }) => api.request<ProductCategoryListResponse>("/product-categories?include_inactive=true", { signal }),
    enabled: !!scope[0],
  });
}

/** Como la web: el nombre sin espacios dobles y el prefijo en mayúsculas. */
export function categoryBody(values: ProductCategoryFormValues): ProductCategoryFormValues {
  return { name: values.name.trim().replace(/\s+/g, " "), sku_prefix: values.sku_prefix.trim().toUpperCase() };
}

export function useSaveCategory() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, values }: { id?: string; values: ProductCategoryFormValues }) =>
      id
        ? api.request<ProductCategory>(`/product-categories/${id}`, { method: "PATCH", body: categoryBody(values) })
        : api.request<ProductCategory>("/product-categories", { method: "POST", body: categoryBody(values) }),
    onSuccess: () => invalidate(client, ["product-categories-all", "product-categories"]),
  });
}

export function useDeactivateCategory() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.request<ProductCategory>(`/product-categories/${id}/deactivate`, { method: "POST" }),
    onSuccess: () => invalidate(client, ["product-categories-all", "product-categories"]),
  });
}

export function useStoreLocations() {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["store-locations", ...scope],
    queryFn: ({ signal }) => api.request<StoreLocationListResponse>("/store-locations", { signal }),
    enabled: !!scope[0],
  });
}

/** Zona, estante y nivel sin espacios de más (vacío = sin estante o nivel). */
export function cleanLocation(values: StoreLocationValues): StoreLocationValues {
  const clean = (value: string) => value.replace(/\s+/g, " ").trim();
  return { zone: clean(values.zone), shelf: clean(values.shelf), level: clean(values.level) };
}

export function useSaveLocation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, values }: { id?: string; values: StoreLocationValues }) =>
      id
        ? api.request<StoreLocation>(`/store-locations/${id}`, { method: "PATCH", body: storeLocationPayload(values) })
        : api.request<StoreLocation>("/store-locations", { method: "POST", body: storeLocationPayload(values) }),
    onSuccess: () => invalidate(client, ["store-locations"]),
  });
}

export function useDeleteLocation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.request<void>(`/store-locations/${id}`, { method: "DELETE" }),
    onSuccess: () => invalidate(client, ["store-locations"]),
  });
}

function invalidate(client: ReturnType<typeof useQueryClient>, keys: string[]) {
  return Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: [key] })));
}
