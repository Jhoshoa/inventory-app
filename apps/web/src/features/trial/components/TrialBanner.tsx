interface TrialBannerProps {
  subscriptionStatus: string | null;
  daysUntilTrialEnds: number | null;
  graceDaysRemaining: number | null;
  /** Tienda exenta de cobro (p. ej. la del dueño de la plataforma): nunca ve avisos. */
  billingExempt?: boolean;
}

export function TrialBanner({
  subscriptionStatus,
  daysUntilTrialEnds,
  graceDaysRemaining,
  billingExempt = false,
}: TrialBannerProps) {
  if (billingExempt || subscriptionStatus === "active") return null;

  if (subscriptionStatus === "past_due") {
    const message = pastDueMessage(graceDaysRemaining);

    return (
      <div className="rounded-md border border-status-warningBorder bg-status-warningBg px-4 py-3 text-sm font-medium text-status-warning">
        {message}
      </div>
    );
  }

  if (subscriptionStatus === "expired") {
    return (
      <div className="rounded-md border border-status-dangerBorder bg-status-dangerBg px-4 py-3 text-sm font-medium text-status-danger">
        Tu acceso ha sido suspendido. Adquiere un plan para continuar usando la aplicación.
      </div>
    );
  }

  if (subscriptionStatus === "trial") {
    if (daysUntilTrialEnds === null || daysUntilTrialEnds > 7) return null;

    if (daysUntilTrialEnds <= 0) {
      return (
        <div className="rounded-md border border-status-dangerBorder bg-status-dangerBg px-4 py-3 text-sm font-medium text-status-danger">
          Tu periodo de prueba ha expirado.
          Adquiere un plan para continuar usando la aplicación.
        </div>
      );
    }

    const message =
      daysUntilTrialEnds === 1
        ? "Tu periodo de prueba termina mañana. Adquiere un plan para no perder acceso."
        : `Tu periodo de prueba termina en ${daysUntilTrialEnds} días. Adquiere un plan para no perder acceso.`;

    return (
      <div className="rounded-md border border-status-warningBorder bg-status-warningBg px-4 py-3 text-sm font-medium text-status-warning">
        {message}
      </div>
    );
  }

  return null;
}

/** Sin el dato de los días (API sin responder) se avisa sin número: nunca "null días". */
export function pastDueMessage(graceDaysRemaining: number | null): string {
  if (graceDaysRemaining === null) {
    return "Tu suscripción está vencida. Renueva tu plan para no perder acceso.";
  }
  if (graceDaysRemaining <= 0) {
    return "Tu periodo de gracia ha terminado. Renueva tu plan para recuperar el acceso.";
  }
  if (graceDaysRemaining === 1) {
    return "Tu suscripción está vencida. Queda 1 día de gracia: renueva tu plan para no perder acceso.";
  }
  return `Tu suscripción está vencida. Quedan ${graceDaysRemaining} días de gracia.`;
}
