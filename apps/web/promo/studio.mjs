// Estudio de grabacion compartido por los videos 9:16 (1080x1920) de Tu Tiendamiga.
//
// La app corre dentro de un celular dibujado sobre un fondo de marca, con textos
// arriba (lejos de los botones de TikTok). Los cuadros salen del screencast de
// Chromium y se codifican a WebM con el ffmpeg que trae Playwright.

import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const BASE = process.env.PROMO_BASE ?? "http://localhost:3010";
const here = new URL(".", import.meta.url);
// PROMO_PROFILE=farmacia usa la tienda demo de ese rubro (verticals.json).
export const profile = process.env.PROMO_PROFILE || null;
export const account = JSON.parse(readFileSync(new URL(profile ? `demo-account-${profile}.local.json` : "demo-account.local.json", here), "utf8"));

const font = (file) => readFileSync(new URL(`../src/fonts/${file}`, here)).toString("base64");
const logo = readFileSync(new URL("../public/favicon.svg", here), "utf8").replace(/<!--.*?-->/g, "");

// Pantalla del celular: la app se ve a 375 px de ancho, como en un telefono real.
const SCREEN_W = 375;
const SCREEN_H = 780;
const SCALE = 0.66;

export const STAGE = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<style>
@font-face{font-family:"Archivo Black";src:url(data:font/woff2;base64,${font("archivo-black-latin-400.woff2")}) format("woff2");}
@font-face{font-family:Inter;src:url(data:font/woff2;base64,${font("inter-latin-wght.woff2")}) format("woff2");font-weight:100 900;}
@font-face{font-family:"JetBrains Mono";src:url(data:font/woff2;base64,${font("jetbrains-mono-latin-wght.woff2")}) format("woff2");font-weight:100 900;}
:root{--ink:#111;--cobalt:#1F3BFF;--sun:#FFE14D;--accent:#FF4A1C;--paper:#F5F3EE;}
*{box-sizing:border-box;margin:0}
html,body{width:405px;height:720px;overflow:hidden;background:var(--cobalt);font-family:Inter,sans-serif;color:#fff}
body{background-image:radial-gradient(rgba(255,255,255,.13) 1.2px,transparent 1.3px);background-size:14px 14px}
#caption{position:absolute;left:0;right:0;top:34px;display:flex;flex-direction:column;align-items:center;gap:9px;padding:0 22px;text-align:center}
#tag{font:700 10px "JetBrains Mono";letter-spacing:.14em;text-transform:uppercase;color:var(--ink);background:var(--sun);border:2px solid var(--ink);border-radius:999px;padding:4px 11px}
#title{font:23px/1.08 "Archivo Black";text-transform:uppercase;letter-spacing:.01em;text-shadow:3px 3px 0 var(--ink)}
#sub{font:500 13px/1.35 Inter;color:rgba(255,255,255,.88);max-width:330px}
.swap{animation:pop .42s cubic-bezier(.2,1.4,.4,1) both}
@keyframes pop{from{opacity:0;transform:translateY(10px) scale(.96)}to{opacity:1;transform:none}}
#phone{position:absolute;left:50%;top:156px;transform:translateX(-50%) rotate(0deg);width:${SCREEN_W * SCALE + 16}px;height:${SCREEN_H * SCALE + 16}px;
  background:var(--ink);border-radius:36px;padding:8px;box-shadow:8px 10px 0 rgba(0,0,0,.28),0 0 0 2px rgba(255,255,255,.12) inset}
#screen{width:${SCREEN_W * SCALE}px;height:${SCREEN_H * SCALE}px;border-radius:29px;overflow:clip;position:relative;background:#f7f8fa}
#app{width:${SCREEN_W}px;height:${SCREEN_H}px;border:0;transform:scale(${SCALE});transform-origin:0 0;transition:opacity .28s}
#notch{position:absolute;top:7px;left:50%;transform:translateX(-50%);width:74px;height:20px;border-radius:12px;background:var(--ink);z-index:3}
#finger{position:absolute;left:0;top:0;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;background:rgba(255,255,255,.55);
  border:2.5px solid var(--ink);box-shadow:0 3px 10px rgba(0,0,0,.25);z-index:20;opacity:0;transition:opacity .25s,transform .12s;pointer-events:none}
