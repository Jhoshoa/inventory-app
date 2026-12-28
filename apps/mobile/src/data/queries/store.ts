import type { StoreLocaleSettings, StoreResponse } from "@inventory/core/settings";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { File } from "expo-file-system";
import { api } from "@/data/api";
import { updateSessionUser } from "@/session/updateUser";
import { useScopeKey } from "./home";
import type { PhotoFile } from "./products";

// Ajustes de la tienda en el celular (plan móvil F2): los mismos pedidos que la web
// (GET/PATCH /store, GET/PATCH /store/locale y las imágenes de la vitrina).

export function useStore(enabled = true) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["store", ...scope],
    queryFn: ({ signal }) => api.request<StoreResponse>("/store", { signal }),
    enabled: enabled && !!scope[0],
  });
}

export function useUpdateStore() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.request<StoreResponse>("/store", { method: "PATCH", body }),
    onSuccess: async (store) => {
      client.setQueriesData({ queryKey: ["store"] }, store);
      // El formulario de productos lee los topes de descuento de aquí.
      await client.invalidateQueries({ queryKey: ["store-settings"] });
      await updateSessionUser({ store_name: store.name });
    },
  });
}

export function useStoreLocale(enabled = true) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["store-locale", ...scope],
    queryFn: ({ signal }) => api.request<StoreLocaleSettings>("/store/locale", { signal }),
    enabled: enabled && !!scope[0],
  });
}

/** Lo que cambia en la sesión al guardar país, moneda y zona (como la cookie de la web). */
export function sessionPatchFromLocale(settings: StoreLocaleSettings) {
  const country = settings.countries.find((option) => option.code === settings.country);
  const currency = settings.currencies.find((option) => option.code === settings.currency);
  return {
    country: settings.country,
    currency: settings.currency,
    locale: settings.locale,
    timezone: settings.timezone,
    currency_decimals: currency?.decimals ?? 2,
    ...(country ? { phone_prefix: country.phone_prefix, tax_id_label: country.tax_id_label } : {}),
  };
}

export function useUpdateStoreLocale() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { country: string; currency: string; timezone: string }) =>
      api.request<StoreLocaleSettings>("/store/locale", { method: "PATCH", body }),
    onSuccess: async (settings) => {
      client.setQueriesData({ queryKey: ["store-locale"] }, settings);
      await client.invalidateQueries({ queryKey: ["store"] });
      await updateSessionUser(sessionPatchFromLocale(settings));
    },
  });
}

export type StoreImageKind = "storefront-logo" | "storefront-banner" | "payment-qr";

export function useStoreImage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, photo }: { kind: StoreImageKind; photo: PhotoFile | null }) => {
      if (!photo) return api.request<StoreResponse>(`/store/${kind}`, { method: "DELETE" });
      const form = new FormData();
      form.append("file", new File(photo.uri) as unknown as Blob);
      return api.request<StoreResponse>(`/store/${kind}`, { method: "POST", body: form });
    },
    onSuccess: (store) => client.setQueriesData({ queryKey: ["store"] }, store),
  });
}
