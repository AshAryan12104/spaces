# QuickSpace (Spaces)



A lightweight, zero-dependency, PIN-based clipboard for transferring code and text between devices—no logins, no cables, no messaging apps.



Built as a single-file **Cloudflare Worker** backed by **Cloudflare Workers KV** with automatic TTL expiration and optional burn-after-reading.



---



## Motive & Real-Life Use Cases



Transferring a code snippet from your phone to an unfamiliar or shared computer (like a college lab PC, exam terminal, library desktop, or a friend's machine) is usually annoying. Logging into WhatsApp Web, Email, or GitHub on an untrusted PC is slow and a security risk.



QuickSpace solves this by turning any browser into an instant, temporary dropbox:

* **Phone to Lab/Public PC:** Paste code on your phone, get a 4-digit PIN, type the short URL on the PC, and click **Copy Code**.

* **Cross-Device Scratchpad:** Move commands, URLs, or config snippets between Android/iOS, Linux, Windows, and macOS without pairing devices.

* **One-Time Sharing:** Enable **Delete after open** to share a snippet that self-destructs the moment it is retrieved.



---



## Tech Stack & Architecture



Everything—frontend UI, REST API, and storage logic—runs at the edge from a single `worker.js` file with zero external packages.



| Component | Technology | Role |

| :--- | :--- | :--- |

| **Compute & Hosting** | Cloudflare Workers | Serves the HTML/CSS/JS frontend and handles API routes with near-zero cold-start latency. |

| **Storage & Expiry** | Cloudflare Workers KV (`SPACES`) | Stores `PIN -> { code, burn }` pairs with native `expirationTtl` so expired spaces auto-delete without cron jobs. |

| **Frontend** | Vanilla HTML, CSS, JS | Under 10 KB total. Monospace editor with `spellcheck="false"`, `autocorrect="off"`, and `tab-size: 4` for clean code pasting. |



### API Endpoints



* **`GET /`** — Serves the web interface.

* **`GET /:pin`** — Serves the web interface and automatically fetches the space for `:pin`.

* **`POST /api`** — Creates a space.

  * Body: `{ "code": "...", "pin": "optional", "ttl": 600, "burn": false }`

  * Constraints: Max payload size `100 KB`; TTL clamped between `60s` and `86400s` (24 hours).

  * PIN Logic: Uses custom alphanumeric PIN if provided; otherwise generates an unused 4-digit PIN (falls back to 6 digits on collision).

* **`GET /api/:pin`** — Retrieves `{ "code": "...", "burned": boolean }`. If `burn` is `true`, the key is deleted from KV immediately after reading.



---



## How to Use



1. **Create a Space (Sender Device):**

   * Open the deployed URL.

   * Paste your code into the editor.

   * *(Optional)* Enter a custom PIN, select an expiry time (`10 min`, `30 min`, or `1 hour`), or check **Delete after open**.

   * Click **Create Space** to get your PIN and direct link.

2. **Access a Space (Receiver Device):**

   * Visit `https://<your-url>/<PIN>` directly, **or** open the homepage, enter the PIN, and press **Enter** / **Open**.

   * Click **Copy Code** to copy the snippet to your clipboard.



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



You can run the Worker and a simulated local KV store on your machine using Wrangler:



```bash

wrangler dev

```



Open `http://localhost:8787` in your browser. All KV reads/writes are persisted locally in `.wrangler/state` and will not affect your production KV namespace.



---



## Security Notice



A 4-digit PIN only has 10,000 possible combinations. Treat QuickSpace as a **temporary public scratchpad**—keep expiration times short, use **Delete after open** when possible, and **never** paste passwords, API keys, or `.env` files.