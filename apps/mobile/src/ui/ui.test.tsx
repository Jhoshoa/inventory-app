import { fireEvent, render, screen } from "@testing-library/react-native";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { TextField } from "./TextField";

describe("sistema de diseño", () => {
  it("Button: se toca, y cargando no se puede tocar dos veces (y lo anuncia)", async () => {
    const onPress = jest.fn();
    const { rerender } = await render(<Button title="Cobrar" onPress={onPress} />);
    await fireEvent.press(screen.getByRole("button", { name: "Cobrar" }));
    expect(onPress).toHaveBeenCalledTimes(1);

    await rerender(<Button title="Cobrar" onPress={onPress} loading />);
    const button = screen.getByRole("button", { name: "Cobrar" });
    expect(button).toBeDisabled();
    expect(button.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("TextField: etiqueta, error visible y contraseña que se puede mostrar", async () => {
    await render(<TextField label="Contraseña" secret error="Escribe tu contraseña." value="" onChangeText={() => undefined} />);
    expect(screen.getByText("Escribe tu contraseña.")).toBeTruthy();
    const input = screen.getByLabelText("Contraseña");
    expect(input.props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Mostrar contraseña" }));
    expect(screen.getByLabelText("Contraseña").props.secureTextEntry).toBe(false);
  });

  it("Banner y EmptyState dicen qué pasa y qué hacer", async () => {
    const onAction = jest.fn();
    await render(
      <>
        <Banner variant="danger" title="No se pudo cargar" actionLabel="Reintentar" onAction={onAction}>
          Sin conexión
        </Banner>
        <EmptyState title="No encontramos productos" body="Nada coincide." actionLabel="Ver todos" onAction={onAction} />
      </>,
    );
    await fireEvent.press(screen.getByText("Reintentar"));
    await fireEvent.press(screen.getByRole("button", { name: "Ver todos" }));
    expect(onAction).toHaveBeenCalledTimes(2);
    expect(screen.getByText("No se pudo cargar")).toBeTruthy();
  });
});
