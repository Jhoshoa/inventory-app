import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { pastDueMessage, TrialBanner } from "./TrialBanner";

describe("TrialBanner", () => {
  it("never says null days when the grace days are unknown", () => {
    render(<TrialBanner subscriptionStatus="past_due" daysUntilTrialEnds={null} graceDaysRemaining={null} />);
    expect(screen.getByText("Tu suscripción está vencida. Renueva tu plan para no perder acceso.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/null/);
  });

  it("counts the grace days left", () => {
    expect(pastDueMessage(4)).toBe("Tu suscripción está vencida. Quedan 4 días de gracia.");
    expect(pastDueMessage(1)).toBe("Tu suscripción está vencida. Queda 1 día de gracia: renueva tu plan para no perder acceso.");
    expect(pastDueMessage(0)).toBe("Tu periodo de gracia ha terminado. Renueva tu plan para recuperar el acceso.");
  });

  it("shows nothing to an exempt store, whatever its status", () => {
    for (const status of ["past_due", "expired", "trial"]) {
      const { container, unmount } = render(
        <TrialBanner subscriptionStatus={status} daysUntilTrialEnds={0} graceDaysRemaining={null} billingExempt />,
      );
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it("keeps the trial and expired notices", () => {
    const { rerender } = render(<TrialBanner subscriptionStatus="trial" daysUntilTrialEnds={3} graceDaysRemaining={null} />);
    expect(screen.getByText(/termina en 3 días/)).toBeInTheDocument();
    rerender(<TrialBanner subscriptionStatus="expired" daysUntilTrialEnds={null} graceDaysRemaining={null} />);
    expect(screen.getByText(/continuar usando la aplicación/)).toBeInTheDocument();
    rerender(<TrialBanner subscriptionStatus="active" daysUntilTrialEnds={null} graceDaysRemaining={null} />);
    expect(screen.queryByText(/suscripción/)).toBeNull();
  });
});
