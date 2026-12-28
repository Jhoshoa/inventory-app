import * as SecureStore from "expo-secure-store";
import { redirectSystemPath } from "../../app/+native-intent";
import { googleReturnUrl, isNoStore, LATE_RETURN_MS, loginWithGoogle, parseAuthReturn } from "./googleLogin";
import { useSession } from "./sessionStore";
import { ApiError } from "@/data/api/errors";

const mockLinkListeners: ((event: { url: string }) => void)[] = [];
jest.mock("expo-linking", () => ({
  createURL: (path: string) => `tutiendamiga://${path}`,
  addEventListener: (_type: string, listener: (event: { url: string }) => void) => {
    mockLinkListeners.push(listener);
    return { remove: () => mockLinkListeners.splice(mockLinkListeners.indexOf(listener), 1) };
  },
}));
// El estado vive dentro del mock: config/env.ts lee Constants al importarse.
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoGoConfig: null, expoConfig: { version: "1.0.0" } as { version?: string; hostUri?: string } | null },
}));
const mockConstants = (jest.requireMock("expo-constants") as { default: { expoGoConfig: object | null; expoConfig: { version?: string; hostUri?: string } | null } }).default;
const openLink = (url: string) => [...mockLinkListeners].forEach((listener) => listener({ url }));
jest.mock("expo-web-browser", () => ({ openAuthSessionAsync: jest.fn() }));
const { openAuthSessionAsync } = jest.requireMock("expo-web-browser") as { openAuthSessionAsync: jest.Mock };

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const user = { id: "u1", email: "ana@gmail.com", store_id: "s1", branch_id: "b1", store_name: "Tienda Ana", role: "owner" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const RETURN = "tutiendamiga://auth/callback";

function fetchReplies(...replies: Response[]) {
  const mock = jest.fn();
  for (const reply of replies) mock.mockResolvedValueOnce(reply);
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
}
const bodyOf = (mock: jest.Mock, call: number) => JSON.parse(mock.mock.calls[call][1].body);

beforeEach(() => {
  store.clear();
  openAuthSessionAsync.mockReset();
  useSession.setState({ status: "signedOut", user: null, accessToken: null, refreshToken: null, offline: false, updateRequired: false });
});

describe("entrar con Google", () => {
  it("pide la dirección con la vuelta a la app, abre el navegador y cambia el código por la sesión", async () => {
    const fetchMock = fetchReplies(
      json(200, { url: "https://auth.test/authorize?provider=google" }),
      json(200, { access_token: "acc", refresh_token: "ref", user }),
    );
    openAuthSessionAsync.mockResolvedValue({ type: "success", url: `${RETURN}?state=st-1&code=co-1` });

    await expect(loginWithGoogle()).resolves.toBe("ok");

    expect(fetchMock.mock.calls[0][0]).toContain("/auth/oauth/google");
    expect(bodyOf(fetchMock, 0)).toEqual({ app_redirect: RETURN });
    expect(openAuthSessionAsync).toHaveBeenCalledWith("https://auth.test/authorize?provider=google", RETURN);
    expect(fetchMock.mock.calls[1][0]).toContain("/auth/oauth/callback");
    expect(bodyOf(fetchMock, 1)).toEqual({ code: "co-1", state: "st-1", client: "app" });
    expect(useSession.getState()).toMatchObject({ status: "signedIn", accessToken: "acc" });
    expect(store.get("inv.refresh_token")).toBe("ref");
  });

  it("si la persona cierra el navegador no pasa nada", async () => {
    jest.useFakeTimers();
    const fetchMock = fetchReplies(json(200, { url: "https://auth.test/authorize" }));
    openAuthSessionAsync.mockResolvedValue({ type: "dismiss" });

    const done = loginWithGoogle();
    await jest.advanceTimersByTimeAsync(LATE_RETURN_MS);
    await expect(done).resolves.toBe("cancelled");
    jest.useRealTimers();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useSession.getState().status).toBe("signedOut");
    expect(mockLinkListeners).toHaveLength(0);
  });

  it("si el navegador 'se cierra' antes de que llegue el enlace, igual se usa el enlace", async () => {
    const fetchMock = fetchReplies(
      json(200, { url: "https://auth.test/authorize" }),
      json(200, { access_token: "acc", refresh_token: "ref", user }),
    );
    openAuthSessionAsync.mockImplementation(async () => {
      setTimeout(() => openLink("https://otra.test/no"), 10);
      setTimeout(() => openLink(`${RETURN}?state=st-2&code=co-2`), 50);
      return { type: "dismiss" };
    });

    await expect(loginWithGoogle()).resolves.toBe("ok");
    expect(bodyOf(fetchMock, 1)).toEqual({ code: "co-2", state: "st-2", client: "app" });
    expect(mockLinkListeners).toHaveLength(0);
  });

  it("si el enlace llegó antes de que la sesión termine, también se usa", async () => {
    fetchReplies(json(200, { url: "https://auth.test/authorize" }), json(200, { access_token: "acc", refresh_token: "ref", user }));
    openAuthSessionAsync.mockImplementation(async () => {
      openLink(`${RETURN}?state=st-3&code=co-3`);
      return { type: "dismiss" };
    });
    await expect(loginWithGoogle()).resolves.toBe("ok");
  });

  it("un rechazo en Google cuenta como cancelado; otro error se muestra", async () => {
    fetchReplies(json(200, { url: "https://auth.test/authorize" }));
    openAuthSessionAsync.mockResolvedValue({ type: "success", url: `${RETURN}#error=access_denied` });
    await expect(loginWithGoogle()).resolves.toBe("cancelled");

    fetchReplies(json(200, { url: "https://auth.test/authorize" }));
    openAuthSessionAsync.mockResolvedValue({ type: "success", url: `${RETURN}?error=server_error&error_description=Algo+fall%C3%B3` });
    await expect(loginWithGoogle()).rejects.toThrow("Algo falló");
  });

  it("una cuenta sin tienda recibe no_store y no entra", async () => {
    fetchReplies(
      json(200, { url: "https://auth.test/authorize" }),
      json(403, { error: "no_store", detail: "Esta cuenta de Google todavía no tiene tienda." }),
    );
    openAuthSessionAsync.mockResolvedValue({ type: "success", url: `${RETURN}?state=s&code=c` });

    const error = await loginWithGoogle().catch((failure: unknown) => failure);

    expect(isNoStore(error)).toBe(true);
    expect(useSession.getState().status).toBe("signedOut");
    expect(store.size).toBe(0);
  });

  it("con Google apagado en el servidor muestra su mensaje sin abrir el navegador", async () => {
    fetchReplies(json(400, { detail: "El ingreso con Google no está activado. Entra con tu correo." }));
    await expect(loginWithGoogle()).rejects.toThrow("Google no está activado");
    expect(openAuthSessionAsync).not.toHaveBeenCalled();
  });

  it("lee la vuelta de Supabase en la query o en el #", () => {
    expect(parseAuthReturn(`${RETURN}?state=a%20b&code=x`)).toEqual({ state: "a b", code: "x" });
    expect(parseAuthReturn(`${RETURN}#error=access_denied&error_description=No`)).toEqual({ error: "access_denied", error_description: "No" });
    expect(parseAuthReturn(`${RETURN}?code=%E0%A4%A&state=ok`)).toEqual({ state: "ok" });
    expect(parseAuthReturn(RETURN)).toEqual({});
  });

  it("la vuelta es el esquema de la app; en Expo Go, la dirección exp:// del servidor de desarrollo", () => {
    expect(googleReturnUrl()).toBe(RETURN);
    // Un build de desarrollo también tiene hostUri, pero abre su propio esquema.
    mockConstants.expoConfig = { version: "1.0.0", hostUri: "10.0.2.2:8081" };
    expect(googleReturnUrl()).toBe(RETURN);
    mockConstants.expoGoConfig = {};
    try {
      expect(googleReturnUrl()).toBe("exp://10.0.2.2:8081/--/auth/callback");
    } finally {
      mockConstants.expoGoConfig = null;
      mockConstants.expoConfig = { version: "1.0.0" };
    }
  });

  it("isNoStore solo reconoce ese error", () => {
    expect(isNoStore(new ApiError("x", 403, "http", { error: "no_store" }))).toBe(true);
    expect(isNoStore(new ApiError("x", 403, "http", { error: "forbidden" }))).toBe(false);
    expect(isNoStore(new Error("no_store"))).toBe(false);
  });

  it("el enlace de vuelta lleva a Entrar en vez de a una pantalla que no existe", () => {
    expect(redirectSystemPath({ path: "tutiendamiga://auth/callback?code=c", initial: false })).toBe("/entrar");
    expect(redirectSystemPath({ path: "/--/auth/callback?code=c", initial: true })).toBe("/entrar");
    expect(redirectSystemPath({ path: "/ventas", initial: false })).toBe("/ventas");
  });
});
