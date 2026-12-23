// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../../../app/api/auth/renew/route";
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE, SESSION_COOKIE } from "./cookies";
import { resetRefreshStateForTests } from "./refresh";
import { RENEW_GUARD_COOKIE, renewUrl, safeNextPath } from "./renew";

const fetchMock = vi.fn();

function renewRequest(next: string, cookies: Record<string, string>) {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  return new NextRequest(`http://localhost:3010/api/auth/renew?next=${encodeURIComponent(next)}`, {
    headers: { cookie, "x-forwarded-host": "tutiendamiga.digital", "x-forwarded-proto": "https" },
  });
}

const backendOk = () =>
  new Response(
    JSON.stringify({
      access_token: "access-nuevo",
      refresh_token: "refresh-nuevo",
      user: { id: "u1", email: "dueno@tienda.com", store_id: "s1", role: "owner" },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

describe("safeNextPath", () => {
  it.each([
    ["/dashboard/sales?page=2", "/dashboard/sales?page=2"],
    ["/dashboard", "/dashboard"],
    ["https://otro-sitio.example/robar", "/dashboard"],
    ["//otro-sitio.example", "/dashboard"],
    ["/\\otro-sitio.example", "/dashboard"],
    ["/api/auth/renew?next=/api/auth/renew", "/dashboard"],
    ["", "/dashboard"],
    [null, "/dashboard"],
  ])("%s → %s", (value, expected) => {
    expect(safeNextPath(value)).toBe(expected);
  });

  it("renewUrl always points back into the app", () => {
    expect(renewUrl("https://otro-sitio.example")).toBe(`/api/auth/renew?next=${encodeURIComponent("/dashboard")}`);
  });
});

describe("GET /api/auth/renew", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    resetRefreshStateForTests();
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("renews and goes back to the same page, with the new cookies", async () => {
    fetchMock.mockResolvedValueOnce(backendOk());

    const response = await GET(renewRequest("/dashboard/sales?page=2", { [REFRESH_TOKEN_COOKIE]: "refresh-1" }));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://tutiendamiga.digital/dashboard/sales?page=2");
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe("access-nuevo");
    expect(response.cookies.get(REFRESH_TOKEN_COOKIE)?.value).toBe("refresh-nuevo");
    expect(response.cookies.get(RENEW_GUARD_COOKIE)).toMatchObject({ value: "1", httpOnly: true, maxAge: 30 });
  });

  it("a session that really no longer works ends at login, without session cookies", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 401 }));

    const response = await GET(renewRequest("/dashboard", { [REFRESH_TOKEN_COOKIE]: "revocado" }));

    expect(response.headers.get("location")).toBe("https://tutiendamiga.digital/login?session=expired");
    for (const name of [ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE, SESSION_COOKIE]) {
      expect(response.cookies.get(name)?.value).toBe("");
    }
  });

  it("a 401 again right after renewing goes to login instead of renewing in a loop", async () => {
    const response = await GET(
      renewRequest("/dashboard", { [REFRESH_TOKEN_COOKIE]: "refresh-1", [RENEW_GUARD_COOKIE]: "1" }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.headers.get("location")).toBe("https://tutiendamiga.digital/login?session=expired");
  });

  it("without a refresh token it goes to login", async () => {
    const response = await GET(renewRequest("/dashboard", {}));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.headers.get("location")).toContain("/login?session=expired");
  });

  it("if the backend is down it does not delete the session cookies", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 503 }));

    const response = await GET(renewRequest("/dashboard", { [REFRESH_TOKEN_COOKIE]: "refresh-1" }));

    expect(response.headers.get("location")).toContain("/login?session=expired");
    expect(response.cookies.get(REFRESH_TOKEN_COOKIE)).toBeUndefined();
  });

  it("never sends anyone to another site", async () => {
    fetchMock.mockResolvedValueOnce(backendOk());

    const response = await GET(renewRequest("https://otro-sitio.example/robar", { [REFRESH_TOKEN_COOKIE]: "refresh-1" }));

    expect(response.headers.get("location")).toBe("https://tutiendamiga.digital/dashboard");
  });
});
