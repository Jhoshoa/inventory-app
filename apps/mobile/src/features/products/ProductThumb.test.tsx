import { render, screen } from "@testing-library/react-native";
import { ProductThumb } from "./ProductThumb";

const sources: unknown[] = [];
jest.mock("expo-image", () => ({
  Image: (props: { source: unknown }) => {
    sources.push(props.source);
    return null;
  },
}));

beforeEach(() => {
  sources.length = 0;
});

it("pide la miniatura de 200 px a Cloudinary, no la foto entera", async () => {
  await render(<ProductThumb name="Arroz" photoUrl="https://res.cloudinary.com/demo/image/upload/v1/products/s/p_1.jpg" />);
  expect(screen.getByTestId("product-thumb-photo")).toBeTruthy();
  expect(sources).toContain("https://res.cloudinary.com/demo/image/upload/c_fill,w_200,h_200,f_auto,q_auto/v1/products/s/p_1.jpg");
});

it("sin foto muestra las iniciales", async () => {
  await render(<ProductThumb name="Arroz Grano" photoUrl={null} />);
  expect(screen.getByTestId("product-thumb-initials")).toBeTruthy();
  expect(sources).toHaveLength(0);
});
