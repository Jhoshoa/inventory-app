import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelDeletion, downloadName, emailMatches, executeDeletion, requestDeletion } from "./actions";
import { executeBlocker } from "./components/PlatformDeletionActions";

afterEach(() => vi.unstubAllGlobals());

describe("borrar la cuenta: llamadas", () => {
  it("pide desde la web y cancela por el proxy", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ request: null, last: null, stores: [] }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await requestDeletion("Cierro");
    await cancelDeletion();

    expect(fetchMock.mock.calls[0][0]).toBe("/api/me/account-deletion");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST", body: JSON.stringify({ source: "web", reason: "Cierro" }) });
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "DELETE" });
  });

  it("muestra el motivo que da la API", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: "Todavía no pasaron los 30 días" }), { status: 409 })));

    const result = await executeDeletion("r 1", "a@b.dev");

    expect(result).toEqual({ ok: false, status: 409, message: "Todavía no pasaron los 30 días" });
  });

  it("sin internet lo dice", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect((await cancelDeletion()).ok).toBe(false);
  });
});

describe("borrar la cuenta: reglas de la pantalla", () => {
  it("toma el nombre del ZIP de la API", () => {
    expect(downloadName('attachment; filename="cuenta-1a2b3c4d.zip"')).toBe("cuenta-1a2b3c4d.zip");
    expect(downloadName(null)).toBe("cuenta.zip");
  });

  it("el correo escrito tiene que ser el de la cuenta", () => {
    expect(emailMatches(" Ana@Mail.com ", "ana@mail.com")).toBe(true);
    expect(emailMatches("otra@mail.com", "ana@mail.com")).toBe(false);
    expect(emailMatches("", "")).toBe(false);
  });

  it("no deja borrar antes de los 30 días ni sin exportar", () => {
    expect(executeBlocker({ status: "pending", due: false, exported_at: null })).toMatch(/30 días/);
    expect(executeBlocker({ status: "pending", due: true, exported_at: null })).toMatch(/exporta/);
    expect(executeBlocker({ status: "pending", due: true, exported_at: "2027-01-28T00:00:00Z" })).toBeNull();
    expect(executeBlocker({ status: "completed", due: true, exported_at: "2027-01-28T00:00:00Z" })).not.toBeNull();
  });
});
