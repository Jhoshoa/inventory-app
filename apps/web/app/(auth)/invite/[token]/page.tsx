import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { AuthNotice } from "@/features/auth/components/AuthParts";
import { AuthShell } from "@/features/auth/components/AuthShell";
import { AcceptInvitationForm } from "@/features/users/components/AcceptInvitationForm";
import { InviteGoogleButton } from "@/features/users/components/InviteGoogleButton";
import { JoinWithAccountForm } from "@/features/users/components/JoinWithAccountForm";
import { getInvitationPreview } from "@/features/users/api";
import { mayUseGoogle } from "@/features/users/googleEmail";
import { getSession } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Invitación",
  robots: { index: false, follow: false },
};

const ROLE_LABEL = { owner: "Dueño", cashier: "Cajero" } as const;

const STATUS_MESSAGES: Record<string, string> = {
  accepted: "Esta invitación ya se usó. Si ya creaste tu cuenta, entra con tu correo.",
  revoked: "Esta invitación ya no es válida. Pídele a la tienda que te envíe otra.",
  expired: "Esta invitación venció. Pídele a la tienda que te envíe otra.",
};

const INVALID_MESSAGE = "Esta invitación ya no es válida. Pídele a la tienda que te envíe otra.";

/** Lo que pasó al volver de Google (`?google=`), en palabras de la tienda. */
function googleProblem(code: string | undefined, email: string) {
  if (code === "other_account") return `Entraste a Google con otro correo. Esta invitación es para ${email}: elige esa cuenta en Google.`;
  if (code === "unavailable") return "Esta invitación ya no se puede usar con Google. Si ya te uniste, entra con tu correo.";
  if (code === "failed") return "No se pudo entrar con Google. Intenta de nuevo.";
  return null;
}

/** Aceptar invitación (tablero P13): quién invita, a qué tienda y con qué rol. */
export default async function AcceptInvitationPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams?: Promise<{ google?: string }>;
}) {
  const { token } = await params;
  const { google } = (await searchParams) ?? {};
  const preview = await getInvitationPreview(token);

  // Recién aceptada por quien está en esta pantalla: guardar la sesión vuelve a dibujar la
  // página antes de que el formulario lleve a la tienda, así que no se muestra "no disponible".
  if (preview.ok && preview.data.status === "accepted") {
    const session = await getSession();
    if (session && session.email.toLowerCase() === preview.data.email.toLowerCase()) {
      return (
        <AuthShell title={`Ya eres parte de ${preview.data.store_name}`}>
          <div className="flex flex-col gap-4">
            <AuthNotice tone="success">Entrando a tu tienda…</AuthNotice>
            <Button asChild variant="secondary" className="w-full">
              <Link href="/dashboard">Ir a la tienda</Link>
            </Button>
          </div>
        </AuthShell>
      );
    }
  }

  if (!preview.ok || preview.data.status !== "pending") {
    const message = preview.ok ? (STATUS_MESSAGES[preview.data.status] ?? INVALID_MESSAGE) : INVALID_MESSAGE;
    return (
      <AuthShell title="Invitación no disponible">
        <div className="flex flex-col gap-4">
          <AuthNotice tone="error">{message}</AuthNotice>
          <Button asChild variant="secondary" className="w-full">
            <Link href="/login">Ir a entrar</Link>
          </Button>
        </div>
      </AuthShell>
    );
  }

  const { store_name, role, invited_by_name, email } = preview.data;
  const roleLabel = ROLE_LABEL[role] ?? ROLE_LABEL.cashier;
  const description = invited_by_name
    ? `${invited_by_name} te invitó a ${store_name} como ${roleLabel}.`
    : `Te invitaron a ${store_name} como ${roleLabel}.`;

  const problem = googleProblem(google, email);
  const notice = problem ? <AuthNotice tone="error">{problem}</AuthNotice> : null;
  // Hotmail, Outlook, Yahoo… nunca son de Google: ahí el botón solo confundiría.
  const googleButton = mayUseGoogle(email) ? <InviteGoogleButton token={token} /> : null;

  // El correo ya tiene cuenta (Fase 2): se une con ella, sin crear otra. Con su contraseña
  // o con Google (quien entra con Google no tiene contraseña).
  if (preview.data.existing_account) {
    const session = await getSession();
    const signedInAsInvited = session?.email.toLowerCase() === email.toLowerCase();
    return (
      <AuthShell title={`Únete a ${store_name}`} description={description}>
        <div className="flex flex-col gap-4">
          {notice}
          <JoinWithAccountForm token={token} email={email} storeName={store_name} sessionEmail={session?.email ?? null} />
          {signedInAsInvited ? null : googleButton}
        </div>
      </AuthShell>
    );
  }

  // Alguien nuevo: crea su contraseña, o entra con Google y su cuenta nace en esta tienda.
  return (
    <AuthShell title={`Únete a ${store_name}`} description={description} footerText="¿Ya tienes cuenta?" footerHref="/login" footerLinkLabel="Entra">
      <div className="flex flex-col gap-4">
        {notice}
        <AcceptInvitationForm token={token} email={email} role={role} />
        {googleButton}
      </div>
    </AuthShell>
  );
}
