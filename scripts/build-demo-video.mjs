import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const extDir = path.join(repoRoot, "panidone-extension");
const fixturePath = path.join(repoRoot, "tests", "smoke-form.html");
const outDir = path.join(repoRoot, "out");

function findExecutable(candidates, name) {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  try {
    const found = execFileSync("where.exe", [name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split(/\r?\n/)[0]
      .trim();
    if (found && fs.existsSync(found)) return found;
  } catch (_err) {
    // Not on PATH.
  }
  throw new Error(`Could not locate ${name}.`);
}

function findFfmpeg() {
  const localApp = process.env.LOCALAPPDATA || "";
  const wingetFfmpeg = path.join(
    localApp,
    "Microsoft",
    "WinGet",
    "Packages",
    "Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe",
    "ffmpeg-9.1-full_build",
    "bin",
    "ffmpeg.exe"
  );
  return findExecutable([process.env.FFMPEG_PATH, wingetFfmpeg], "ffmpeg");
}

function findEdge() {
  return findExecutable(
    [
      process.env.PANIDONE_BROWSER_PATH,
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    ],
    "msedge"
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArgs(argv) {
  const opts = { rough: "", only15: false, only45: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--rough" && argv[i + 1]) {
      opts.rough = path.resolve(argv[i + 1]);
      i += 1;
    } else if (argv[i] === "--15s") {
      opts.only15 = true;
    } else if (argv[i] === "--45s") {
      opts.only45 = true;
    }
  }
  return opts;
}

/**
 * Generates a warm procedural ambient lo-fi synth pad + subtle UI chimes WAV (44.1kHz stereo).
 */
function synthesizeAmbientWav(outputPath, durationSec, chimeTimesSec = []) {
  const sampleRate = 44100;
  const numSamples = Math.floor(sampleRate * durationSec);
  const numChannels = 2;
  const dataBytes = numSamples * numChannels * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  // RIFF/WAVE header
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * 2, 28);
  buf.writeUInt16LE(numChannels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);

  // Warm Fmaj7 -> Em7 -> Dm7 -> Cmaj7 progression
  const chords = [
    [174.61, 220.0, 261.63, 329.63],
    [164.81, 196.0, 246.94, 293.66],
    [146.83, 174.61, 220.0, 261.63],
    [130.81, 164.81, 196.0, 246.94],
  ];

  const chimeConfigs = chimeTimesSec.map((t, idx) => ({
    start: t,
    freqs: idx % 2 === 0 ? [523.25, 659.25] : [659.25, 783.99],
  }));

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const chordIdx = Math.floor(t / 4) % chords.length;
    const chordLocalT = t % 4;
    const chordEnv = Math.sin(Math.min(1, chordLocalT / 0.45) * (Math.PI / 2)) *
      Math.sin(Math.min(1, (4 - chordLocalT) / 0.55) * (Math.PI / 2));

    const fadeIn = Math.min(1, t / 1.2);
    const fadeOut = Math.min(1, Math.max(0, (durationSec - t) / 1.5));

    // Soft ducking during chime/callout moments
    let duck = 1.0;
    for (const c of chimeConfigs) {
      const dt = t - c.start;
      if (dt >= 0 && dt < 0.9) {
        duck = Math.min(duck, 0.55 + 0.45 * (dt / 0.9));
      }
    }

    const chord = chords[chordIdx];
    let padL = 0;
    let padR = 0;
    for (let n = 0; n < chord.length; n += 1) {
      const f = chord[n];
      const wobble = 1 + 0.0018 * Math.sin(2 * Math.PI * 0.35 * t + n);
      const val = Math.sin(2 * Math.PI * f * wobble * t) + 0.18 * Math.sin(4 * Math.PI * f * t);
      padL += val * (n % 2 === 0 ? 0.3 : 0.2);
      padR += val * (n % 2 === 0 ? 0.2 : 0.3);
    }

    // Subtle soft lo-fi pulse every 0.5s
    const beatT = t % 0.5;
    const pulse = Math.exp(-beatT * 28) * 0.025;

    let chime = 0;
    for (const c of chimeConfigs) {
      const dt = t - c.start;
      if (dt >= 0 && dt < 0.65) {
        const env = Math.sin(Math.min(1, dt / 0.015) * (Math.PI / 2)) * Math.exp(-dt * 7.5);
        const f1 = Math.sin(2 * Math.PI * c.freqs[0] * dt);
        const f2 = dt > 0.07 ? Math.sin(2 * Math.PI * c.freqs[1] * (dt - 0.07)) : 0;
        chime += (f1 * 0.6 + f2 * 0.5) * env * 0.14;
      }
    }

    const amp = 0.085 * fadeIn * fadeOut * chordEnv * duck;
    const sampleL = Math.max(-0.95, Math.min(0.95, padL * amp + pulse + chime));
    const sampleR = Math.max(-0.95, Math.min(0.95, padR * amp + pulse + chime));

    const offset = 44 + i * 4;
    buf.writeInt16LE(Math.round(sampleL * 32767), offset);
    buf.writeInt16LE(Math.round(sampleR * 32767), offset + 2);
  }

  fs.writeFileSync(outputPath, buf);
}

function buildTitleCardHtml() {
  return `<!doctype html><html><head><meta charset="UTF-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 1920px; height: 1080px; background: #F6F3EC; color: #182026; display: flex; flex-direction: column; align-items: center; justify-content: center; font-family: "Segoe UI", system-ui, sans-serif; }
    .pill { display: inline-flex; align-items: center; gap: 12px; padding: 12px 26px; border-radius: 999px; background: #FCFBF8; border: 2px solid #D95D39; font-size: 22px; font-weight: 700; margin-bottom: 34px; box-shadow: 0 12px 30px rgba(24,32,38,0.08); }
    .dot { width: 12px; height: 12px; border-radius: 999px; background: #D95D39; }
    h1 { font-family: Georgia, serif; font-size: 112px; font-weight: 700; letter-spacing: -0.02em; margin-bottom: 16px; }
    .sub { font-size: 38px; font-weight: 600; color: #52606D; margin-bottom: 36px; }
    .cap { padding: 16px 34px; border-radius: 16px; background: #FCFBF8; border: 2px solid #DDD5C7; font-size: 30px; font-weight: 700; color: #D95D39; box-shadow: 0 16px 40px rgba(24,32,38,0.08); }
  </style></head><body>
    <div class="pill"><span class="dot"></span>Resolution 05 · Stop Procrastinating</div>
    <h1>PaniDone</h1>
    <div class="sub">Voice-to-Action Life-Admin Agent</div>
    <div class="cap">"Boring forms ki bye, voice-first approval ki hi"</div>
  </body></html>`;
}

function buildOutroCardHtml() {
  return `<!doctype html><html><head><meta charset="UTF-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 1920px; height: 1080px; background: #F6F3EC; color: #182026; display: flex; flex-direction: column; align-items: center; justify-content: center; font-family: "Segoe UI", system-ui, sans-serif; }
    .mark { width: 88px; height: 88px; border-radius: 22px; background: #FCFBF8; border: 3px solid #D95D39; display: flex; align-items: center; justify-content: center; margin-bottom: 26px; box-shadow: 0 16px 38px rgba(24,32,38,0.1); }
    .mark-inner { width: 34px; height: 34px; border-radius: 999px; background: #2A7B6F; }
    h1 { font-family: Georgia, serif; font-size: 96px; font-weight: 700; margin-bottom: 12px; }
    .sub { font-size: 32px; color: #52606D; font-weight: 600; margin-bottom: 34px; }
    .stack { display: flex; gap: 18px; margin-bottom: 28px; }
    .pill { padding: 14px 28px; border-radius: 999px; font-size: 24px; font-weight: 700; border: 2px solid; }
    .p1 { color: #D95D39; border-color: #D95D39; background: rgba(217,93,57,0.1); }
    .p2 { color: #754E00; border-color: #E09F1F; background: rgba(224,159,31,0.14); }
    .p3 { color: #2A7B6F; border-color: #2A7B6F; background: rgba(42,123,111,0.12); }
    .priv { padding: 12px 26px; border-radius: 12px; background: #FCFBF8; border: 2px solid #2A7B6F; color: #2A7B6F; font-family: ui-monospace, Consolas, monospace; font-size: 21px; font-weight: 700; margin-bottom: 24px; }
    .repo { font-family: ui-monospace, Consolas, monospace; font-size: 23px; color: #182026; font-weight: 600; }
  </style></head><body>
    <div class="mark"><div class="mark-inner"></div></div>
    <h1>PaniDone</h1>
    <div class="sub">Human-in-the-Loop Voice Form Companion (MV3)</div>
    <div class="stack">
      <div class="pill p1">sarvam-105b</div>
      <div class="pill p2">saaras</div>
      <div class="pill p3">bulbul</div>
    </div>
    <div class="priv">BYOK chrome.storage.local • Zero Auto-Submit • Sensitive IDs Excluded</div>
    <div class="repo">https://github.com/tejochennupati/panidone.git</div>
  </body></html>`;
}

function buildStageWrapperHtml(screenshotBase64, badgeTitle, captionText, accentHex) {
  return `<!doctype html><html><head><meta charset="UTF-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 1920px; height: 1080px; background: #F6F3EC; color: #182026; font-family: "Segoe UI", system-ui, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: space-between; padding: 34px 72px 36px; }
    .top { width: 100%; display: flex; align-items: center; justify-content: space-between; }
    .brand { font-family: Georgia, serif; font-size: 32px; font-weight: 700; color: #182026; display: flex; align-items: center; gap: 12px; }
    .dot { width: 14px; height: 14px; border-radius: 999px; background: #D95D39; }
    .badge { padding: 10px 22px; border-radius: 999px; background: #FCFBF8; border: 2.5px solid ${accentHex}; color: ${accentHex}; font-size: 22px; font-weight: 700; box-shadow: 0 8px 20px rgba(24,32,38,0.08); }
    .frame { width: 1680px; height: 860px; border-radius: 22px; overflow: hidden; border: 2.5px solid #DDD5C7; background: #FCFBF8; box-shadow: 0 28px 70px rgba(24,32,38,0.14); display: flex; align-items: center; justify-content: center; }
    .frame img { width: 100%; height: 100%; object-fit: contain; background: #F6F3EC; }
    .caption { padding: 10px 26px; border-radius: 999px; background: #182026; color: #FCFBF8; font-size: 22px; font-weight: 600; }
  </style></head><body>
    <div class="top">
      <div class="brand"><span class="dot"></span>PaniDone · Resolution 05</div>
      <div class="badge">${badgeTitle}</div>
    </div>
    <div class="frame"><img src="data:image/png;base64,${screenshotBase64}" /></div>
    <div class="caption">${captionText}</div>
  </body></html>`;
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }
  async connect() {
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || "Eval failed");
    return res.result?.value;
  }
  close() {
    try { this.ws.close(); } catch (_err) {}
  }
}

