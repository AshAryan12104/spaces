const MAX_BYTES = 100 * 1024;
const MAX_PIN_LEN = 16;
const CLI_UA = /^(curl|wget|httpie|libcurl)\b|powershell/i;

const BASE_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

const HTML_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
  "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const cleanPin = (s) =>
  String(s ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, MAX_PIN_LEN);

const clampTtl = (ttl) => Math.min(Math.max(Number(ttl) || 600, 60), 86400);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...BASE_HEADERS, "content-type": "application/json" },
  });
}

function text(body, status = 200) {
  return new Response(body, {
    status,
    headers: { ...BASE_HEADERS, "content-type": "text/plain;charset=UTF-8" },
  });
}

function randomDigits(n) {
  const max = 10 ** n;
  const min = n === 4 ? 1000 : 10 ** (n - 1);
  const r = crypto.getRandomValues(new Uint32Array(1))[0];
  return String(min + (r % (max - min)));
}

async function rateLimited(env, request, bucket) {
  if (!env.LIMITER) return false;
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  try {
    const { success } = await env.LIMITER.limit({ key: bucket + ":" + ip });
    return !success;
  } catch {
    return false; // fail open if the binding misbehaves
  }
}

async function readBody(request) {
  const raw = await request.text();
  if (raw.length > MAX_BYTES * 2) return { error: "Request too large", status: 413 };
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { error: "Invalid JSON", status: 400 };
  }
}

function validateCode(code) {
  if (!code || typeof code !== "string") return { error: "Code cannot be empty", status: 400 };
  if (new TextEncoder().encode(code).length > MAX_BYTES) return { error: "Max size is 100 KB", status: 413 };
  return null;
}

// Read a space; deletes it first if burn-after-reading is set.
async function take(env, pin) {
  if (!pin) return null;
  const raw = await env.SPACES.get(pin);
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (data.burn) await env.SPACES.delete(pin);
  return data;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/+|\/+$/g, "");
    const method = request.method;
    const ua = request.headers.get("user-agent") || "";
    const isCli = CLI_UA.test(ua);

    // 1. Create: POST /api
    if (method === "POST" && path === "api") {
      if (await rateLimited(env, request, "w")) return json({ error: "Too many requests" }, 429);

      const parsed = await readBody(request);
      if (parsed.error) return json({ error: parsed.error }, parsed.status);
      const { code, pin: customPin, ttl, burn = false, editable = true } = parsed.body || {};

      const bad = validateCode(code);
      if (bad) return json({ error: bad.error }, bad.status);

      const safeTtl = clampTtl(ttl);
      let pin = "";

      if (typeof customPin === "string" && customPin.trim()) {
        pin = cleanPin(customPin);
        if (!pin) return json({ error: "Use letters or numbers for PIN" }, 400);
        // Do not silently overwrite someone else's space.
        if (await env.SPACES.get(pin)) return json({ error: "That PIN is already in use" }, 409);
      } else {
        for (const digits of [4, 4, 4, 4, 4, 6, 6, 8]) {
          const candidate = randomDigits(digits);
          if (!(await env.SPACES.get(candidate))) {
            pin = candidate;
            break;
          }
        }
        if (!pin) return json({ error: "Could not allocate a PIN, try again" }, 503);
      }

      const record = { code, burn: Boolean(burn), editable: Boolean(editable) };
      await env.SPACES.put(pin, JSON.stringify(record), { expirationTtl: safeTtl });
      return json({ pin, ttl: safeTtl, editable: record.editable });
    }

    // 2. Update: PUT /api/:pin (only existing, editable spaces)
    if (method === "PUT" && path.startsWith("api/")) {
      if (await rateLimited(env, request, "w")) return json({ error: "Too many requests" }, 429);

      const pin = cleanPin(path.slice(4));
      if (!pin) return json({ error: "Missing PIN" }, 400);

      const parsed = await readBody(request);
      if (parsed.error) return json({ error: parsed.error }, parsed.status);
      const { code, ttl } = parsed.body || {};

      const bad = validateCode(code);
      if (bad) return json({ error: bad.error }, bad.status);

      const existingRaw = await env.SPACES.get(pin);
      if (!existingRaw) return json({ error: "Space not found or expired" }, 404);
      let existing;
      try {
        existing = JSON.parse(existingRaw);
      } catch {
        return json({ error: "Space not found or expired" }, 404);
      }
      if (existing.editable === false) return json({ error: "This space is read-only" }, 403);

      const safeTtl = clampTtl(ttl);
      await env.SPACES.put(
        pin,
        JSON.stringify({ code, burn: Boolean(existing.burn), editable: true }),
        { expirationTtl: safeTtl }
      );
      return json({ pin, ttl: safeTtl, updated: true });
    }

    // 3. Fetch as JSON: GET /api/:pin
    if (method === "GET" && path.startsWith("api/")) {
      if (await rateLimited(env, request, "r")) return json({ error: "Too many requests" }, 429);
      const pin = cleanPin(path.slice(4));
      if (!pin) return json({ error: "Missing PIN" }, 400);

      const data = await take(env, pin);
      if (!data) return json({ error: "Space not found or expired" }, 404);
      return json({ code: data.code, burned: Boolean(data.burn), editable: data.editable !== false });
    }

    // 4. Raw text: GET /raw/:pin, or a CLI user-agent on GET /:pin
    if (method === "GET" && (path.startsWith("raw/") || (path && isCli))) {
      if (await rateLimited(env, request, "r")) return text("Too many requests\n", 429);
      const pin = cleanPin(path.startsWith("raw/") ? path.slice(4) : path);

      const data = await take(env, pin);
      if (!data) return text("Space not found or expired\n", 404);
      return text(data.code);
    }

    if (method !== "GET" && method !== "HEAD") return text("Method not allowed\n", 405);

    // 5. Web UI
    return new Response(HTML, {
      headers: {
        ...BASE_HEADERS,
        "content-type": "text/html;charset=UTF-8",
        "content-security-policy": HTML_CSP,
        "x-frame-options": "DENY",
      },
    });
  },
};

