# QuickSpace (Spaces)



A lightweight, zero-dependency, PIN-based clipboard for transferring code and text between devices—no logins, no cables, no messaging apps.


**Live Demo:** It is already live at **[https://spaces.aryanrehman12104.workers.dev/](https://spaces.aryanrehman12104.workers.dev/)**



Built as a single-file **Cloudflare Worker** backed by **Cloudflare Workers KV** with automatic TTL expiration, terminal (`curl`) support, auto-extension file downloads, two-way editing, and optional burn-after-reading.



---



## Motive & Real-Life Use Cases



Transferring a code snippet from your phone to an unfamiliar or shared computer (like a college lab PC, exam terminal, library desktop, or a friend's machine) is usually annoying. Logging into WhatsApp Web, Email, or GitHub on an untrusted PC is slow and a security risk.



QuickSpace turns any browser or terminal into an instant, temporary dropbox:

* **Phone to Lab/Public PC:** Paste code on your phone, get a 4-digit PIN, and pull it on the PC via browser or directly into a file using `curl`.

* **Two-Way Debugging:** Pull code onto a PC, debug and fix it there, click **Update**, and retrieve the fixed version back on your phone using the exact same PIN.

* **Cross-Device Scratchpad:** Move commands, URLs, or config snippets between Android/iOS, Linux, Windows, and macOS without pairing devices.

* **One-Time Sharing:** Enable **Delete after open** to share a snippet that self-destructs the moment it is retrieved.



---



## Key Features



* **PAuto & Custom PINs + Direct URL Access:** Automatically generates a 4-digit PIN for speed, or lets you set your own custom PIN (up to 16 characters using letters, numbers, `-`, and `_`, case-insensitive) accessible at `https://spaces.aryanrehman12104.workers.dev/<PIN>`.

* **Terminal-First Access (`curl` / `wget` / PowerShell):** Detects CLI `User-Agent` headers (or requests to `/raw/:pin`) and returns raw plain text—no browser required.

* **Auto-Extension File Download:** Detects the programming language (`C++`, `C`, `Python`, `Java`, `JS`, `HTML`, `Go`, `Rust`, `SQL`, `JSON`) and downloads the snippet directly with the right filename (e.g., `main.cpp`, `main.py`, `Main.java`).

* **Two-Way Sync:** Edit any loaded space and push updates back under the same PIN.

* **Auto-Expiry & Burn-After-Reading:** Spaces automatically delete after `10 min`, `30 min`, or `1 hour`, or immediately upon first read.



---



## Tech Stack & Architecture



Everything—frontend UI, REST API, and storage logic—runs at the edge from a single `worker.js` file with zero external packages.



| Component | Technology | Role |

| :--- | :--- | :--- |

| **Compute & Hosting** | Cloudflare Workers | Serves the HTML/CSS/JS frontend, REST API, and raw CLI responses with near-zero cold-start latency. |

| **Storage & Expiry** | Cloudflare Workers KV (`SPACES`) | Stores `PIN -> { code, burn }` pairs with native `expirationTtl` so expired spaces auto-delete without cron jobs. |

| **Frontend** | Vanilla HTML, CSS, JS | Under 10 KB total. Monospace editor with `spellcheck="false"`, `autocorrect="off"`, and `tab-size: 4` for clean code pasting. |



### API Endpoints



* **`GET /`** — Serves the web interface.

* **`GET /:pin`** — Serves the web interface and auto-loads `:pin` in browsers; returns raw `text/plain` when requested by CLI tools (`curl`, `wget`, `powershell`, `httpie`).

* **`GET /raw/:pin`** — Always returns the raw `text/plain` content of `:pin`.

* **`POST /api`** — Creates a new space.

  * Body: `{ "code": "...", "pin": "optional", "ttl": 600, "burn": false }`

  * Constraints: Max payload size `100 KB`; TTL clamped between `60s` and `86400s` (24 hours).

  * PIN Logic: Uses custom alphanumeric PIN if provided; otherwise generates an unused 4-digit PIN (falls back to 6 digits on collision).

* **`PUT /api/:pin`** — Updates an existing space under the same PIN (Two-Way Sync) and refreshes its TTL.

  * Body: `{ "code": "...", "ttl": 600, "burn": false }`

* **`GET /api/:pin`** — Retrieves `{ "code": "...", "burned": boolean }`. If `burn` is `true`, the key is deleted from KV immediately after reading.



---



## How to Use



### Via Browser

1. **Create a Space:** Open the URL, paste your code, optionally set a custom PIN / TTL / **Delete after open**, and click **Create Space**.

2. **Open a Space:** Visit `https://<your-url>/<PIN>` directly, or enter the PIN on the homepage and press **Enter** / **Open**.

3. **Copy or Download:** Click **Copy Code** to copy to clipboard, or **Download (`<detected-file>`)** to save directly as a source file.

4. **Update (Two-Way Sync):** Modify the code in the editor and click **Update (`<PIN>`)** to overwrite the space with your changes.



### Via Terminal

Pull a space directly into a file without opening a browser:



```bash

# Linux / macOS

curl -s https://<your-url>/4829 > main.py



# Windows PowerShell

irm https://<your-url>/4829 > main.py

```



---



## Reproduce & Deploy Your Own



### Prerequisites

* A free [Cloudflare](https://dash.cloudflare.com/) account.

* [Node.js](https://nodejs.org/) (v18+) if you want to run locally or deploy via CLI.



### Option A: Deploy via CLI (Recommended)



1. **Clone the repository:**

   ```bash

   git clone https://github.com/AshAryan12104/spaces.git

   cd spaces

   ```



2. **Install Wrangler (Cloudflare's CLI) and log in:**

   ```bash

   npm install -g wrangler

   wrangler login

   ```



3. **Create your KV namespace:**

   ```bash

   wrangler kv namespace create SPACES

   ```

   Copy the `id` printed in the terminal.



4. **Update `wrangler.toml`:**

   Replace the `name` and KV `id` with your own:

   ```toml

   name = "your-worker-name"

   main = "worker.js"

   compatibility_date = "2026-11-27"



   [[kv_namespaces]]

   binding = "SPACES"

   id = "YOUR_KV_NAMESPACE_ID"

   ```



5. **Deploy:**

   ```bash

   wrangler deploy

   ```



### Option B: Deploy via Cloudflare Dashboard (No CLI)



1. In the Cloudflare Dashboard, go to **Storage & Databases → Workers KV** and create a namespace named `SPACES`.

2. Go to **Workers & Pages → Create → Create Worker**, deploy the default template, then click **Edit Code**.

3. Replace the contents of `worker.js` with the `worker.js` from this repo and click **Deploy**.

4. Go to your Worker's **Settings → Bindings → Add → KV namespace**, set **Variable name** to `SPACES`, select your namespace, and save.



---



## Run Locally



Run the Worker and a simulated local KV store on your machine using Wrangler:



```bash

wrangler dev

```



Open `http://localhost:8787` in your browser. All KV reads/writes are stored locally in `.wrangler/state` and do not affect your production KV namespace.



---



## Security Notice



An auto-generated 4-digit PIN only has 10,000 possible combinations. For better privacy, you can set a **longer custom PIN** (up to 16 characters using letters, numbers, `-`, and `_`), which makes your space significantly harder to guess. Even with a custom PIN, treat QuickSpace as a **temporary scratchpad**—keep expiration times short, enable **Delete after open** when possible, and **never** paste passwords, API keys, or `.env` files.