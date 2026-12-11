# Talanta Sports City — ticketing site + Stack Hero M-Pesa API

Static site (mirror of talantasportscenter.com) with a working M-Pesa checkout
powered by **Stack Hero** (stackhero.co.ke), deployable to **Vercel**.

```
├── talantasportscenter.com/   # static site (deployed as-is by Vercel)
├── api/                       # Vercel serverless functions (the checkout API)
│   ├── _lib.js                # shared logic: orders, seats, Stack Hero client, storage
│   ├── stand/pay.js           # POST /api/stand/pay
│   ├── stand/resend.js        # POST /api/stand/resend
│   ├── payments-status.js     # GET  /payments/status.php   (rewrite)
│   ├── seatmap.js             # GET/POST /seatmap/api.php   (rewrite)
│   ├── pay-return.js          # GET  /pay/return            (rewrite)
│   └── stackhero/webhook.js   # POST /api/stackhero/webhook (HMAC-verified)
├── server/server.js           # local dev server (same API code, static on :8741)
├── server/stackhero.json      # local credentials file (never commit the real secret)
└── vercel.json                # output dir + rewrites + cache headers
```

## Local run

```
npm install
npm run dev          # → http://127.0.0.1:8741/index.html
```

Without credentials it runs in **DEMO mode**: the M-Pesa prompt is simulated and
auto-confirms after ~8 s, so the entire flow (stand tickets and the seat map)
is testable end-to-end without a phone.

## Deploy to Vercel

```
npm i -g vercel
vercel login
vercel                        # from this folder; framework preset "Other"
vercel --prod                 # ship it
```

The repo is zero-config ready: static files come from `talantasportscenter.com/`,
API routes from `api/`, and `vercel.json` maps the legacy paths
(`/payments/status.php`, `/seatmap/api.php`, `/pay/return`) onto functions.

### 1. Storage (required for production)

Serverless functions share no disk, so orders and seat holds need a KV store.
Add **Upstash Redis** from the Vercel Marketplace:

    Vercel dashboard → your project → Storage → Marketplace → Upstash Redis (free tier)

Vercel injects `KV_REST_API_URL` / `KV_REST_API_TOKEN` automatically; the code
detects them and switches from the in-memory fallback to Redis (atomic seat
allocation runs as a Lua script server-side). Until it is added the site works
but orders reset on cold start — a loud warning is logged.

### 2. Stack Hero credentials (required for real payments)

Set in Vercel → Project → Settings → Environment Variables:

| variable | value |
| --- | --- |
| `STACKHERO_ACCOUNT_ID` | merchant portal → Linked accounts → account ID |
| `STACKHERO_SECRET_KEY` | same page (`sk_…`) — **server-side only, never in the browser** |
| `STACKHERO_WEBHOOK_SECRET` | account webhook settings (`whsec_…`) |
| `PUBLIC_BASE_URL` | `https://<your-project>.vercel.app` (or your domain) |
| `CRYPTO_ADDRESS` | optional — USDT TRC-20 address to enable the Crypto option |

While they're unset, deployments stay in DEMO mode.

### 3. Webhook

Set the webhook URL in the Stack Hero portal to:

    https://<your-project>.vercel.app/api/stackhero/webhook

The function verifies the `X-StackHero-Signature` header
(`sha256=HMAC(timestamp + '.' + body, webhook_secret)`) and updates the order.
Webhooks are an optimization — the frontend also polls
`/payments/status.php`, which queries Stack Hero's `/v1/tstatus` directly —
so payments confirm even without the webhook.

## Notes

- Ticket QRs encode a signed verification URL.
- Seat capacity is 224 per section (the seat map's own total).
- Local dev reads `server/stackhero.json` (same keys as the env vars) — do not
  commit real secrets there; env vars on Vercel are the source of truth.
- `git`-ignore covers `node_modules/`, `server/data/`, `.vercel/`.
