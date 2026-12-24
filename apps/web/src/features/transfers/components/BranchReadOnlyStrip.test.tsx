import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BranchReadOnlyStrip } from "./BranchReadOnlyStrip";

describe("BranchReadOnlyStrip", () => {
  it("names the branch and what can still be done", () => {
    render(<BranchReadOnlyStrip branchName="Centro" />);
    const strip = screen.getByRole("status");
    expect(strip).toHaveTextContent("Centro está en solo lectura");
    expect(strip).toHaveTextContent("cerrar la caja");
    expect(strip).toHaveTextContent("recibir o cancelar");
  });
});