#finger.down{transform:scale(.78)}
.ripple{position:absolute;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:3px solid var(--sun);z-index:19;pointer-events:none;animation:rip .55s ease-out forwards}
@keyframes rip{from{opacity:1;transform:scale(.6)}to{opacity:0;transform:scale(2.6)}}
#card{position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 30px;
  background:var(--cobalt);background-image:radial-gradient(rgba(255,255,255,.13) 1.2px,transparent 1.3px);background-size:14px 14px;transition:opacity .35s}
#card.hidden{opacity:0;pointer-events:none}
.logo{width:74px;height:74px;filter:drop-shadow(4px 4px 0 var(--ink))}
.brand{font:13px "Archivo Black";letter-spacing:.04em;margin-top:10px}
.brand small{display:block;font:700 9px "JetBrains Mono";letter-spacing:.18em;opacity:.8}
.big{font:38px/1.02 "Archivo Black";text-transform:uppercase;text-shadow:4px 4px 0 var(--ink)}
.big em{font-style:normal;color:var(--sun)}
.lead{font:500 16px/1.4 Inter;margin-top:16px;color:rgba(255,255,255,.92)}
.cta{margin-top:26px;font:17px "Archivo Black";text-transform:uppercase;color:var(--ink);background:var(--sun);border:3px solid var(--ink);border-radius:999px;padding:15px 26px;box-shadow:5px 5px 0 var(--ink);transform:rotate(-2deg)}
.fine{margin-top:14px;font:600 12px Inter;opacity:.85}
.url{margin-top:22px;font:700 14px "JetBrains Mono";letter-spacing:.04em;background:var(--ink);padding:7px 14px;border-radius:8px}
.stamp{position:absolute;top:96px;right:34px;width:84px;height:84px;border-radius:50%;background:var(--accent);border:3px solid var(--ink);display:flex;align-items:center;justify-content:center;
  font:13px/1.05 "Archivo Black";text-transform:uppercase;color:#fff;transform:rotate(12deg);box-shadow:4px 4px 0 var(--ink)}
.in1{animation:pop .5s .05s cubic-bezier(.2,1.4,.4,1) both}.in2{animation:pop .5s .35s cubic-bezier(.2,1.4,.4,1) both}.in3{animation:pop .5s .7s cubic-bezier(.2,1.4,.4,1) both}.in4{animation:pop .5s 1s cubic-bezier(.2,1.4,.4,1) both}
.kicker{font:700 12px "JetBrains Mono";letter-spacing:.2em;text-transform:uppercase;color:var(--ink);background:var(--sun);border:2.5px solid var(--ink);border-radius:999px;padding:6px 14px;margin-bottom:18px}
.num{font:86px/1 "Archivo Black";color:var(--sun);text-shadow:5px 5px 0 var(--ink);margin-bottom:6px}
.chips{display:flex;flex-wrap:wrap;justify-content:center;gap:7px;margin-top:20px;max-width:330px}
.chips span{font:700 11.5px Inter;color:var(--ink);background:#fff;border:2px solid var(--ink);border-radius:999px;padding:5px 11px;box-shadow:2px 2px 0 var(--ink)}
#step{position:absolute;right:18px;bottom:14px;font:700 9px "JetBrains Mono";letter-spacing:.16em;color:rgba(255,255,255,.7)}
</style></head><body>
<div id="caption"><div id="tag"></div><div id="title"></div><div id="sub"></div></div>
<div id="phone"><div id="notch"></div><div id="screen"><iframe id="app" src="about:blank"></iframe></div></div>
<div id="finger"></div>
<div id="card" class="hidden"></div><div id="step"></div>
<script>
window.promo = {
  caption(tag, title, sub) {
    const c = document.getElementById("caption");
    c.classList.remove("swap"); void c.offsetWidth;
    document.getElementById("tag").textContent = tag;
    document.getElementById("tag").style.display = tag ? "" : "none";
    document.getElementById("title").innerHTML = title;
    document.getElementById("sub").textContent = sub || "";
    c.classList.add("swap");
  },
  finger(x, y, visible) {
    const f = document.getElementById("finger");
    f.style.left = x + "px"; f.style.top = y + "px"; f.style.opacity = visible ? 1 : 0;
  },
  fingerTransition(ms) { document.getElementById("finger").style.transition = "opacity .25s, transform .12s, left " + ms + "ms cubic-bezier(.45,0,.2,1), top " + ms + "ms cubic-bezier(.45,0,.2,1)"; },
  press(x, y) {
    const f = document.getElementById("finger");
    f.classList.add("down"); setTimeout(() => f.classList.remove("down"), 160);
    const r = document.createElement("div"); r.className = "ripple"; r.style.left = x + "px"; r.style.top = y + "px";
    document.body.appendChild(r); setTimeout(() => r.remove(), 700);
  },
  card(html) { const c = document.getElementById("card"); c.innerHTML = html; c.classList.remove("hidden"); },
  hideCard() { document.getElementById("card").classList.add("hidden"); },
  fade(on) { document.getElementById("app").style.opacity = on ? 1 : 0; },
  step(t) { document.getElementById("step").textContent = t; },
  logo: ${JSON.stringify(logo)},
};
</script></body></html>`;


const ffmpegPath = () => {
  const root = join(homedir(), ".cache/ms-playwright");
  return join(root, readdirSync(root).find((d) => d.startsWith("ffmpeg-")), "ffmpeg-linux");
};

// Entra una vez y devuelve las cookies, para no grabar el login.
export async function login(browser) {
  const ctx = await browser.newContext({ viewport: { width: SCREEN_W, height: SCREEN_H }, locale: "es-BO", timezoneId: "America/La_Paz" });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/login`);
  await p.getByLabel("Correo electrónico").fill(account.email);
  await p.getByLabel("Contraseña", { exact: true }).fill(account.password);
  await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForURL("**/dashboard");
  const state = await ctx.storageState();
  await ctx.close();
  return state;
}

