"""Lista las tomas de Higgsfield de cada rubro (verticals.json), listas para generar.

    python3 apps/web/promo/higgsfield_shots.py              # tabla: que falta y donde va cada archivo
    python3 apps/web/promo/higgsfield_shots.py --json       # los pedidos completos (modelo, parametros, prompt)
    python3 apps/web/promo/higgsfield_shots.py farmacia     # solo un rubro

Cada toma se genera con el conector completo de Higgsfield (o en higgsfield.ai) usando
exactamente el modelo, los parametros y el prompt que salen aqui, y el MP4 se guarda con
el nombre indicado en promo/output/rubros/<rubro>/. Despues: assemble.py <rubro>.

Orden sugerido para cuidar los creditos: primero el hook de cada rubro (es lo que frena
el scroll), despues los payoff. Si una toma sale mal, se repite solo esa.
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = json.loads((HERE / "verticals.json").read_text(encoding="utf-8"))
DEFAULTS = DATA["_shot_defaults"]
ORDER = ["hook", "payoff"]


def shots(only: str | None):
    for key in ORDER:
        for name, vertical in DATA["verticals"].items():
            if only and name != only:
                continue
            shot = vertical["shots"][key]
            target = HERE / "output" / "rubros" / name / f"{name}-{key}.mp4"
            yield {
                "id": f"{name}-{key}",
                "vertical": vertical["label"],
                "model": shot.get("model", DEFAULTS["model"]),
                "params": {
                    "aspect_ratio": DEFAULTS["aspect_ratio"],
                    "duration": shot.get("duration", DEFAULTS["duration"]),
                    "resolution": DEFAULTS["resolution"],
                    "generate_audio": DEFAULTS["generate_audio"],
                },
                "prompt": f"{shot['prompt']} {DEFAULTS['style']}",
                "caption": shot["caption"][1].replace("<br>", " ").replace("<em>", "").replace("</em>", ""),
                "file": str(target.relative_to(HERE.parent)),
                "done": target.exists(),
            }


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    items = list(shots(args[0] if args else None))
    if "--json" in sys.argv:
        print(json.dumps(items, ensure_ascii=False, indent=2))
        return
    for item in items:
        mark = "listo " if item["done"] else "falta "
        print(f"{mark} {item['id']:<22} {item['params']['duration']} s  {item['file']}")
        print(f"        texto: {item['caption']}")
    pending = sum(not i["done"] for i in items)
    print(f"\n{pending} de {len(items)} tomas por generar")


if __name__ == "__main__":
    main()
