import { fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { ApiError } from "@/data/api/errors";
import { LoginScreen, validateLogin } from "./LoginScreen";

jest.mock("@/session/auth", () => ({ login: jest.fn() }));
jest.mock("@/session/googleLogin", () => ({
  loginWithGoogle: jest.fn(),
  isNoStore: (error: { status?: number }) => error?.status === 403,
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
const { login } = jest.requireMock("@/session/auth") as { login: jest.Mock };
const { loginWithGoogle } = jest.requireMock("@/session/googleLogin") as { loginWithGoogle: jest.Mock };

describe("Entrar", () => {
  beforeEach(() => {
    login.mockReset();
    loginWithGoogle.mockReset();
    mockPush.mockReset();
  });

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

  it("¿Olvidaste tu contraseña? abre la pantalla con el correo ya escrito", async () => {
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByTestId("login-email"), " ana@tienda.test ");
    await fireEvent.press(screen.getByTestId("login-forgot"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/recuperar", params: { email: "ana@tienda.test" } });
  });

  it("el botón de Google lleva el logo de Google, como en la web", async () => {
    await render(<LoginScreen />);
    expect(within(screen.getByTestId("login-google")).getByTestId("google-mark")).toBeTruthy();
  });

  it("dice lo mismo que la web: Continuar con Google y Crea tu tienda gratis (abre la web)", async () => {
    const { openBrowserAsync } = jest.requireMock("expo-web-browser") as { openBrowserAsync: jest.Mock };
    await render(<LoginScreen />);
    expect(screen.getByTestId("login-google")).toHaveTextContent(/Continuar con Google/);
    expect(screen.getByText("¿No tienes cuenta?")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("login-register"));
    expect(openBrowserAsync).toHaveBeenCalledWith(expect.stringMatching(/\/register$/));
  });

  it("Continuar con Google: una cuenta sin tienda ve cómo crearla en la web", async () => {
    loginWithGoogle.mockRejectedValue(new ApiError("sin tienda", 403, "http", { error: "no_store" }));
    await render(<LoginScreen />);
    await fireEvent.press(screen.getByTestId("login-google"));
    await waitFor(() => expect(screen.getByText("Esa cuenta todavía no tiene tienda")).toBeTruthy());
    expect(login).not.toHaveBeenCalled();
  });

  it("Continuar con Google: otro error se muestra tal cual", async () => {
    loginWithGoogle.mockRejectedValue(new ApiError("El ingreso con Google no está activado. Entra con tu correo.", 400, "http"));
    await render(<LoginScreen />);
    await fireEvent.press(screen.getByTestId("login-google"));
    await waitFor(() => expect(screen.getByText("El ingreso con Google no está activado. Entra con tu correo.")).toBeTruthy());
  });
});
