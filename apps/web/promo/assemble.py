"""Arma el video final de un rubro: toma de Higgsfield -> la app real -> toma de cierre -> llamado.

    python3 apps/web/promo/assemble.py <rubro> [carpeta]

La carpeta (por defecto promo/output/rubros/<rubro>) debe tener:
  - tiendamiga-<rubro>-app-9x16.webm   grabado con record-vertical.mjs
  - <rubro>-hook.mp4, <rubro>-payoff.mp4   las tomas de Higgsfield (si faltan, se usa un
    marcador con la escena descrita, para revisar el armado antes de gastar creditos)

Sale tiendamiga-<rubro>-9x16.mp4 (1080x1920, H.264, 30 fps, sin audio: la musica se pone
en TikTok o CapCut). Necesita un ffmpeg completo: `pip install imageio-ffmpeg` o el del
sistema (el de Playwright no lee MP4).
"""

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WEB = HERE.parent
FADE = 0.4
HOOK_SECONDS = 4.5
PAYOFF_SECONDS = 4.0
OUTRO_SECONDS = 3.5


def ffmpeg_exe() -> str:
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        found = shutil.which("ffmpeg")
        if not found:
            raise SystemExit("Falta ffmpeg: pip install imageio-ffmpeg")
        return found


def duration(ffmpeg: str, path: Path) -> float:
    probe = subprocess.run([ffmpeg, "-i", str(path)], capture_output=True, text=True).stderr
    h, m, s = re.search(r"Duration: (\d+):(\d+):([\d.]+)", probe).groups()
    return int(h) * 3600 + int(m) * 60 + float(s)


def main() -> None:
    name = sys.argv[1]
    folder = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "output" / "rubros" / name
    json.loads((HERE / "verticals.json").read_text(encoding="utf-8"))["verticals"][name]  # el rubro existe
    ffmpeg = ffmpeg_exe()
    cards = folder / "cards"
    cards.mkdir(parents=True, exist_ok=True)
    subprocess.run(["node", str(HERE / "render-cards.mjs"), name, str(cards)], cwd=WEB, check=True)

    app = folder / f"tiendamiga-{name}-app-9x16.webm"
    if not app.exists():
        raise SystemExit(f"Falta {app}: PROMO_PROFILE={name} node promo/record-vertical.mjs {folder}")

    inputs: list[str] = []
    placeholders = []

    def shot_input(key: str, seconds: float) -> float:
        clip = folder / f"{name}-{key}.mp4"
        if clip.exists():
            length = min(seconds, duration(ffmpeg, clip))
            inputs.extend(["-t", f"{length}", "-i", str(clip)])
        else:
            placeholders.append(key)
            length = seconds
            inputs.extend(["-loop", "1", "-framerate", "30", "-t", f"{length}", "-i", str(cards / f"{name}-placeholder-{key}.png")])
        inputs.extend(["-loop", "1", "-framerate", "30", "-t", f"{length}", "-i", str(cards / f"{name}-{key}.png")])
        return length

    hook = shot_input("hook", HOOK_SECONDS)  # entradas 0 y 1
    app_len = duration(ffmpeg, app)
    inputs.extend(["-i", str(app)])  # 2
    payoff = shot_input("payoff", PAYOFF_SECONDS)  # 3 y 4
    inputs.extend(["-loop", "1", "-framerate", "30", "-t", f"{OUTRO_SECONDS}", "-i", str(cards / f"{name}-outro.png")])  # 5

    cover = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,format=yuv420p"
    # La toma ocupa toda la pantalla (se recorta a 9:16); su texto entra y sale con un fundido,
    # antes de la transicion, para no cruzarse con el texto de la app.
    graph = ";".join(
        [
            f"[0:v]{cover},setpts=PTS-STARTPTS[h0]",
            f"[1:v]format=rgba,fade=in:st=0.25:d=0.45:alpha=1,fade=out:st={hook - FADE - 0.3:.3f}:d=0.3:alpha=1[h1]",
            "[h0][h1]overlay=0:0:shortest=1,format=yuv420p[h]",
            "[2:v]fps=30,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[a]",
            f"[3:v]{cover},setpts=PTS-STARTPTS[p0]",
            f"[4:v]format=rgba,fade=in:st=0.25:d=0.45:alpha=1,fade=out:st={payoff - FADE - 0.3:.3f}:d=0.3:alpha=1[p1]",
            "[p0][p1]overlay=0:0:shortest=1,format=yuv420p[p]",
            "[5:v]fps=30,setsar=1,format=yuv420p[o]",
            f"[h][a]xfade=transition=fade:duration={FADE}:offset={hook - FADE:.3f}[x1]",
            f"[x1][p]xfade=transition=fade:duration={FADE}:offset={hook + app_len - 2 * FADE:.3f}[x2]",
            f"[x2][o]xfade=transition=fade:duration={FADE}:offset={hook + app_len + payoff - 3 * FADE:.3f}[v]",
        ]
    )
    video = folder / f"tiendamiga-{name}-9x16.mp4"
    subprocess.run(
        [ffmpeg, "-y", "-loglevel", "error", *inputs, "-filter_complex", graph, "-map", "[v]", "-an",
         "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", "30",
         "-movflags", "+faststart", str(video)],
        check=True,
    )
    total = hook + app_len + payoff + OUTRO_SECONDS - 3 * FADE
    note = f" (marcador en: {', '.join(placeholders)})" if placeholders else ""
    print(f"{video} · {total:.1f} s{note}")


if __name__ == "__main__":
    main()
