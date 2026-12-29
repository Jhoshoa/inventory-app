// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as callback } from "../../../app/api/auth/oauth/callback/route";
import { POST as startGoogle } from "../../../app/api/auth/oauth/google/route";
import { OAUTH_INVITE_COOKIE, googleInviteProblem, inviteTokenOrNull } from "./oauthInvite";

const TOKEN = "AbCdEf_12-xyz0123456789abcdefghijklmnopqrs";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("inviteTokenOrNull", () => {
  it("solo acepta lo que parece un enlace de invitación", () => {
    expect(inviteTokenOrNull(TOKEN)).toBe(TOKEN);
    expect(inviteTokenOrNull(` ${TOKEN} `)).toBe(TOKEN);
    expect(inviteTokenOrNull("corto")).toBeNull();
    expect(inviteTokenOrNull(`${TOKEN}; Path=/`)).toBeNull();
    expect(inviteTokenOrNull("../../login")).toBeNull();
    expect(inviteTokenOrNull(undefined)).toBeNull();
  });

  it("el motivo para la pantalla de la invitación", () => {
    expect(googleInviteProblem(403)).toBe("other_account");
    expect(googleInviteProblem(409)).toBe("unavailable");
    expect(googleInviteProblem(404)).toBe("unavailable");
    expect(googleInviteProblem(503)).toBe("failed");
  });
});

describe("Continuar con Google desde una invitación", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("el inicio guarda la invitación en una cookie corta y httpOnly", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ url: "https://accounts.example/oauth" })));
    const response = await startGoogle(
      new Request("http://localhost/api/auth/oauth/google", { method: "POST", body: JSON.stringify({ invite: TOKEN }) }),
    );
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${OAUTH_INVITE_COOKIE}=${TOKEN}`);
    expect(cookie).toMatch(/HttpOnly/i);
  });

  it("'Entrar con Google' sin invitación borra una vieja", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ url: "https://accounts.example/oauth" })));
    const response = await startGoogle(new Request("http://localhost/api/auth/oauth/google", { method: "POST" }));
    expect(response.headers.get("set-cookie") ?? "").toMatch(new RegExp(`${OAUTH_INVITE_COOKIE}=;`));
  });

  it("la vuelta manda la invitación al backend y borra la cookie", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ access_token: "a", refresh_token: "r", user: { id: "u" } }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await callback(
      new NextRequest("http://localhost/api/auth/oauth/callback", {
        method: "POST",
        body: JSON.stringify({ code: "c", state: "s" }),
        headers: { cookie: `${OAUTH_INVITE_COOKIE}=${TOKEN}` },
      }),
    );
    expect(response.status).toBe(200);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ code: "c", state: "s", invite_token: TOKEN });
    expect(response.headers.get("set-cookie") ?? "").toMatch(new RegExp(`${OAUTH_INVITE_COOKIE}=;`));
  });

  it("si Google era de otro correo, vuelve a la invitación con el motivo", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ detail: "Esta invitación es para otro correo." }, 403)));
    const response = await callback(
      new NextRequest("http://localhost/api/auth/oauth/callback", {
        method: "POST",
        body: JSON.stringify({ code: "c", state: "s" }),
        headers: { cookie: `${OAUTH_INVITE_COOKIE}=${TOKEN}` },
      }),
    );
    expect(response.status).toBe(403);
    expect((await response.json()).invite_path).toBe(`/invite/${TOKEN}?google=other_account`);
    expect(response.headers.get("set-cookie") ?? "").toMatch(new RegExp(`${OAUTH_INVITE_COOKIE}=;`));
  });
});
