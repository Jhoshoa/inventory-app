import { describe, expect, it } from "vitest";
import { mayUseGoogle } from "./googleEmail";

describe("mayUseGoogle", () => {
  it("Gmail y los correos de empresa (pueden ser Google Workspace) sí", () => {
    expect(mayUseGoogle("rosa@gmail.com")).toBe(true);
    expect(mayUseGoogle("Rosa@GoogleMail.com")).toBe(true);
    expect(mayUseGoogle("ventas@mitienda.com.bo")).toBe(true);
  });

  it("los que nunca son de Google, no", () => {
    for (const email of ["a@hotmail.com", "a@hotmail.es", "a@outlook.com", "a@live.com.ar", "a@yahoo.com.mx", "a@icloud.com", "a@me.com", "a@aol.com", "a@proton.me", "a@gmx.de"]) {
      expect(mayUseGoogle(email), email).toBe(false);
    }
  });

  it("sin correo, no", () => {
    expect(mayUseGoogle("")).toBe(false);
  });
});
