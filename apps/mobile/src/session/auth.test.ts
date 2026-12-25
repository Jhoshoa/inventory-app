import * as SecureStore from "expo-secure-store";
import { login, logout, restoreSession } from "./auth";
import { useSession } from "./sessionStore";

jest.mock("@/data/db/database", () => ({ deleteCatalog: jest.fn(async () => undefined) }));
const { deleteCatalog } = jest.requireMock("@/data/db/database") as { deleteCatalog: jest.Mock };

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const user = { id: "u1", email: "ana@tienda.test", store_id: "s1", branch_id: "b1", store_name: "Tienda Ana", role: "owner" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  store.clear();
  deleteCatalog.mockClear();
  useSession.setState({ status: "restoring", user: null, accessToken: null, refreshToken: null, offline: false, updateRequired: false });
});

describe("sesión", () => {
  it("entrar guarda el refresh token cifrado y deja el access token solo en memoria", async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(json(200, { access_token: "acc", refresh_token: "ref", user })) as unknown as typeof fetch;

    await login(" Ana@Tienda.test ", "secreta1");

    const body = JSON.parse((globalThis.fetch as jest.Mock).mock.calls[0][1].body);
    expect(body.email).toBe("ana@tienda.test");
    expect(useSession.getState()).toMatchObject({ status: "signedIn", accessToken: "acc", offline: false });
    expect(store.get("inv.refresh_token")).toBe("ref");
    expect([...store.values()].join()).not.toContain("acc");
  });

  it("al abrir renueva con la tienda y sucursal guardadas (y guarda el token nuevo)", async () => {
    store.set("inv.refresh_token", "ref-1");
    store.set("inv.session_user", JSON.stringify(user));
    globalThis.fetch = jest.fn().mockResolvedValue(json(200, { access_token: "acc-2", refresh_token: "ref-2", user })) as unknown as typeof fetch;

    await restoreSession();

    const init = (globalThis.fetch as jest.Mock).mock.calls[0][1];
    expect(init.headers).toMatchObject({ "X-Store-Id": "s1", "X-Branch-Id": "b1" });
    expect(useSession.getState()).toMatchObject({ status: "signedIn", accessToken: "acc-2", offline: false });
    expect(store.get("inv.refresh_token")).toBe("ref-2");
  });

  it("sin red entra igual con la última sesión (para usar el catálogo sin conexión)", async () => {
    store.set("inv.refresh_token", "ref-1");
    store.set("inv.session_user", JSON.stringify(user));
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Network request failed")) as unknown as typeof fetch;

    await restoreSession();

    expect(useSession.getState()).toMatchObject({ status: "signedIn", offline: true, accessToken: null });
    expect(store.get("inv.refresh_token")).toBe("ref-1");
  });

  it("si el servidor rechaza la sesión guardada, se vuelve a Entrar y se borra", async () => {
    store.set("inv.refresh_token", "ref-1");
    store.set("inv.session_user", JSON.stringify(user));
    globalThis.fetch = jest.fn().mockResolvedValue(json(401, { detail: "Sesión inválida" })) as unknown as typeof fetch;

    await restoreSession();

    expect(useSession.getState().status).toBe("signedOut");
    expect(store.has("inv.refresh_token")).toBe(false);
  });

  it("cerrar sesión borra la sesión y el catálogo de esa tienda aunque no haya red", async () => {
    store.set("inv.refresh_token", "ref-1");
    store.set("inv.session_user", JSON.stringify(user));
    useSession.getState().signIn({ accessToken: "acc", refreshToken: "ref-1" }, user);
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("offline")) as unknown as typeof fetch;

    await logout();

    expect(useSession.getState().status).toBe("signedOut");
    expect(store.size).toBe(0);
    expect(deleteCatalog).toHaveBeenCalledWith({ storeId: "s1", branchId: "b1" });
  });
});
