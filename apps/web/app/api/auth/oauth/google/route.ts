import { NextResponse } from "next/server";
import { OAUTH_COUNTRY_COOKIE, oauthCountryCookieOptions, registerCountryOrNull } from "@/lib/auth/oauthCountry";
import { OAUTH_INVITE_COOKIE, inviteTokenOrNull, oauthInviteCookieOptions } from "@/lib/auth/oauthInvite";
import { getBackendApiUrl } from "@/lib/env/server";
import { clientIpFromHeaders, forwardedForHeaders } from "@/lib/http/clientIp";

export async function POST(request: Request) {
  // "Crear con Google" desde Crear tienda manda el país elegido; "Entrar con Google", nada.
  // "Continuar con Google" desde una invitación manda su enlace (`invite`).
  const body = (await request.json().catch(() => null)) as { country?: unknown; invite?: unknown } | null;
  const country = registerCountryOrNull(body?.country);
  const invite = inviteTokenOrNull(body?.invite);

  const res = await fetch(`${getBackendApiUrl()}/api/v1/auth/oauth/google`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...forwardedForHeaders(clientIpFromHeaders(request.headers)),
    },
  });

  if (!res.ok) {
    return NextResponse.json({ message: "No se pudo entrar con Google. Intenta de nuevo." }, { status: 500 });
  }

  const data = await res.json();
  const response = NextResponse.json(data);
  if (country) response.cookies.set(OAUTH_COUNTRY_COOKIE, country, oauthCountryCookieOptions());
  else response.cookies.delete(OAUTH_COUNTRY_COOKIE); // uno viejo de otro intento no se usa
  if (invite) response.cookies.set(OAUTH_INVITE_COOKIE, invite, oauthInviteCookieOptions());
  else response.cookies.delete(OAUTH_INVITE_COOKIE);
  return response;
}
