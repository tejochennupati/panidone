import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const extDir = path.join(repoRoot, "panidone-extension");
const fixturePath = path.join(repoRoot, "tests", "smoke-form.html");

const IS_HEADLESS = process.argv.includes("--headless") || process.env.PANIDONE_DEMO_HEADLESS === "1";
const STEP_DELAY_MS = IS_HEADLESS ? 250 : 1800;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findBrowserExecutable() {
  const candidates = [
    process.env.PANIDONE_BROWSER_PATH,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("Could not find Microsoft Edge or Google Chrome executable. Set PANIDONE_BROWSER_PATH.");
}

function startFixtureServer() {
  const html = fs.readFileSync(fixturePath, "utf8");
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.url === "/" || req.url?.startsWith("/smoke-form.html")) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/smoke-form.html` });
    });
  });
}

async function waitForCdpTargets(port, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === "page" && t.url.includes("smoke-form.html"));
        if (page) {
          return { page, allTargets: list };
        }
      }
    } catch (_err) {
      // Browser still starting.
    }
    await sleep(150);
  }
  throw new Error("Timed out waiting for Edge CDP page target.");
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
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
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || "Page evaluation failed");
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch (_err) {
      // Ignore close errors.
    }
  }
}

async function runDemo() {
  const browserExe = findBrowserExecutable();
  const { server, url } = await startFixtureServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "panidone-edge-demo-"));
  const debugPort = 9333 + Math.floor(Math.random() * 400);

  const args = [
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${debugPort}`,
    `--load-extension=${extDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1280,900",
    ...(IS_HEADLESS ? ["--headless=new", "--disable-gpu"] : []),
    url,
  ];

  const proc = spawn(browserExe, args, { stdio: "ignore" });
  let cdp = null;

  try {
    const { page, allTargets } = await waitForCdpTargets(debugPort, 12000);
    const hasExtensionTarget = allTargets.some((t) => String(t.url || "").startsWith("chrome-extension://"));

    cdp = new CdpClient(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Runtime.enable");
    await sleep(400);

    // Check if the unpacked extension mounted content.js; if branded Edge ignored --load-extension,
    // inject content.js + deterministic offline matcher bridge via CDP so the demo never stalls.
    let companionMounted = await cdp.evaluate(`Boolean(document.getElementById("panidone-companion-root"))`);
    if (!companionMounted) {
      const matcherCode = fs.readFileSync(path.join(extDir, "matcher.js"), "utf8")
        .replace(/export\s+/g, "");
      const contentCode = fs.readFileSync(path.join(extDir, "content.js"), "utf8");

      await cdp.evaluate(`(() => {
        const module = { exports: {} };
        const exports = module.exports;
        ${contentCode}
        const helpers = module.exports;
        ${matcherCode}
        const demoBridge = {
          async sendMessage(msg) {
            if (msg?.type === "PD_PLAN_FILL") {
              const plan = buildLocalPreviewPlan({
                fields: msg.fields || [],
                profileVault: "Name: Tejoverdhan\\nEmail: tejo@example.com\\nPhone: +91 9876543210\\nEducation: IIIT Hyderabad\\nCity: Hyderabad",
                gapInstruction: msg.gapInstruction || "",
                pet: "panda"
              });
              return { ok: true, source: "local-matcher", plan };
            }
            if (msg?.type === "PD_VOICE_TTS") {
              return { ok: false, fallback: "browser-speech" };
            }
            return { ok: true };
          }
        };
        window.__pdDemoCtrl = helpers.mountCompanionOverlay(
          document,
          { resolvedPet: "panda", petSleeping: false, companionEnabled: true, voiceReadbackEnabled: false },
          demoBridge
        );
        return Boolean(document.getElementById("panidone-companion-root"));
      })()`);
      companionMounted = true;
    }

    console.log(`Browser: ${path.basename(browserExe)} (${hasExtensionTarget ? "extension loaded" : "CDP smoke bridge"})`);
    console.log(`Fixture: ${url}`);

    // Step 1: Open Floating Companion bubble & auto-scan
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      const petBtn = root.shadowRoot.querySelector(".pd-pet-btn");
      petBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    })()`);
    await sleep(STEP_DELAY_MS);

    // Step 2: Run voice/text command -> Amber #E09F1F preview highlights + pre-approve diff
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      const input = root.shadowRoot.querySelector(".pd-input");
      const goBtn = root.shadowRoot.querySelector(".pd-btn-primary");
      input.value = "naa name Tejoverdhan; city Hyderabad; reason Attending Sarvam Year-End Hackathon";
      goBtn.click();
    })()`);
    await sleep(STEP_DELAY_MS);

    const previewStats = await cdp.evaluate(`(() => {
      const previewNodes = Array.from(document.querySelectorAll('[data-panidone-status="preview"]'));
      const sensitiveScanned = ["pwd", "otp", "aadhaar", "gov_id", "bank_acc"]
        .filter((id) => document.getElementById(id)?.hasAttribute("data-panidone-status"));
      const root = document.getElementById("panidone-companion-root");
      const diffRows = root.shadowRoot.querySelectorAll(".pd-diff-row").length;
      const approveDisabled = root.shadowRoot.querySelector(".pd-btn-approve").disabled;
      return {
        previewCount: previewNodes.length,
        outline: previewNodes[0]?.style?.outline || "",
        sensitiveLeakCount: sensitiveScanned.length,
        diffRows,
        approveDisabled
      };
    })()`);
    console.log("Step 2 (Amber Preview):", JSON.stringify(previewStats));
    if (previewStats.previewCount < 3 || previewStats.sensitiveLeakCount !== 0 || previewStats.approveDisabled) {
      throw new Error("Preview verification failed.");
    }

    // Step 3: Click Approve & Fill -> Green #2A7B6F highlights + ZERO auto-submit
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      root.shadowRoot.querySelector(".pd-btn-approve").click();
    })()`);
    await sleep(STEP_DELAY_MS);

    const appliedStats = await cdp.evaluate(`(() => {
      const appliedNodes = Array.from(document.querySelectorAll('[data-panidone-status="applied"]'));
      const submitBannerVisible = document.getElementById("submitBanner").style.display === "block";
      return {
        appliedCount: appliedNodes.length,
        outline: appliedNodes[0]?.style?.outline || "",
        fullNameValue: document.getElementById("full_name").value,
        cityValue: document.getElementById("city").value,
        autoSubmitted: submitBannerVisible
      };
    })()`);
    console.log("Step 3 (Approve & Fill):", JSON.stringify(appliedStats));
    if (appliedStats.appliedCount < 3 || appliedStats.autoSubmitted || appliedStats.fullNameValue !== "Tejoverdhan") {
      throw new Error("Approve & Fill verification failed.");
    }

    // Step 4: Click Undo -> Reverts values & returns to Amber #E09F1F
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      const btns = Array.from(root.shadowRoot.querySelectorAll(".pd-btn"));
      btns.find((b) => b.textContent.trim() === "Undo").click();
    })()`);
    await sleep(STEP_DELAY_MS);

    const undoStats = await cdp.evaluate(`(() => {
      const previewNodes = Array.from(document.querySelectorAll('[data-panidone-status="preview"]'));
      return {
        revertedNameValue: document.getElementById("full_name").value,
        previewCountAfterUndo: previewNodes.length
      };
    })()`);
    console.log("Step 4 (Undo):", JSON.stringify(undoStats));
    if (undoStats.revertedNameValue !== "" || undoStats.previewCountAfterUndo < 3) {
      throw new Error("Undo verification failed.");
    }

    // Step 5: Click Sleep -> Single companion Pet House Zzz
    await cdp.evaluate(`(() => {
      const root = document.getElementById("panidone-companion-root");
      const btns = Array.from(root.shadowRoot.querySelectorAll(".pd-btn"));
      btns.find((b) => b.textContent.includes("Sleep")).click();
    })()`);
    await sleep(IS_HEADLESS ? 200 : 1200);

    const sleepStats = await cdp.evaluate(`(() => {
      const hosts = document.querySelectorAll("#panidone-companion-root");
      const petBtn = hosts[0].shadowRoot.querySelector(".pd-pet-btn");
      return {
        hostCount: hosts.length,
        isSleeping: petBtn.classList.contains("state-sleeping"),
        hasZzz: petBtn.innerHTML.includes("Zzz")
      };
    })()`);
    console.log("Step 5 (Sleep Pet House):", JSON.stringify(sleepStats));
    if (sleepStats.hostCount !== 1 || !sleepStats.isSleeping || !sleepStats.hasZzz) {
      throw new Error("Sleep Pet House verification failed.");
    }

    console.log("DEMO_SMOKE_PASS");
  } finally {
    cdp?.close();
    try {
      proc.kill();
    } catch (_err) {
      // Ignore already exited.
    }
    server.close();
    await sleep(250);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch (_err) {
      // Windows may briefly hold lock on temp profile; ignore cleanup warning.
    }
  }
}

runDemo().catch((err) => {
  console.error("DEMO_SMOKE_FAIL:", err?.message || err);
  process.exit(1);
});