async function captureSlideAssets(tempDir) {
  const edgeExe = findEdge();
  const htmlFixture = fs.readFileSync(fixturePath, "utf8");
  const server = await new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(htmlFixture);
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });

  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/smoke-form.html`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "panidone-vid-"));
  const debugPort = 9444 + Math.floor(Math.random() * 400);

  const proc = spawn(
    edgeExe,
    [
      `--user-data-dir=${userDataDir}`,
      `--remote-debugging-port=${debugPort}`,
      `--load-extension=${extDir}`,
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1600,900",
      url,
    ],
    { stdio: "ignore" }
  );

  let cdp = null;
  try {
    let page = null;
    for (let i = 0; i < 60; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        if (res.ok) {
          const list = await res.json();
          page = list.find((t) => t.type === "page");
          if (page) break;
        }
      } catch (_e) {}
      await sleep(150);
    }
    if (!page) throw new Error("Edge CDP page failed to start.");

    cdp = new CdpClient(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1600,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(450);

    const mounted = await cdp.evaluate(`Boolean(document.getElementById("panidone-companion-root"))`);
    if (!mounted) {
      throw new Error("Extension companion failed to mount on smoke-form.html.");
    }

    // 1. Open companion + Tenglish greeting
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      root.shadowRoot.querySelector(".pd-pet-btn").dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    })()`);
    await sleep(300);
    const shotScan = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;

    // 2. Voice/Note -> Proposed Changes + Amber #E09F1F
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      const input = root.shadowRoot.querySelector(".pd-input");
      input.value = "naa name Tejoverdhan; email tejo@example.com; city Hyderabad; reason Attending Sarvam Hackathon";
      root.shadowRoot.querySelector(".pd-btn-primary").click();
    })()`);
    await sleep(450);
    const shotPreview = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;

    // 3. Approve & Fill -> Green #2A7B6F + zero auto-submit
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      root.shadowRoot.querySelector(".pd-btn-approve").click();
    })()`);
    await sleep(300);
    const shotApprove = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;

    // 4. Undo -> Reverted
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      const btns = Array.from(root.shadowRoot.querySelectorAll(".pd-btn"));
      btns.find((b) => b.textContent.trim() === "Undo").click();
    })()`);
    await sleep(250);
    const shotUndo = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;

    // 5. Sleep -> Pet House Zzz
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      const btns = Array.from(root.shadowRoot.querySelectorAll(".pd-btn"));
      btns.find((b) => b.textContent.includes("Sleep")).click();
    })()`);
    await sleep(250);
    const shotSleep = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;

    // Switch viewport to 1920x1080 and render crisp editorial slides via Edge
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const slideHtmls = [
      { name: "01_title.png", html: buildTitleCardHtml() },
      {
        name: "02_scan.png",
        html: buildStageWrapperHtml(
          shotScan,
          "1 · Live Scan & Tenglish Greeting",
          "Shadow DOM companion scans editable inputs — Password, OTP, Aadhaar & Bank fields auto-excluded.",
          "#D95D39"
        ),
      },
      {
        name: "03_preview.png",
        html: buildStageWrapperHtml(
          shotPreview,
          "2 · Voice → Proposed Changes (#E09F1F)",
          "Saaras + Sarvam 105B maps exact fields with Amber #E09F1F highlights & pre-approve diff.",
          "#E09F1F"
        ),
      },
      {
        name: "04_approve.png",
        html: buildStageWrapperHtml(
          shotApprove,
          "3 · Approve & Fill (#2A7B6F) + Bulbul",
          "One click turns fields Sage Green #2A7B6F with Bulbul voice confirmation & zero auto-submit.",
          "#2A7B6F"
        ),
      },
      {
        name: "05_undo_sleep.png",
        html: buildStageWrapperHtml(
          shotSleep,
          "4 · Atomic Undo & 💤 Sleep Pet House",
          "Instant atomic Undo reverts safely; 💤 Sleep curls companion into its Zzz Pet House.",
          "#182026"
        ),
      },
      {
        name: "05b_undo.png",
        html: buildStageWrapperHtml(
          shotUndo,
          "4 · Atomic Undo Verified",
          "Undo cleanly reverts applied values back to Amber preview before manual Submit.",
          "#E09F1F"
        ),
      },
      { name: "06_outro.png", html: buildOutroCardHtml() },
    ];

    const paths = {};
    for (const slide of slideHtmls) {
      await cdp.send("Page.setDocumentContent", { frameId: page.id, html: slide.html });
      await sleep(120);
      const b64 = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;
      const outPath = path.join(tempDir, slide.name);
      fs.writeFileSync(outPath, Buffer.from(b64, "base64"));
      paths[slide.name] = outPath;
    }
    return paths;
  } finally {
    cdp?.close();
    try { proc.kill(); } catch (_e) {}
    server.close();
    await sleep(200);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_e) {}
  }
}

