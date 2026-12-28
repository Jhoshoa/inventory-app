import { passwordMeetsRules } from "@/features/auth/passwordRules";
import type { AcceptInvitationFormValues } from "./types";

export { validateInviteCashierForm } from "@inventory/core/team/users";

export function validateAcceptInvitationForm(values: AcceptInvitationFormValues): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!values.full_name.trim()) {
    errors.full_name = "Escribe tu nombre";
  }

  if (!passwordMeetsRules(values.password)) {
    errors.password = "La contraseña todavía no cumple los requisitos";
  }

  return errors;
}
