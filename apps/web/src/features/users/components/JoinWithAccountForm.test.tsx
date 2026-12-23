import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JoinWithAccountForm, joinErrorMessage } from "./JoinWithAccountForm";

const withPassword = vi.fn();
const withSession = vi.fn();
vi.mock("../actions", () => ({
  joinStoreWithPasswordAction: (token: string, password: string) => withPassword(token, password),
  joinStoreWithSessionAction: (token: string) => withSession(token),
}));

const assign = vi.fn();
Object.defineProperty(window, "location", { value: { ...window.location, assign }, writable: true });

describe("JoinWithAccountForm (Fase 2)", () => {
  afterEach(() => vi.clearAllMocks());

  it("pide la contraseña de siempre y entra a la tienda nueva", async () => {
    withPassword.mockResolvedValue({ ok: true, message: "" });
    render(<JoinWithAccountForm token="t1" email="rosa@x.com" storeName="Tienda B" sessionEmail={null} />);
    expect(screen.getByText(/no se crea otra cuenta/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Tu contraseña"), { target: { value: "Clave1!" } });
    fireEvent.click(screen.getByRole("button", { name: "Unirme a Tienda B" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/dashboard"));
    expect(withPassword).toHaveBeenCalledWith("t1", "Clave1!");
  });

  it("sin contraseña no envía nada", () => {
    render(<JoinWithAccountForm token="t1" email="rosa@x.com" storeName="Tienda B" sessionEmail={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Unirme a Tienda B" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Escribe tu contraseña.");
    expect(withPassword).not.toHaveBeenCalled();
  });

  it("con la sesión del correo invitado se une con un toque", async () => {
    withSession.mockResolvedValue({ ok: true, message: "" });
    render(<JoinWithAccountForm token="t1" email="Rosa@x.com" storeName="Tienda B" sessionEmail="rosa@x.com" />);
    expect(screen.queryByLabelText("Tu contraseña")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unirme a Tienda B" }));
    await waitFor(() => expect(withSession).toHaveBeenCalledWith("t1"));
  });

  it("con otra cuenta abierta avisa con cuál va a entrar", () => {
    render(<JoinWithAccountForm token="t1" email="rosa@x.com" storeName="Tienda B" sessionEmail="luis@x.com" />);
    expect(screen.getByText(/Ahora tienes abierta otra cuenta \(luis@x.com\)/)).toBeInTheDocument();
  });

  it("explica una contraseña incorrecta", async () => {
    withPassword.mockResolvedValue({ ok: false, message: "Credenciales inválidas" });
    render(<JoinWithAccountForm token="t1" email="rosa@x.com" storeName="Tienda B" sessionEmail={null} />);
    fireEvent.change(screen.getByLabelText("Tu contraseña"), { target: { value: "mala" } });
    fireEvent.click(screen.getByRole("button", { name: "Unirme a Tienda B" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("La contraseña no es correcta");
    expect(assign).not.toHaveBeenCalled();
  });

  it("deja tal cual el aviso de otro correo", () => {
    const text = "Esta invitación es para otro correo. Entra con la cuenta a la que llegó la invitación.";
    expect(joinErrorMessage(text)).toBe(text);
    expect(joinErrorMessage("Esta invitación fue revocada")).toContain("ya no es válida");
  });
});