function renderVideoFromSlides(ffmpegExe, slidePaths, wavPath, outMp4, segments, targetDurationSec) {
  // segments: [{ file, durationSec }]
  const args = ["-y"];
  for (const seg of segments) {
    args.push("-loop", "1", "-t", String(seg.durationSec), "-i", seg.file);
  }
  args.push("-i", wavPath);

  const filterParts = [];
  let prevLabel = "";
  let cumOffset = 0;
  const fade = 0.35;

  segments.forEach((seg, idx) => {
    const label = `v${idx}`;
    const frames = Math.round(seg.durationSec * 30);
    // Gentle Apple/SaaS zoom-in across each segment
    filterParts.push(
      `[${idx}:v]scale=1920:1080,setsar=1,zoompan=z='min(zoom+0.0007,1.04)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=1920x1080:fps=30,format=yuv420p[${label}]`
    );
    if (idx === 0) {
      prevLabel = label;
      cumOffset = seg.durationSec;
    } else {
      const nextOut = `xf${idx}`;
      const offset = Number((cumOffset - fade).toFixed(3));
      filterParts.push(`[${prevLabel}][${label}]xfade=transition=fade:duration=${fade}:offset=${offset}[${nextOut}]`);
      prevLabel = nextOut;
      cumOffset = offset + seg.durationSec;
    }
  });

  const audioIdx = segments.length;
  args.push(
    "-filter_complex",
    filterParts.join(";"),
    "-map",
    `[${prevLabel}]`,
    "-map",
    `${audioIdx}:a`,
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-shortest",
    ...(targetDurationSec ? ["-t", String(targetDurationSec)] : []),
    "-movflags",
    "+faststart",
    outMp4
  );

  execFileSync(ffmpegExe, args, { stdio: "inherit" });
}

