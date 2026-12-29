import { NextRequest, NextResponse } from "next/server";
import { getBackendApiUrl } from "@/lib/env/server";
import { setAuthCookies } from "@/lib/auth/server";
import { clientIpFromHeaders, forwardedForHeaders } from "@/lib/http/clientIp";
import { OAUTH_COUNTRY_COOKIE, registerCountryOrNull } from "@/lib/auth/oauthCountry";
import { OAUTH_INVITE_COOKIE, googleInviteProblem, inviteTokenOrNull } from "@/lib/auth/oauthInvite";

export async function POST(request: NextRequest) {
  try {
    const { code, state } = await request.json();

    if (!code) {
      return NextResponse.json({ message: "code requerido" }, { status: 400 });
    }

    const invite = inviteTokenOrNull(request.cookies.get(OAUTH_INVITE_COOKIE)?.value);
    const res = await fetch(`${getBackendApiUrl()}/api/v1/auth/oauth/callback`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...forwardedForHeaders(clientIpFromHeaders(request.headers)),
      },
      // El país elegido antes de ir a Google (si hay): el backend lo usa si crea una tienda nueva.
      // La invitación (si se vino de una): se une a esa tienda en vez de entrar a la suya.
      body: JSON.stringify({
        code,
        state,
        country: registerCountryOrNull(request.cookies.get(OAUTH_COUNTRY_COOKIE)?.value),
        ...(invite ? { invite_token: invite } : {}),
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: "Error en OAuth callback" }));
      // Vuelve a la invitación con el motivo (otro correo, ya usada…), no al login.
      const failed = NextResponse.json(
        invite ? { ...err, invite_path: `/invite/${invite}?google=${googleInviteProblem(res.status)}` } : err,
        { status: res.status },
      );
      failed.cookies.delete(OAUTH_INVITE_COOKIE);
      return failed;
    }

    const data = await res.json();
    const response = NextResponse.json({ user: data.user });
    setAuthCookies(response, data);
    response.cookies.delete(OAUTH_COUNTRY_COOKIE);
    response.cookies.delete(OAUTH_INVITE_COOKIE);

    return response;
  } catch {
    return NextResponse.json({ message: "Error en autenticacion con Google" }, { status: 500 });
  }
}