export async function launch(extraArgs = []) {
  // Sin esta opcion el screencast entrega cuadros a tamaño CSS (405x720), no 1080x1920.
  // extraArgs: por ejemplo una camara falsa que muestra un QR (record-extra.mjs).
  return chromium.launch({ args: [`--force-device-scale-factor=${1080 / 405}`, "--lang=es-419", ...extraArgs] });
}

// Abre un escenario nuevo; `out` recibe el video, las capturas clave y los cuadros.
export async function openStudio(browser, storageState, out, name, { permissions = [] } = {}) {
  const framesDir = join(out, `frames-${name}`);
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: 405, height: 720 },
    deviceScaleFactor: 1080 / 405,
    locale: "es-BO",
    timezoneId: "America/La_Paz",
    storageState,
    serviceWorkers: "block",
    permissions,
  });
  await context.route(`${BASE}/__promo/stage`, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: STAGE }));
  const page = await context.newPage();
  await page.goto(`${BASE}/__promo/stage`);
  const app = page.frameLocator("#app");
  const wait = (ms) => page.waitForTimeout(ms);

  const cdp = await context.newCDPSession(page);
  const frames = [];
  let recording = false;
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    if (recording) {
      const file = join(framesDir, `${String(frames.length).padStart(5, "0")}.jpg`);
      writeFileSync(file, Buffer.from(data, "base64"));
      frames.push({ file, t: metadata.timestamp });
    }
    await cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });

  let fingerAt = { x: 202, y: 600 };
  let fingerShown = false;
  const shots = [];
  let started = 0;

  const s = {
    page,
    context,
    app,
    wait,
    frame: () => page.frames().find((f) => f.parentFrame() && f.url() !== "about:blank"),

    async loadApp(path, { ready } = {}) {
      await page.evaluate(() => promo.fade(false));
      await wait(280);
      await page.evaluate((src) => (document.getElementById("app").src = src), `${BASE}${path}`);
      await page.waitForFunction(() => {
        const doc = document.getElementById("app").contentDocument;
        return doc && doc.readyState === "complete" && doc.body && doc.body.innerText.trim().length > 40;
      }, null, { timeout: 30_000 });
      if (ready) await ready.waitFor({ timeout: 20_000 });
      await wait(700);
      await page.evaluate(() => promo.fade(true));
      await wait(300);
    },

    caption: (tag, title, sub) => page.evaluate(([a, b, c]) => promo.caption(a, b, c), [tag, title, sub]),
    step: (text) => page.evaluate((t) => promo.step(t), text),
    card: (html) => page.evaluate((h) => promo.card(h.replaceAll("{{LOGO}}", `data:image/svg+xml;utf8,${encodeURIComponent(promo.logo)}`)), html),
    hideCard: () => page.evaluate(() => promo.hideCard()),

    async tap(locator, { pause = 380 } = {}) {
      await locator.waitFor({ state: "visible", timeout: 20_000 });
      await locator.scrollIntoViewIfNeeded();
      await wait(120);
      const box = await locator.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const distance = Math.hypot(x - fingerAt.x, y - fingerAt.y);
      const travel = fingerShown ? Math.min(650, 260 + distance * 1.2) : 0;
      await page.evaluate((ms) => promo.fingerTransition(ms), travel);
      await page.evaluate(([px, py]) => promo.finger(px, py, true), [x, y]);
      fingerShown = true;
      fingerAt = { x, y };
      await wait(travel + 140);
      await page.evaluate(([px, py]) => promo.press(px, py), [x, y]);
      await locator.click();
      await wait(pause);
    },

    async hideFinger() {
      fingerShown = false;
      await page.evaluate(([x, y]) => promo.finger(x, y, false), [fingerAt.x, fingerAt.y]);
    },

    async type(locator, text, { clear = false } = {}) {
      await s.tap(locator, { pause: 150 });
      if (clear) { await locator.fill(""); await wait(120); }
      for (const ch of text) {
        if (/^[\x21-\x7e]$/.test(ch)) await locator.press(ch);
        else await locator.pressSequentially(ch);
        await wait(85);
      }
    },

    // Desplazamiento suave dentro de la app (la pagina o el elemento con scroll).
    async scroll(dy, { ms = 900 } = {}) {
      await s.frame().evaluate(([d]) => {
        // El contenedor con scroll bajo el centro de la pantalla (pagina, hoja o modal).
        let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        while (el && el !== document.body) {
          const oy = getComputedStyle(el).overflowY;
          if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 10) break;
          el = el.parentElement;
        }
        if (!el || el === document.body) el = document.scrollingElement;
        el.scrollBy({ top: d, behavior: "smooth" });
      }, [dy]);
      await wait(ms);
    },

    async shot(label) {
      const path = join(out, `key-${name}-${String(shots.length + 1).padStart(2, "0")}-${label}.png`);
      await page.screenshot({ path });
      shots.push(path);
    },

    async start() {
      await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1080, maxHeight: 1920, everyNthFrame: 1 });
      recording = true;
      started = Date.now();
    },

    // Detiene la captura y codifica a 30 fps constantes.
    async finish(videoName) {
      recording = false;
      await cdp.send("Page.stopScreencast");
      const seconds = (Date.now() - started) / 1000;
      await context.close();
      const FPS = 30;
      const t0 = frames[0].t;
      const total = Math.ceil((frames.at(-1).t - t0 + 0.5) * FPS);
      const videoPath = join(out, videoName);
      const ff = spawn(ffmpegPath(), [
        "-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "pipe:0",
        "-c:v", "libvpx", "-b:v", "10M", "-crf", "4", "-qmin", "0", "-qmax", "24", "-deadline", "good", "-cpu-used", "1", "-auto-alt-ref", "0",
        "-pix_fmt", "yuv420p", videoPath,
      ], { stdio: ["pipe", "ignore", "inherit"] });
      let cursor = 0;
      for (let i = 0; i < total; i++) {
        const t = t0 + i / FPS;
        while (cursor + 1 < frames.length && frames[cursor + 1].t <= t) cursor++;
        if (!ff.stdin.write(readFileSync(frames[cursor].file))) await new Promise((r) => ff.stdin.once("drain", r));
      }
      ff.stdin.end();
      await new Promise((resolve, reject) => ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`)))));
      // En discos NTFS el borrado a veces falla: los cuadros sobrantes no importan.
      try { rmSync(framesDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
      return { video: videoPath, seconds: Number(seconds.toFixed(1)), keyShots: shots };
    },
  };
  await s.caption("", "", "");
  return s;
}

// Tarjeta de cierre con la invitacion a probar.
export const OUTRO = `<img class="logo in1" src="{{LOGO}}">
  <div class="brand in1"><small>tu</small>TIENDAMIGA</div>
  <div class="big in2" style="font-size:31px;margin-top:22px">Inventario,<br>ventas y caja<br>en <em>tu celular</em></div>
  <div class="cta in3">Prueba gratis 30 días</div>
  <div class="fine in3">Sin tarjeta de crédito</div>
  <div class="url in4">tutiendamiga.digital</div>`;
