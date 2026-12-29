import { describe, expect, it } from "vitest";
import { PHOTO_TRANSFORMS, photoUrl } from "./index";

const STORED = "https://res.cloudinary.com/demo/image/upload/v1712345678/products/store-1/prod-1_1712345678.jpg";

describe("photoUrl", () => {
  it("pide a Cloudinary el tamaño de cada lugar, antes de la versión", () => {
    expect(photoUrl(STORED, "thumb")).toBe(
      "https://res.cloudinary.com/demo/image/upload/c_fill,w_200,h_200,f_auto,q_auto/v1712345678/products/store-1/prod-1_1712345678.jpg",
    );
    expect(photoUrl(STORED, "card")).toContain("/upload/c_limit,w_600,f_auto,q_auto/v1712345678/");
    expect(photoUrl(STORED, "large")).toContain("/upload/c_limit,w_1080,f_auto,q_auto/v1712345678/");
  });

  it("también sin versión en la dirección", () => {
    expect(photoUrl("https://res.cloudinary.com/demo/image/upload/stores/s/logo.png", "card")).toBe(
      "https://res.cloudinary.com/demo/image/upload/c_limit,w_600,f_auto,q_auto/stores/s/logo.png",
    );
  });

  it("no encadena dos tamaños", () => {
    const thumb = photoUrl(STORED, "thumb")!;
    expect(photoUrl(thumb, "thumb")).toBe(thumb);
    expect(photoUrl(thumb, "large")).toBe(thumb);
  });

  it("deja igual lo que no es una foto de Cloudinary", () => {
    expect(photoUrl("https://ejemplo.com/foto.jpg", "thumb")).toBe("https://ejemplo.com/foto.jpg");
    expect(photoUrl("blob:http://localhost/abc", "thumb")).toBe("blob:http://localhost/abc");
    expect(photoUrl("file:///data/foto.jpg", "card")).toBe("file:///data/foto.jpg");
    expect(photoUrl("https://res.cloudinary.com/demo/video/upload/v1/a.mp4", "thumb")).toBe("https://res.cloudinary.com/demo/video/upload/v1/a.mp4");
  });

  it("en R2 cambia a la versión guardada de ese tamaño", () => {
    const large = "https://fotos.mitienda.bo/products/s1/p1_1712345678901/large.webp";
    expect(photoUrl(large, "thumb")).toBe("https://fotos.mitienda.bo/products/s1/p1_1712345678901/thumb.webp");
    expect(photoUrl(large, "card")).toBe("https://fotos.mitienda.bo/products/s1/p1_1712345678901/card.webp");
    expect(photoUrl(large, "large")).toBe(large);
    expect(photoUrl("https://fotos.mitienda.bo/products/s1/p1/thumb.webp", "large")).toBe("https://fotos.mitienda.bo/products/s1/p1/large.webp");
  });

  it("no toca otros .webp ni direcciones http", () => {
    expect(photoUrl("https://ejemplo.com/fotos/portada.webp", "thumb")).toBe("https://ejemplo.com/fotos/portada.webp");
    expect(photoUrl("http://fotos.x/p/large.webp", "thumb")).toBe("http://fotos.x/p/large.webp");
  });

  it("sin foto devuelve null", () => {
    expect(photoUrl(null, "thumb")).toBeNull();
    expect(photoUrl(undefined, "card")).toBeNull();
    expect(photoUrl("", "large")).toBeNull();
  });

  it("siempre WebP/AVIF automático y calidad automática", () => {
    for (const transform of Object.values(PHOTO_TRANSFORMS)) expect(transform).toMatch(/f_auto,q_auto$/);
  });
});
