import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import { openStoreListing, UpdateRequiredScreen } from "./UpdateRequiredScreen";

describe("Actualiza la app", () => {
  afterEach(() => jest.restoreAllMocks());

  it("explica qué pasa con las ventas guardadas y abre la ficha en Google Play", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render(<UpdateRequiredScreen />);

    expect(screen.getByText(/Tus ventas guardadas en el teléfono no se pierden/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("update-open-store"));

    await waitFor(() => expect(open).toHaveBeenCalledWith("market://details?id=digital.tutiendamiga.app"));
  });

  it("sin la app de Play Store abre la página web de Google Play", async () => {
    const open = jest
      .spyOn(Linking, "openURL")
      .mockRejectedValueOnce(new Error("no market"))
      .mockResolvedValueOnce(undefined);

    await openStoreListing();

    expect(open).toHaveBeenLastCalledWith("https://play.google.com/store/apps/details?id=digital.tutiendamiga.app");
  });
});
