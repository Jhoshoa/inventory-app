import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ApiError } from "@/data/api/errors";
import { LoginScreen, validateLogin } from "./LoginScreen";

jest.mock("@/session/auth", () => ({ login: jest.fn() }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
const { login } = jest.requireMock("@/session/auth") as { login: jest.Mock };

describe("Entrar", () => {
  beforeEach(() => login.mockReset());

  it("valida antes de llamar a la API", async () => {
    expect(validateLogin("", "")).toEqual({ email: "Escribe tu correo.", password: "Escribe tu contraseña." });
    expect(validateLogin("ana@", "12345")).toEqual({ email: "Ese correo no parece válido.", password: "La contraseña tiene al menos 6 caracteres." });
    expect(validateLogin("ana@tienda.test", "secreta1")).toEqual({});
  });

  it("muestra los errores en cada campo y no llama a la API", async () => {
    await render(<LoginScreen />);
    await fireEvent.press(screen.getByTestId("login-submit"));
    expect(screen.getByText("Escribe tu correo.")).toBeTruthy();
    expect(login).not.toHaveBeenCalled();
  });

  it("con datos incorrectos lo dice claro", async () => {
    login.mockRejectedValue(new ApiError("Credenciales inválidas", 401, "unauthorized"));
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByTestId("login-email"), "ana@tienda.test");
    await fireEvent.changeText(screen.getByTestId("login-password"), "secreta1");
    await fireEvent.press(screen.getByTestId("login-submit"));
    await waitFor(() => expect(screen.getByText("Correo o contraseña incorrectos.")).toBeTruthy());
    expect(login).toHaveBeenCalledWith("ana@tienda.test", "secreta1");
  });
});
