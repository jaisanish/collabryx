# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Install everything (root + frontend + backend)
npm run install:all

# Run frontend (Vite, :5173) and backend (nodemon, :5000) concurrently
npm run dev

# Backend only, from backend/
npm run dev        # nodemon src/server.ts
npm run build       # tsc -> dist/
npm run start        # node dist/server.js (production)

# Frontend only, from frontend/
npm run dev          # vite dev server
npm run build         # tsc -b && vite build
npm run lint            # eslint .
npm run preview          # preview production build
```

There is no test suite configured in either package (`backend`'s `test` script is a stub). Don't assume Jest/Vitest exists — check before writing tests.

Code execution (the "Run Code" feature) requires Docker to be running locally and accessible at `/usr/bin/docker`.

Backend needs `backend/.env` (copy from `.env.example`) with `MONGO_URI`, `JWT_SECRET`, `PORT` (5000 locally, 3000 in production via PM2).

## Architecture

Full-stack real-time collaborative code editor: React/Vite frontend, Express 5 + Socket.IO backend, MongoDB Atlas via Mongoose, Docker for sandboxed code execution. In production, Nginx reverse-proxies `/api/*` and `/socket.io/*` to the Node backend and serves the built frontend; PM2 keeps the backend alive.

### Backend (`backend/src`)

- `server.ts` — entry point. Loads env, creates Express app (`cors`, `express.json`), wraps it in an HTTP server for Socket.IO, mounts the four route groups, and wires up Socket.IO handlers directly (not in a separate module): `join-workspace` (joins a room by workspace ID), `code-change` and `language-change` (broadcast to the room and persist to MongoDB).
- `routes/` → `controllers/` → `models/` is a standard layered structure, one file per resource: auth, workspace, snapshot, executor.
- `middlewares/authMiddleware.ts` — verifies `Bearer <jwt>`, attaches `{ userId }` to `req.user`, or 401s. Every route except `/api/auth/signup` and `/api/auth/login` requires this.
- **Workspace model** carries the live `code` and `language` fields directly (not just metadata) — the workspace document *is* the shared editor state. `joinCode` is a random 6-char code used to join without an invite link. `createdBy` has creator-only permissions (delete, regenerate join code); `leaveWorkspace` requires ownership transfer if the creator leaves a non-empty workspace.
- **Snapshot model** is a frozen copy of `workspace.code` at a point in time. All snapshot operations check workspace membership before acting.
- **Executor controller** (`executorController.ts`) is the security-sensitive core: for each supported language (JS, Python, Java, C++, plain text) it spawns `docker run` with `--memory=64m --cpus=0.5 --network=none --pids-limit=64`, a 10s timeout, stdin piping, and `--rm` cleanup. Any change to supported languages or execution flags touches this file only. Treat this as the trust boundary for arbitrary user code — do not relax the container flags without deliberate justification.

### Frontend (`frontend/src`)

- `App.tsx` — router with two guard types: `GuestRoute` (redirects to `/dashboard` if a JWT is present) and `ProtectedRoute` (redirects to `/login` if not). Auth state is just `localStorage.getItem('collabryx_token')`, no context/store.
- `services/api.ts` — single Axios instance (`baseURL: '/api'`) with a request interceptor that injects the JWT from localStorage. All API calls should go through this instance so auth stays consistent.
- `pages/WorkspaceEditor.tsx` is the most complex page: fetches the workspace, opens a Socket.IO connection and joins the workspace room, renders Monaco bound to `workspace.code`, emits `code-change`/`language-change` on local edits, and applies remote events using an `isExternalChange` flag to avoid echo loops. Code execution goes through `POST /api/execute`; results (stdout/stderr/execution time) render in a console panel.
- `components/Background3D.tsx` — Three.js/react-three-fiber particle network used as decorative background; not part of app logic, safe to ignore unless working on visual/landing-page changes.
- Navbar is hidden entirely on workspace editor routes (full-screen editor experience).

### Real-time sync model

Socket.IO events are handled inline in `server.ts`, not in a dedicated module — when adding a new real-time event, add it there alongside `join-workspace`/`code-change`/`language-change`, and remember to both broadcast to the room *and* persist to MongoDB (the DB is the source of truth on page reload; sockets are for live propagation only).

### Deployment (`deploy/`)

`deploy.sh` is a one-shot AWS EC2 provisioning script (installs Docker, Node 20, PM2, Nginx, pulls language images, builds both apps, configures Nginx from `deploy/nginx.conf`, starts the backend under PM2). `ecosystem.config.js` is the PM2 process config. Changes to ports, env var names, or the Nginx proxy paths need corresponding updates in `deploy/nginx.conf` and `deploy/ecosystem.config.js`.
