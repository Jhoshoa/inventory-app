// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as callback } from "../../../app/api/auth/oauth/callback/route";
import { POST as startGoogle } from "../../../app/api/auth/oauth/google/route";
import { OAUTH_COUNTRY_COOKIE, registerCountryOrNull } from "./oauthCountry";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("registerCountryOrNull", () => {
  it("solo acepta países del registro", () => {
    expect(registerCountryOrNull("cl")).toBe("CL");
    expect(registerCountryOrNull(" PE ")).toBe("PE");
    expect(registerCountryOrNull("XX")).toBeNull();
    expect(registerCountryOrNull("CL; Path=/")).toBeNull();
    expect(registerCountryOrNull(undefined)).toBeNull();
    expect(registerCountryOrNull(42)).toBeNull();
  });
});

describe("Crear con Google guarda el país hasta volver", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("el inicio guarda el país en una cookie corta y httpOnly", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ url: "https://accounts.example/oauth" })));

    const response = await startGoogle(
      new Request("http://localhost/api/auth/oauth/google", { method: "POST", body: JSON.stringify({ country: "CL" }) }),
    );

    expect(await response.json()).toEqual({ url: "https://accounts.example/oauth" });
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${OAUTH_COUNTRY_COOKIE}=CL`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Max-Age=900/);
  });

  it("'Entrar con Google' (sin país) borra uno viejo", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ url: "https://accounts.example/oauth" })));

    const response = await startGoogle(new Request("http://localhost/api/auth/oauth/google", { method: "POST" }));

    expect(response.headers.get("set-cookie") ?? "").toMatch(new RegExp(`${OAUTH_COUNTRY_COOKIE}=;`));
  });

  it("la vuelta manda el país al backend y borra la cookie", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ access_token: "a", refresh_token: "r", user: { id: "u" } }));
    vi.stubGlobal("fetch", fetchMock);
    const request = new NextRequest("http://localhost/api/auth/oauth/callback", {
      method: "POST",
      body: JSON.stringify({ code: "c", state: "s" }),
      headers: { cookie: `${OAUTH_COUNTRY_COOKIE}=PE` },
    });

    const response = await callback(request);

    expect(response.status).toBe(200);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ code: "c", state: "s", country: "PE" });
    expect(response.headers.get("set-cookie") ?? "").toMatch(new RegExp(`${OAUTH_COUNTRY_COOKIE}=;`));
  });

  it("sin cookie (o con un valor raro) no manda país", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ access_token: "a", refresh_token: "r", user: { id: "u" } }));
    vi.stubGlobal("fetch", fetchMock);
    const request = new NextRequest("http://localhost/api/auth/oauth/callback", {
      method: "POST",
      body: JSON.stringify({ code: "c", state: "s" }),
      headers: { cookie: `${OAUTH_COUNTRY_COOKIE}=XX` },
    });

    await callback(request);

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).country).toBeNull();
  });
});