const HTML = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>QuickSpace</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: system-ui, -apple-system, sans-serif;
    background: #0d1117; color: #e6edf3;
    max-width: 780px; margin: 0 auto; padding: 16px;
  }
  .row { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
  input, select, button, textarea {
    font-size: 15px; border-radius: 6px; border: 1px solid #30363d;
    background: #161b22; color: #e6edf3; padding: 10px 12px;
  }
  input:focus, textarea:focus, select:focus { outline: 2px solid #58a6ff; border-color: transparent; }
  button {
    cursor: pointer; background: #238636; border-color: #2ea043; font-weight: 600;
  }
  button:hover { background: #2ea043; }
  button.sec { background: #21262d; border-color: #30363d; }
  button.sec:hover { background: #30363d; }
  button.upd { background: #1f6feb; border-color: #388bfd; display: none; }
  button.upd:hover { background: #388bfd; }
  #pinIn { flex: 1; min-width: 140px; font-family: monospace; font-size: 16px; }
  textarea {
    width: 100%; height: 55vh; resize: vertical;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 14px; line-height: 1.5; tab-size: 4; margin-bottom: 12px;
  }
  .banner {
    display: none; padding: 12px; border-radius: 6px; margin-bottom: 12px;
    background: #161b22; border: 1px solid #30363d; font-size: 14px; line-height: 1.6;
  }
  .banner.ok { border-color: #2ea043; background: #0f2417; }
  .banner.err { border-color: #f85149; background: #2a1215; }
  .pin-big { font-family: monospace; font-size: 22px; font-weight: 700; color: #58a6ff; }
  code.cmd {
    display: inline-block; margin-top: 4px; padding: 2px 6px; border-radius: 4px;
    background: #0d1117; border: 1px solid #30363d; font-family: monospace; color: #79c0ff;
  }
  label.chk { display: flex; align-items: center; gap: 6px; font-size: 14px; color: #8b949e; }
</style>
</head>
<body>
  <div class="row">
    <input id="pinIn" placeholder="Enter PIN to open..." autocomplete="off" autocapitalize="off">
    <button onclick="openSpace()">Open</button>
    <button class="sec" id="copyBtn" onclick="copyCode()">Copy Code</button>
    <button class="sec" id="dlBtn" onclick="downloadCode()">Download</button>
  </div>

  <div id="banner" class="banner"></div>

  <textarea id="code" placeholder="Paste code here..." spellcheck="false" autocorrect="off" autocapitalize="off"></textarea>

  <div class="row">
    <input id="customPin" placeholder="Custom PIN (optional)" style="flex:1;min-width:150px" autocapitalize="off">
    <select id="ttl">
      <option value="600">10 min</option>
      <option value="1800">30 min</option>
      <option value="3600">1 hour</option>
    </select>
    <label class="chk"><input type="checkbox" id="burn"> Delete after open</label>
    <label class="chk"><input type="checkbox" id="editable" checked> Allow edits</label>
    <button class="upd" id="updateBtn" onclick="updateSpace()">Update Space</button>
    <button onclick="createSpace()">Create Space</button>
  </div>

<script>
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
  let activePin = "";

  function showBanner(html, type) {
    const b = $("banner");
    b.innerHTML = html;
    b.className = "banner " + type;
    b.style.display = "block";
  }

  function setActivePin(pin) {
    activePin = pin || "";
    const btn = $("updateBtn");
    if (activePin) {
      btn.style.display = "inline-block";
      btn.textContent = "Update (" + activePin + ")";
    } else {
      btn.style.display = "none";
    }
  }

  function detectFilename(code) {
    const t = (code || "").trim();
    if (!t) return "snippet.txt";
    if (/^\s*#include\s*</m.test(t)) {
      return /iostream|bits\/stdc\+\+|vector|namespace\s+std/.test(t) ? "main.cpp" : "main.c";
    }
    const javaMatch = t.match(/public\s+class\s+(\w+)/);
    if (javaMatch) return javaMatch[1] + ".java";
    if (/^\s*(def\s+\w+|import\s+\w+|from\s+\w+\s+import)/m.test(t) || /\bprint\s*\(/.test(t)) return "main.py";
    if (/<!doctype\s+html|<html[\s>]/i.test(t)) return "index.html";
    if (/\bpackage\s+main\b|\bfunc\s+main\s*\(/.test(t)) return "main.go";
    if (/\bfn\s+main\s*\(/.test(t)) return "main.rs";
    if (/^\s*(SELECT|INSERT|UPDATE|CREATE\s+TABLE)\b/im.test(t)) return "query.sql";
    if (/\b(console\.log|function\s+\w+|const\s+\w+\s*=|let\s+\w+\s*=)/.test(t)) return "script.js";
    if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
      try { JSON.parse(t); return "data.json"; } catch {}
    }
    return "snippet.txt";
  }

  function refreshDownloadLabel() {
    const name = detectFilename($("code").value);
    $("dlBtn").textContent = "Download (" + name + ")";
  }

  async function createSpace() {
    const code = $("code").value;
    if (!code.trim()) return showBanner("Paste some code first.", "err");

    const res = await fetch("/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: code,
        pin: $("customPin").value,
        ttl: Number($("ttl").value),
        burn: $("burn").checked,
        editable: $("editable").checked
      })
    });
    const data = await res.json();
    if (!res.ok) return showBanner(esc(data.error || "Failed to save."), "err");

    setActivePin(data.editable ? data.pin : "");
    const link = location.origin + "/" + data.pin;
    const file = detectFilename(code);
    showBanner(
      'Space created! PIN: <span class="pin-big">' + esc(data.pin) + '</span> &nbsp; <span style="color:#8b949e">(' + esc(link) + ')</span><br>' +
      'Terminal: <code class="cmd">curl -s ' + esc(link) + ' &gt; ' + esc(file) + '</code>',
      "ok"
    );
  }

  async function updateSpace() {
    if (!activePin) return;
    const code = $("code").value;
    if (!code.trim()) return showBanner("Code cannot be empty.", "err");

    const res = await fetch("/api/" + encodeURIComponent(activePin), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: code,
        ttl: Number($("ttl").value),
        burn: $("burn").checked
      })
    });
    const data = await res.json();
    if (!res.ok) return showBanner(esc(data.error || "Failed to update."), "err");

    showBanner('Updated space <b>' + esc(data.pin) + '</b>. Same PIN is live with your changes.', "ok");
  }

  async function openSpace(overridePin) {
    const pin = (overridePin || $("pinIn").value).trim().toLowerCase();
    if (!pin) return showBanner("Enter a PIN first.", "err");
    $("pinIn").value = pin;

    const res = await fetch("/api/" + encodeURIComponent(pin));
    const data = await res.json();
    if (!res.ok) return showBanner(esc(data.error || "Not found."), "err");

    $("code").value = data.code;
    refreshDownloadLabel();
    setActivePin(data.burned || data.editable === false ? "" : pin);
    showBanner(
      "Loaded space <b>" + esc(pin) + "</b>" + (data.burned ? " (deleted after opening)." : data.editable === false ? " (read-only)." : ". Edit and click Update to sync back."),
      "ok"
    );
  }

  async function copyCode() {
    const text = $("code").value;
    if (!text) return;
    try { await navigator.clipboard.writeText(text); }
    catch { $("code").select(); document.execCommand("copy"); }
    const btn = $("copyBtn");
    btn.textContent = "Copied!";
    setTimeout(() => (btn.textContent = "Copy Code"), 1500);
  }

  function downloadCode() {
    const text = $("code").value;
    if (!text) return showBanner("Nothing to download.", "err");
    const filename = detectFilename(text);
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  $("code").addEventListener("input", refreshDownloadLabel);
  $("pinIn").addEventListener("keydown", (e) => {
    if (e.key === "Enter") openSpace();
  });

  const initialPin = location.pathname.replace(/^\/+|\/+$/g, "");
  if (initialPin && !initialPin.startsWith("api") && !initialPin.startsWith("raw")) {
    openSpace(initialPin);
  }
</script>
</body>
</html>`;