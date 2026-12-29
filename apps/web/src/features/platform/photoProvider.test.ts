import { describe, expect, it } from "vitest";
import { initialPhotoChoice, photoChoices, photoProviderSummary } from "./photoProvider";
import type { StorePhotoProvider } from "./types";

const base: StorePhotoProvider = { chosen: null, effective: "cloudinary", default: "cloudinary", r2_enabled: true };

describe("dónde van las fotos de una tienda", () => {
  it("sin elección sigue el valor general", () => {
    expect(initialPhotoChoice(base)).toBe("default");
    expect(photoProviderSummary(base)).toBe("Cloudinary · valor general");
    expect(photoProviderSummary({ ...base, default: "r2", effective: "r2" })).toBe("Cloudflare R2 · valor general");
  });

  it("fijada a una muestra eso", () => {
    const pinned = { ...base, chosen: "r2" as const, effective: "r2" as const };
    expect(initialPhotoChoice(pinned)).toBe("r2");
    expect(photoProviderSummary(pinned)).toBe("Cloudflare R2 · fijado para esta tienda");
  });

  it("avisa si eligió R2 y el servidor no lo tiene", () => {
    const off = { ...base, chosen: "r2" as const, r2_enabled: false };
    expect(photoProviderSummary(off)).toBe("Cloudinary · eligió Cloudflare R2 pero no está configurado");
    expect(photoChoices(off).find((c) => c.key === "r2")?.disabled).toBe(true);
  });

  it("con R2 disponible, todas se pueden elegir", () => {
    expect(photoChoices(base).every((c) => !c.disabled)).toBe(true);
  });
});
