import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ForgotPasswordScreen } from "./ForgotPasswordScreen";

const mockBack = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({ useRouter: () => ({ back: mockBack }), useLocalSearchParams: () => mockParams }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => true }));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  mockParams = {};
  mockBack.mockClear();
});

describe("Recuperar la contraseña", () => {
  it("valida el correo antes de llamar a la API", async () => {
    const fetchMock = jest.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await render(<ForgotPasswordScreen />);
    await fireEvent.press(screen.getByTestId("forgot-submit"));
    expect(screen.getByText("Escribe tu correo.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("forgot-email"), "ana@");
    await fireEvent.press(screen.getByTestId("forgot-submit"));
    expect(screen.getByText("Ese correo no parece válido.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("trae el correo de Entrar, pide el enlace y explica qué sigue", async () => {
    mockParams = { email: " Ana@Tienda.test " };
    const fetchMock = jest.fn().mockResolvedValue(json(200, { message: "ok" }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await render(<ForgotPasswordScreen />);

    await fireEvent.press(screen.getByTestId("forgot-submit"));

    await waitFor(() => expect(screen.getByTestId("forgot-sent")).toBeTruthy());
    expect(fetchMock.mock.calls[0][0]).toContain("/auth/forgot-password");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: "ana@tienda.test" });
    expect(screen.getByText(/Si ana@tienda.test tiene una cuenta/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("forgot-back"));
    expect(mockBack).toHaveBeenCalled();
  });

  it("muestra el mensaje del servidor si hay demasiados intentos", async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(json(429, { detail: "Demasiados intentos. Intenta nuevamente en unos minutos." })) as unknown as typeof fetch;
    await render(<ForgotPasswordScreen />);
    await fireEvent.changeText(screen.getByTestId("forgot-email"), "ana@tienda.test");
    await fireEvent.press(screen.getByTestId("forgot-submit"));
    await waitFor(() => expect(screen.getByText("Demasiados intentos. Intenta nuevamente en unos minutos.")).toBeTruthy());
    expect(screen.queryByTestId("forgot-sent")).toBeNull();
  });
});
