import { NextRequest, NextResponse } from "next/server";
import { getBackendApiUrl } from "@/lib/env/server";
import { setAuthCookies } from "@/lib/auth/server";
import { clientIpFromHeaders, forwardedForHeaders } from "@/lib/http/clientIp";
import { OAUTH_COUNTRY_COOKIE, registerCountryOrNull } from "@/lib/auth/oauthCountry";

export async function POST(request: NextRequest) {
  try {
    const { code, state } = await request.json();

    if (!code) {
      return NextResponse.json({ message: "code requerido" }, { status: 400 });
    }

    const res = await fetch(`${getBackendApiUrl()}/api/v1/auth/oauth/callback`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...forwardedForHeaders(clientIpFromHeaders(request.headers)),
      },
      // El país elegido antes de ir a Google (si hay): el backend lo usa si crea una tienda nueva.
      body: JSON.stringify({ code, state, country: registerCountryOrNull(request.cookies.get(OAUTH_COUNTRY_COOKIE)?.value) }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: "Error en OAuth callback" }));
      return NextResponse.json(err, { status: res.status });
    }

    const data = await res.json();
    const response = NextResponse.json({ user: data.user });
    setAuthCookies(response, data);
    response.cookies.delete(OAUTH_COUNTRY_COOKIE);

    return response;
  } catch {
    return NextResponse.json({ message: "Error en autenticacion con Google" }, { status: 500 });
  }
}
