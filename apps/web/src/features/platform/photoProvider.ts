import type { PhotoProvider, StorePhotoProvider } from "./types";

export type PhotoChoice = PhotoProvider | "default";

export const PROVIDER_NAME: Record<PhotoProvider, string> = {
  cloudinary: "Cloudinary",
  r2: "Cloudflare R2",
};

export function initialPhotoChoice(current: StorePhotoProvider): PhotoChoice {
  return current.chosen ?? "default";
}

/** Las opciones del diálogo; R2 se puede elegir solo si el servidor lo tiene configurado. */
export function photoChoices(current: StorePhotoProvider): { key: PhotoChoice; label: string; hint: string; disabled: boolean }[] {
  return [
    {
      key: "default",
      label: "Valor general",
      hint: `Hoy: ${PROVIDER_NAME[current.r2_enabled ? current.default : "cloudinary"]}. Sigue lo que diga el servidor.`,
      disabled: false,
    },
    { key: "cloudinary", label: "Cloudinary", hint: "Fija en Cloudinary aunque cambie el valor general.", disabled: false },
    {
      key: "r2",
      label: "Cloudflare R2",
      hint: current.r2_enabled ? "Fija en R2." : "No disponible: faltan las variables R2_* en el servidor.",
      disabled: !current.r2_enabled,
    },
  ];
}

/** Texto corto para la ficha: a dónde van hoy las fotos nuevas y por qué. */
export function photoProviderSummary(current: StorePhotoProvider): string {
  const where = PROVIDER_NAME[current.effective];
  if (!current.chosen) return `${where} · valor general`;
  if (current.chosen !== current.effective) return `${where} · eligió ${PROVIDER_NAME[current.chosen]} pero no está configurado`;
  return `${where} · fijado para esta tienda`;
}