function renderRoughCut(ffmpegExe, roughPath, slidePaths, wavPath, outMp4) {
  // Composites 4s Title + 22s rough screen recording (with editorial padding) + 8s Outro + ambient track
  execFileSync(
    ffmpegExe,
    [
      "-y",
      "-loop", "1", "-t", "4", "-i", slidePaths["01_title.png"],
      "-ss", "2", "-t", "23", "-i", roughPath,
      "-loop", "1", "-t", "8", "-i", slidePaths["06_outro.png"],
      "-i", wavPath,
      "-filter_complex",
      "[0:v]scale=1920:1080,fps=30,format=yuv420p[v0];" +
        "[1:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#F6F3EC,fps=30,format=yuv420p[v1];" +
        "[2:v]scale=1920:1080,fps=30,format=yuv420p[v2];" +
        "[v0][v1]xfade=transition=fade:duration=0.4:offset=3.6[x1];" +
        "[x1][v2]xfade=transition=fade:duration=0.4:offset=26.2[vout];" +
        "[1:a]aresample=44100,adelay=3600|3600,volume=1.15[va];" +
        "[3:a]volume=0.45[bgm];" +
        "[va][bgm]amix=inputs=2:duration=longest:dropout_transition=2[aout]",
      "-map", "[vout]",
      "-map", "[aout]",
      "-c:v", "libx264",
      "-preset", "medium",
      "-crf", "20",
      "-c:a", "aac",
      "-b:a", "192k",
      "-t", "34.2",
      "-movflags", "+faststart",
      outMp4,
    ],
    { stdio: "inherit" }
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const ffmpegExe = findFfmpeg();
  fs.mkdirSync(outDir, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "panidone-slides-"));

  try {
    console.log("Capturing live Edge frames of smoke-form.html + PaniDone companion...");
    const slides = await captureSlideAssets(tempDir);

    if (opts.rough && fs.existsSync(opts.rough)) {
      const wavRough = path.join(tempDir, "bgm-rough.wav");
      synthesizeAmbientWav(wavRough, 35, [3.6, 12, 22]);
      const roughOut = path.join(outDir, "panidone-rough-polished.mp4");
      renderRoughCut(ffmpegExe, opts.rough, slides, wavRough, roughOut);
      console.log(`Rendered rough-cut polish: ${roughOut}`);
      return;
    }

    if (!opts.only15) {
      const wav45 = path.join(tempDir, "demo-45s.wav");
      synthesizeAmbientWav(wav45, 45.0, [4.0, 10.5, 19.0, 27.0, 31.0]);
      const out45 = path.join(outDir, "panidone-demo-45s.mp4");
      renderVideoFromSlides(
        ffmpegExe,
        slides,
        wav45,
        out45,
        [
          { file: slides["01_title.png"], durationSec: 4.0 },
          { file: slides["02_scan.png"], durationSec: 7.0 },
          { file: slides["03_preview.png"], durationSec: 9.0 },
          { file: slides["04_approve.png"], durationSec: 8.0 },
          { file: slides["05b_undo.png"], durationSec: 4.0 },
          { file: slides["05_undo_sleep.png"], durationSec: 4.5 },
          { file: slides["06_outro.png"], durationSec: 9.5 },
        ],
        45
      );
      console.log(`Rendered 45s demo: ${out45}`);
    }

    if (!opts.only45) {
      const wav15 = path.join(tempDir, "checkpoint2-15s.wav");
      synthesizeAmbientWav(wav15, 15.0, [1.4, 3.6, 7.0, 10.2]);
      const out15 = path.join(outDir, "panidone-checkpoint2-15s.mp4");
      renderVideoFromSlides(
        ffmpegExe,
        slides,
        wav15,
        out15,
        [
          { file: slides["01_title.png"], durationSec: 1.5 },
          { file: slides["02_scan.png"], durationSec: 2.3 },
          { file: slides["03_preview.png"], durationSec: 3.5 },
          { file: slides["04_approve.png"], durationSec: 3.2 },
          { file: slides["05_undo_sleep.png"], durationSec: 2.4 },
          { file: slides["06_outro.png"], durationSec: 2.5 },
        ],
        15
      );
      console.log(`Rendered 15s Checkpoint 2 cut: ${out15}`);
    }
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_err) {}
  }
}

main().catch((err) => {
  console.error("Video pipeline failed:", err?.message || err);
  process.exit(1);
});

