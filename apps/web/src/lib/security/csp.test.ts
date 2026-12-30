import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, photosOrigin } from "./csp";

const BEFORE =
  "default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://res.cloudinary.com; font-src 'self' data:; connect-src 'self'; form-action 'self'";

describe("CSP de la web", () => {
  it("sin R2 queda igual que antes", () => {
    expect(contentSecurityPolicy()).toBe(BEFORE);
    expect(contentSecurityPolicy("")).toBe(BEFORE);
  });

  it("con R2 agrega solo su origen a img-src", () => {
    const csp = contentSecurityPolicy("https://fotos.mitienda.bo/");
    expect(csp).toContain("img-src 'self' data: blob: https://res.cloudinary.com https://fotos.mitienda.bo;");
    expect(csp.replace(" https://fotos.mitienda.bo", "")).toBe(BEFORE);
  });

  it("descarta valores que no son un dominio https limpio", () => {
    expect(photosOrigin("http://fotos.mitienda.bo")).toBeNull();
    expect(photosOrigin("fotos.mitienda.bo")).toBeNull();
    expect(photosOrigin("https://user:pw@fotos.mitienda.bo")).toBeNull();
    expect(photosOrigin("https://*.mitienda.bo")).toBeNull();
    expect(photosOrigin("https://fotos.mitienda.bo/carpeta?x=1")).toBe("https://fotos.mitienda.bo");
    expect(contentSecurityPolicy("https://x.bo; script-src *")).not.toContain("script-src *");
  });
});
