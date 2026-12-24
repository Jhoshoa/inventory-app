import { describe, expect, it } from "vitest";
import { requestProblem, requestStatus, requestTitle } from "./requests";

describe("solicitudes del dueño", () => {
  it("names each request", () => {
    expect(requestTitle({ kind: "new_store", store_name: "Kiosco", feature_key: null, branches_wanted: null })).toBe("Otro negocio: Kiosco");
    expect(requestTitle({ kind: "more_branches", store_name: null, feature_key: null, branches_wanted: 2 })).toBe("2 sucursales más");
    expect(requestTitle({ kind: "feature", store_name: null, feature_key: "transfers", branches_wanted: null })).toBe("Función: Transferencias");
    expect(requestStatus("rejected")).toBe("Rechazada");
  });

  it("checks the form before sending", () => {
    expect(requestProblem("new_store", { storeName: "ab", branches: "", feature: "" })).toMatch(/nombre/);
    expect(requestProblem("more_branches", { storeName: "", branches: "0", feature: "" })).toMatch(/1 a 50/);
    expect(requestProblem("feature", { storeName: "", branches: "", feature: "x" })).toMatch(/función/);
    expect(requestProblem("feature", { storeName: "", branches: "", feature: "multi_branch" })).toBeNull();
  });
});
