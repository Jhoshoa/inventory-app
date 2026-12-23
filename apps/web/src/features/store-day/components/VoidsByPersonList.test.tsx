import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { VoidsByPersonList } from "./VoidsByPersonList";

describe("VoidsByPersonList", () => {
  it("shows who voided how much", () => {
    render(
      <VoidsByPersonList
        people={[
          { user_id: "u-2", name: "Ana", count: 2, total: "40.00" },
          { user_id: "u-1", name: "Rosa", count: 1, total: "20.00" },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Anuladas por persona" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Ana · 2 ventas");
    expect(rows[0]).toHaveTextContent("40,00");
    expect(rows[1]).toHaveTextContent("Rosa · 1 venta");
  });

  it("shows nothing when there were no voids (or an older API)", () => {
    const { container, rerender } = render(<VoidsByPersonList people={[]} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<VoidsByPersonList />);
    expect(container).toBeEmptyDOMElement();
  });
});
