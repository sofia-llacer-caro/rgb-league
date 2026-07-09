# RGBLeague

Mobile-first multiplayer party game. A host photographs something (a wall, an object, whatever)
and taps a point on it; everyone else tries to guess that exact pixel's RGB value with blind
R/G/B sliders. Rounds run as a phase machine (setup → guessing → reveal) driven live over
Socket.IO, so every player's screen advances together when the host moves to the next phase.

## Run locally

```
npm install
npm run dev
```

This starts the Socket.IO backend on `http://localhost:3001` and the Vite dev server on
`http://localhost:5173`. Open the latter in a browser. To play with others on the same WiFi,
have them open `http://<your-LAN-IP>:5173` on their phones — the client auto-detects the host
machine's address in dev mode, no config needed.

Other scripts:
- `npm run server` — backend only
- `npm run client` — frontend only
- `npm run build` — production build of the client (outputs to `dist/`)
- `npm start` — runs the backend, which also serves `dist/` if present (used in production)

## Deploying

The frontend (static) and backend (a live Socket.IO process) are deployed separately, since
GitHub Pages only serves static files and can't run a persistent Node/Socket.IO server (no
long-lived WebSocket connections, no shared in-memory room state across invocations).

### 1. Backend on Render

- Push this repo to GitHub.
- On [Render](https://render.com), create a new **Blueprint** from the repo — it will pick up
  [render.yaml](render.yaml) automatically (build: `npm install`, start: `npm start`).
  Alternatively create a **Web Service** manually with the same build/start commands.
- Once deployed, note the service URL, e.g. `https://rgb-league-server.onrender.com`.
- Free tier sleeps after inactivity — first connection after idle can take ~30s to wake up.

### 2. Frontend on GitHub Pages

- In the repo's GitHub Settings → **Pages**, set Source to **GitHub Actions**.
- In Settings → **Secrets and variables → Actions → Variables**, add a repository variable
  `VITE_SERVER_URL` set to your Render backend URL from step 1.
- Push to `main` — [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml) builds
  the client with that backend URL baked in and publishes `dist/` to Pages automatically. Site is
  live at `https://<your-username>.github.io/rgb-league/`.
- This one needs the `/rgb-league/` subpath (GitHub Pages project sites aren't served from the
  domain root); the workflow sets that via `VITE_BASE_PATH`, already wired up in
  [vite.config.js](vite.config.js). If the repo is ever renamed, update that path in the workflow file.

### Alternative: Frontend on Vercel

Kept as a backup path if you ever want it instead of/alongside GitHub Pages:

- On [Vercel](https://vercel.com), **Add New → Project**, import this GitHub repo.
- Vercel auto-detects Vite via [vercel.json](vercel.json) (build: `npm run build`, output: `dist`)
  — no changes needed there; it serves from the domain root so the `VITE_BASE_PATH` override above
  doesn't apply here.
- In the project's **Settings → Environment Variables**, add `VITE_SERVER_URL` set to your Render
  backend URL from step 1.
- Deploy. Every push to `main` redeploys automatically. Site is live at
  `https://<your-project>.vercel.app`.
