import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: "Borrar tu cuenta",
  description: `Cómo pedir que ${BRAND.name} borre tu cuenta y tus datos.`,
  alternates: { canonical: "/legal/borrar-cuenta" },
};

/**
 * Borrar la cuenta (fase B2, docs/mobile/PLAN.md §8). Página pública: Google Play pide un
 * enlace donde se explique cómo pedirlo sin tener la app instalada.
 */
export default function BorrarCuentaPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <h1 className="text-3xl font-bold text-text-strong">Borrar tu cuenta de {BRAND.name}</h1>

      <div className="mt-8 space-y-6 text-text-body">
        <section>
          <h2 className="text-xl font-semibold text-text-strong">Cómo pedirlo</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>
              Entra con tu cuenta en la{" "}
              <Link href="/login" className="font-semibold text-brand-700 hover:underline">
                web
              </Link>{" "}
              o en la app.
            </li>
            <li>
              En la web: <strong>Mi perfil → Borrar mi cuenta</strong>. En la app: <strong>Más → Borrar mi cuenta</strong>.
            </li>
            <li>Revisa qué se borra, confirma y listo. Te llega un correo con la fecha.</li>
          </ol>
          <p className="mt-2">
            Si ya no puedes entrar, escríbenos desde el correo de tu cuenta a{" "}
            <a href={`mailto:${BRAND.supportEmail}`} className="font-semibold text-brand-700 hover:underline">
              {BRAND.supportEmail}
            </a>
            .
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-text-strong">30 días para arrepentirte</h2>
          <p className="mt-2">
            Después de pedirlo tienes 30 días para cancelarlo desde el mismo lugar. Mientras tanto, los negocios que se
            van a borrar quedan en solo lectura: se pueden ver, pero no vender ni editar. Pasados los 30 días, nuestro
            equipo hace el borrado.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-text-strong">Qué se borra</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Tu usuario: nombre, correo, clave y la forma de entrar (también con Google).</li>
            <li>
              Si eres la única dueña o dueño de un negocio: el negocio entero, con sus productos y fotos, ventas, caja,
              stock, sucursales, pedidos y personas invitadas.
            </li>
            <li>
              Si trabajas en un negocio de otra persona (por ejemplo, como cajera o cajero): solo sales tú. Las ventas que
              hiciste quedan en ese negocio, porque son de su dueño, sin tu nombre ni tu correo.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-text-strong">Qué se guarda</h2>
          <p className="mt-2">
            Los pagos de la suscripción se guardan para nuestra contabilidad; donde figuraba tu correo queda solo una
            parte (por ejemplo, “a***@gmail.com”). También queda el registro interno de lo que hizo nuestro equipo. El
            nombre del negocio borrado se reemplaza por “Tienda eliminada”.
          </p>
        </section>
      </div>
    </div>
  );
}
