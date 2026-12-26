import json
from pathlib import Path

from src.main import app


def main() -> None:
    output_path = Path(__file__).resolve().parents[1] / "openapi.json"
    # LF también en Windows: el CI compara el archivo con lo que genera el código.
    text = json.dumps(app.openapi(), indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    output_path.write_text(text, encoding="utf-8", newline="\n")
    print(f"Exported OpenAPI schema to {output_path}")


if __name__ == "__main__":
    main()
