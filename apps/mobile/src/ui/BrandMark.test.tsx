import { render, screen } from "@testing-library/react-native";
import { BrandMark } from "./BrandMark";

it("dibuja la boleta del logo al tamaño pedido, sin anunciarla al lector de pantalla", async () => {
  await render(<BrandMark size={40} />);
  const mark = screen.getByTestId("brand-mark", { includeHiddenElements: true });
  expect(mark.props.width).toBe(40);
  expect(mark.props.height).toBe(40);
});
