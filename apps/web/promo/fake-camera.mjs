// Arma la "camara" falsa del video de escaneo: una etiqueta con el QR de un producto que
// se acerca, como cuando apuntas el celular. Chromium la reproduce en bucle con
// --use-file-for-fake-video-capture (ver record-extra.mjs).
//
//   node promo/fake-camera.mjs <codigo> "<nombre>" "<precio>" <salida.y4m>
import { chromium } from "@playwright/test";
import { spawnSync } from "node:child_process";
import QRCode from "qrcode";

const [code, name, price, out] = process.argv.slice(2);
if (!out) throw new Error('Uso: node promo/fake-camera.mjs <codigo> "<nombre>" "<precio>" <salida.y4m>');
const qr = await QRCode.toString(code, { type: "svg", errorCorrectionLevel: "M", margin: 1, width: 300 });
const html = `<html><body style="margin:0;width:1280px;height:960px;display:flex;align-items:center;justify-content:center;
  background:radial-gradient(circle at 40% 35%,#c99a66,#7a5532 75%)">
  <div style="background:#fff;border-radius:14px;padding:26px 30px;display:flex;gap:26px;align-items:center;box-shadow:0 18px 40px rgba(0,0,0,.35);transform:rotate(-3deg)">
    <div style="width:300px;height:300px">${qr}</div>
    <div style="font-family:Arial,sans-serif;color:#111;width:300px">
      <div style="font-size:38px;font-weight:700;line-height:1.1">${name}</div>
      <div style="font-size:54px;font-weight:900;margin-top:18px">${price}</div>
      <div style="font-size:24px;margin-top:12px;color:#555;font-family:monospace">${code}</div>
    </div>
  </div></body></html>`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
await page.setContent(html);
const png = out.replace(/\.y4m$/, ".png");
await page.screenshot({ path: png });
await browser.close();

// ffmpeg completo (imageio-ffmpeg): desenfocada 1,6 s (enfocando) y luego un acercamiento lento.
const ff = spawnSync("python3", ["-c", "import imageio_ffmpeg as i; print(i.get_ffmpeg_exe())"]).stdout.toString().trim();
const r = spawnSync(ff, ["-y", "-loglevel", "error", "-loop", "1", "-i", png, "-t", "6",
  "-vf", "zoompan=z='min(1.0+on*0.012,1.9)':x='iw/2-(iw/zoom/2)+sin(on/9)*6':y='ih/2-(ih/zoom/2)+cos(on/11)*5':d=1:s=640x480:fps=30,gblur=sigma=16:enable='lt(t,1.6)',format=yuv420p",
  "-f", "yuv4mpegpipe", out], { stdio: "inherit" });
if (r.status !== 0) throw new Error("ffmpeg fallo");
console.log(out);
