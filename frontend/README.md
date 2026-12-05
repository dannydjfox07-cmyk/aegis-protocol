# Aegis Protocol dashboard

Single-page, read-only React dashboard for the deployed Base Sepolia → Reactive Lasna → Unichain Sepolia demo.

## Run locally

```bash
npm install
npm run dev
```

Open the Vite local URL printed in the terminal. The dev and preview servers bind to localhost only. `npm run build` runs the TypeScript compiler and creates `dist/`.

## Data access

Viem public clients read the deployed contracts and provider reserve/debt values. The dashboard also queries Lasna's `rnk_getFilters` endpoint and polls recent contract events. Activity reads keep the existing rolling lookback (`latest block - 1,200` through latest) and page sequentially: Base Sepolia uses 200-block chunks, Reactive Lasna and Unichain Sepolia use at most 1,000-block chunks. Each chunk is recorded independently, successful logs are retained when another chunk fails, and displayed completeness reflects every requested range. Queries run in parallel only across the three networks; chunks within each network are sequential. Activity events are deduplicated by transaction hash and log index (namespaced by network). It has no wallet connector and exposes no transaction methods. Public RPC rate limits and browser CORS policy may make a chain appear unavailable; that state is shown as offline/checking rather than treated as a successful read.

The deployed testnet addresses and RPC URLs are in `src/config.ts`. This small static dashboard keeps its address list there instead of importing `../deployments/testnet.json`: the manifest sits above Vite's app root, so importing it couples dev-server file access and the browser build to a parent-directory deployment artifact for little benefit. Keep the public addresses in `config.ts` synchronized with the deployment manifest when deployments change. Do not add keys or credentials to the frontend: all Vite client code is public.

## Brand assets

- `public/aegis-mark.svg` — standalone shield/signal mark and favicon.
- `public/aegis-horizontal.svg` — horizontal mark and wordmark.
