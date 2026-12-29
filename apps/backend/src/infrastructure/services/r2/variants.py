"""
Las tres versiones de una foto que se guardan en R2.

R2 solo guarda archivos: no achica fotos al vuelo como Cloudinary. Por eso al subir se arman
acá los mismos tamaños que pide la web y la app (packages/core/src/images):

- `thumb`: 200 × 200, recortada al centro (listas, Vender, miniaturas).
- `card`: hasta 600 px de lado (tarjetas del catálogo, logos).
- `large`: hasta 1080 px de lado (la foto en grande).

Todas en WebP, que pesa bastante menos que JPEG y lo leen todos los navegadores y teléfonos
actuales. Es trabajo de CPU (~50–150 ms): quien llama lo corre en un hilo.
"""

from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError

from src.application.ports.photo_storage import InvalidImageError

VARIANT_NAMES = ("thumb", "card", "large")
THUMB_SIZE = 200
CARD_MAX = 600
LARGE_MAX = 1080
# Una foto de celular tiene ~12–50 MP. Más que esto es casi seguro una "bomba" de descompresión.
MAX_PIXELS = 60_000_000
_QUALITY = {"thumb": 75, "card": 80, "large": 82}


def make_variants(image_bytes: bytes) -> dict[str, bytes]:
    try:
        with Image.open(BytesIO(image_bytes)) as opened:
            if opened.width * opened.height > MAX_PIXELS:
                raise InvalidImageError("La imagen es demasiado grande. Usa una foto de menos de 60 megapíxeles.")
            image = ImageOps.exif_transpose(opened)
            image.load()
    except InvalidImageError:
        raise
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError) as exc:
        raise InvalidImageError("No se pudo leer la imagen. Prueba con otra foto (JPEG, PNG o WebP).") from exc

    # WebP guarda transparencia: un logo PNG con fondo transparente sigue igual.
    mode = "RGBA" if image.mode in ("RGBA", "LA", "P") and _has_alpha(image) else "RGB"
    image = image.convert(mode)

    large = image.copy()
    large.thumbnail((LARGE_MAX, LARGE_MAX), Image.Resampling.LANCZOS)
    card = image.copy()
    card.thumbnail((CARD_MAX, CARD_MAX), Image.Resampling.LANCZOS)
    thumb = ImageOps.fit(image, (THUMB_SIZE, THUMB_SIZE), Image.Resampling.LANCZOS)
    return {name: _webp(img, _QUALITY[name]) for name, img in (("thumb", thumb), ("card", card), ("large", large))}


def _has_alpha(image: Image.Image) -> bool:
    if image.mode == "P":
        return "transparency" in image.info
    return True


def _webp(image: Image.Image, quality: int) -> bytes:
    out = BytesIO()
    image.save(out, format="WEBP", quality=quality, method=4)
    return out.getvalue()
