export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/+|\/+$/g, "");
    const ua = request.headers.get("user-agent") || "";
    const isCli = /curl|wget|powershell|httpie|libcurl|fetch/i.test(ua);

    // 1. Create a new space: POST /api
    if (request.method === "POST" && path === "api") {
      try {
        const { code, pin: customPin, ttl = 600, burn = false } = await request.json();
        if (!code || typeof code !== "string") {
          return json({ error: "Code cannot be empty" }, 400);
        }
        if (code.length > 100000) {
          return json({ error: "Max size is 100 KB" }, 413);
        }

        const safeTtl = Math.min(Math.max(Number(ttl) || 600, 60), 86400);
        let pin = "";

        if (customPin && customPin.trim()) {
          pin = customPin.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 16);
          if (!pin) return json({ error: "Use letters or numbers for PIN" }, 400);
        } else {
          for (let i = 0; i < 6; i++) {
            const candidate = String(Math.floor(1000 + Math.random() * 9000));
            if (!(await env.SPACES.get(candidate))) {
              pin = candidate;
              break;
            }
          }
          if (!pin) pin = String(Math.floor(100000 + Math.random() * 900000));
        }

        await env.SPACES.put(pin, JSON.stringify({ code, burn: Boolean(burn) }), {
          expirationTtl: safeTtl,
        });

        return json({ pin, ttl: safeTtl });
      } catch (err) {
        return json({ error: err.message || "Invalid request" }, 400);
      }
    }

    // 2. Update an existing space (Two-Way Sync): PUT /api/:pin
    if (request.method === "PUT" && path.startsWith("api/")) {
      try {
        const pin = path.slice(4).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 16);
        if (!pin) return json({ error: "Missing PIN" }, 400);

        const { code, ttl = 600, burn = false } = await request.json();
        if (!code || typeof code !== "string") {
          return json({ error: "Code cannot be empty" }, 400);
        }
        if (code.length > 100000) {
          return json({ error: "Max size is 100 KB" }, 413);
        }

        const safeTtl = Math.min(Math.max(Number(ttl) || 600, 60), 86400);
        await env.SPACES.put(pin, JSON.stringify({ code, burn: Boolean(burn) }), {
          expirationTtl: safeTtl,
        });

        return json({ pin, ttl: safeTtl, updated: true });
      } catch (err) {
        return json({ error: err.message || "Failed to update space" }, 400);
      }
    }

    // 3. Fetch space as JSON: GET /api/:pin
    if (request.method === "GET" && path.startsWith("api/")) {
      const pin = path.slice(4).trim().toLowerCase();
      if (!pin) return json({ error: "Missing PIN" }, 400);

      const raw = await env.SPACES.get(pin);
      if (!raw) return json({ error: "Space not found or expired" }, 404);

      const data = JSON.parse(raw);
      if (data.burn) {
        await env.SPACES.delete(pin);
      }
      return json({ code: data.code, burned: data.burn });
    }

    // 4. Terminal / Raw plain-text access: GET /raw/:pin OR CLI User-Agent on GET /:pin
    if (request.method === "GET" && (path.startsWith("raw/") || (path && isCli))) {
      const pin = (path.startsWith("raw/") ? path.slice(4) : path).trim().toLowerCase();
      const raw = await env.SPACES.get(pin);
      if (!raw) {
        return new Response("Space not found or expired\n", {
          status: 404,
          headers: { "content-type": "text/plain;charset=UTF-8" },
        });
      }

      const data = JSON.parse(raw);
      if (data.burn) {
        await env.SPACES.delete(pin);
      }
      return new Response(data.code, {
        headers: { "content-type": "text/plain;charset=UTF-8" },
      });
    }

    // 5. Serve Web UI
    return new Response(HTML, {
      headers: { "content-type": "text/html;charset=UTF-8" },
    });
  },
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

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
    <button class="upd" id="updateBtn" onclick="updateSpace()">Update Space</button>
    <button onclick="createSpace()">Create Space</button>
  </div>

<script>
  const $ = (id) => document.getElementById(id);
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
        burn: $("burn").checked
      })
    });
    const data = await res.json();
    if (!res.ok) return showBanner(data.error || "Failed to save.", "err");

    setActivePin(data.pin);
    const link = location.origin + "/" + data.pin;
    const file = detectFilename(code);
    showBanner(
      'Space created! PIN: <span class="pin-big">' + data.pin + '</span> &nbsp; <span style="color:#8b949e">(' + link + ')</span><br>' +
      'Terminal: <code class="cmd">curl -s ' + link + ' &gt; ' + file + '</code>',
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
    if (!res.ok) return showBanner(data.error || "Failed to update.", "err");

    showBanner('Updated space <b>' + data.pin + '</b>. Same PIN is live with your changes.', "ok");
  }

  async function openSpace(overridePin) {
    const pin = (overridePin || $("pinIn").value).trim().toLowerCase();
    if (!pin) return showBanner("Enter a PIN first.", "err");
    $("pinIn").value = pin;

    const res = await fetch("/api/" + encodeURIComponent(pin));
    const data = await res.json();
    if (!res.ok) return showBanner(data.error || "Not found.", "err");

    $("code").value = data.code;
    refreshDownloadLabel();
    setActivePin(data.burned ? "" : pin);
    showBanner(
      "Loaded space <b>" + pin + "</b>" + (data.burned ? " (deleted after opening)." : ". Edit and click Update to sync back."),
      "ok"
    );
  }

  async function copyCode() {
    const text = $("code").value;
    if (!text) return;
    await navigator.clipboard.writeText(text);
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