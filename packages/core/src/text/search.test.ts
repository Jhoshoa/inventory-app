import { describe, expect, it } from "vitest";
import { searchText } from "./search";

describe("searchText", () => {
  it("ignora tildes, mayúsculas y espacios de más", () => {
    expect(searchText("  Azúcar   Rubia ")).toBe("azucar rubia");
    expect(searchText("PIÑA")).toBe("pina");
    expect(searchText(null)).toBe("");
  });
});
