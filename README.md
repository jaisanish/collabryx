# Collabryx — Real-Time Collaborative Code Editor

A full-stack collaborative coding platform where multiple developers write, edit, and execute code together in real time. Built with **React**, **Node.js/Express**, **MongoDB**, **Socket.IO**, and **Docker**.

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Project Structure](#project-structure)
- [Deep Dive: Backend](#deep-dive-backend)
- [Deep Dive: Frontend](#deep-dive-frontend)
- [API Reference](#api-reference)
- [Local Development](#local-development)
- [AWS Deployment Guide](#aws-deployment-guide)
- [EC2 Access & Management](#ec2-access--management)
- [Environment Variables](#environment-variables)

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                        CLIENT (Browser)                         │
│  React + Vite + TailwindCSS + Monaco Editor + Three.js          │
│                                                                 │
│  ┌──────────┐  ┌──────────┐  ┌───────────┐  ┌───────────────┐  │
│  │  Login/  │  │Dashboard │  │ Workspace │  │  Features     │  │
│  │  Signup  │  │  Page    │  │  Editor   │  │  Page         │  │
│  └────┬─────┘  └────┬─────┘  └─────┬─────┘  └───────────────┘  │
│       │              │              │                            │
│       ▼              ▼              ▼                            │
│  ┌──────────────────────────────────────┐                       │
│  │  Axios API Layer (/api/*)            │  ← JWT auto-injected  │
│  │  Socket.IO Client (WebSocket)        │  ← real-time sync     │
│  └──────────────┬───────────────────────┘                       │
└─────────────────┼───────────────────────────────────────────────┘
                  │
          ┌───────▼────────┐
          │   Nginx (80)   │  ← Reverse proxy + static file server
          │  /api/* → :3000│
          │  /socket.io/*  │
          │  /* → dist/    │
          └───────┬────────┘
                  │
┌─────────────────▼───────────────────────────────────────────────┐
│                    SERVER (Node.js :3000)                        │
│  Express + Socket.IO + Mongoose                                 │
│                                                                 │
│  ┌─────────┐  ┌───────────┐  ┌──────────┐  ┌────────────────┐  │
│  │  Auth   │  │ Workspace │  │ Snapshot │  │   Executor     │  │
│  │ Routes  │  │  Routes   │  │  Routes  │  │   Routes       │  │
│  └────┬────┘  └─────┬─────┘  └────┬─────┘  └───────┬────────┘  │
│       │             │              │                │            │
│       ▼             ▼              ▼                ▼            │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │              Controllers (Business Logic)                │   │
│  └──────────────────────────┬───────────────────────────────┘   │
│                             │                                   │
│          ┌──────────────────┼──────────────────┐                │
│          ▼                  ▼                  ▼                │
│   ┌────────────┐    ┌─────────────┐    ┌─────────────┐         │
│   │  MongoDB   │    │  Socket.IO  │    │   Docker    │         │
│   │  (Atlas)   │    │  (Events)   │    │ Containers  │         │
│   │            │    │             │    │ (Sandboxed) │         │
│   │ Users      │    │ join-room   │    │ node:alpine │         │
│   │ Workspaces │    │ code-change │    │ python:alp  │         │
│   │ Snapshots  │    │ lang-change │    │ java:jdk    │         │
│   └────────────┘    └─────────────┘    │ g++:alpine  │         │
│                                        └─────────────┘         │
└─────────────────────────────────────────────────────────────────┘
```

### Tech Stack

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Frontend | React 18 + Vite | SPA framework + fast bundler |
| Editor | Monaco Editor | VS Code-grade code editing |
| Styling | TailwindCSS | Utility-first CSS |
| 3D Background | Three.js (react-three-fiber) | Interactive particle network |
| Animations | Framer Motion | Page transitions + micro-animations |
| HTTP Client | Axios | API calls with JWT interceptor |
| Real-time | Socket.IO (client) | WebSocket-based live sync |
| Backend | Express 5 (TypeScript) | REST API server |
| Real-time | Socket.IO (server) | Broadcast code/language changes |
| Database | MongoDB Atlas (Mongoose) | Document storage for users, workspaces, snapshots |
| Auth | JWT + bcrypt | Stateless token auth + password hashing |
| Code Exec | Docker | Sandboxed container execution |
| Proxy | Nginx | Reverse proxy, static serving, WebSocket upgrade |
| Process Mgr | PM2 | Auto-restart, logging, startup on boot |

### Data Flow

1. **HTTP Flow**: Browser → Nginx (:80) → Express (:3000) → MongoDB Atlas
2. **WebSocket Flow**: Browser ↔ Nginx (upgrade) ↔ Socket.IO (:3000)
3. **Code Execution Flow**: Browser → API → `docker run` (sandboxed) → stdout/stderr → Browser

---

## Project Structure

```
collabryx/
├── backend/                    # Node.js/Express API server
│   ├── src/
│   │   ├── server.ts           # Entry point: Express + Socket.IO + MongoDB
│   │   ├── config/             # (Reserved for future config modules)
│   │   ├── controllers/
│   │   │   ├── authController.ts       # Signup + Login logic
│   │   │   ├── workspaceController.ts  # CRUD for workspaces
│   │   │   ├── snapshotController.ts   # Save/restore/delete snapshots
│   │   │   └── executorController.ts   # Docker-based code execution
│   │   ├── middlewares/
│   │   │   └── authMiddleware.ts       # JWT verification middleware
│   │   ├── models/
│   │   │   ├── User.ts         # Mongoose schema: name, email, passwordHash
│   │   │   ├── Workspace.ts    # Mongoose schema: name, code, members, joinCode
│   │   │   └── Snapshot.ts     # Mongoose schema: workspaceId, name, code
│   │   └── routes/
│   │       ├── authRoutes.ts       # POST /signup, /login, GET /me
│   │       ├── workspaceRoutes.ts  # Full workspace CRUD
│   │       ├── snapshotRoutes.ts   # Snapshot CRUD
│   │       └── executorRoutes.ts   # POST /execute
│   ├── .env                    # Environment variables (MONGO_URI, JWT_SECRET, PORT)
│   ├── package.json
│   └── tsconfig.json
│
├── frontend/                   # React SPA (Vite)
│   ├── public/
│   │   ├── favicon.png         # Browser tab icon
│   │   └── logo.png            # Navbar brand logo
│   ├── src/
│   │   ├── main.tsx            # React DOM entry point
│   │   ├── App.tsx             # Router + route guards
│   │   ├── App.css             # Root layout styles
│   │   ├── index.css           # Design system (CSS variables, Tailwind layers)
│   │   ├── services/
│   │   │   └── api.ts          # Axios instance with JWT interceptor
│   │   ├── components/
│   │   │   ├── Navbar.tsx          # Top nav (auth-aware, theme toggle)
│   │   │   ├── Hero.tsx            # Landing page hero section
│   │   │   ├── CodeMockup.tsx      # Animated code typing widget
│   │   │   ├── Background3D.tsx    # Three.js particle network
│   │   │   ├── AvatarDropdown.tsx  # User menu (profile, settings, logout)
│   │   │   └── SettingsDrawer.tsx  # Side drawer for profile/theme settings
│   │   └── pages/
│   │       ├── Home.tsx            # Landing page (Hero)
│   │       ├── Features.tsx        # Feature showcase
│   │       ├── Login.tsx           # Login form
│   │       ├── Signup.tsx          # Registration form
│   │       ├── Dashboard.tsx       # Workspace list + create/join modals
│   │       └── WorkspaceEditor.tsx # Monaco editor + Socket.IO + execution
│   ├── package.json
│   └── vite.config.ts
│
├── deploy/                     # Production deployment configs
│   ├── deploy.sh               # One-script AWS setup (Docker, Node, Nginx, PM2)
│   ├── ecosystem.config.js     # PM2 process configuration
│   ├── nginx.conf              # Nginx reverse proxy + WebSocket config
│   └── SETUP_GUIDE.md          # Deployment notes
│
├── .env.example                # Template for environment variables
├── .gitignore
└── package.json                # Root: `npm run dev` runs both frontend + backend
```

---

## Deep Dive: Backend

### Entry Point — `server.ts`

The server boots in this order:

1. **Load environment** — `dotenv.config()` reads `.env` for `MONGO_URI`, `JWT_SECRET`, `PORT`
2. **Create Express app** — standard middleware: `cors()` (cross-origin), `express.json()` (body parsing)
3. **Create HTTP server** — wraps Express so Socket.IO can bind to it
4. **Mount routes** — 4 route groups under `/api/auth`, `/api/workspaces`, `/api/snapshots`, `/api/execute`
5. **Initialize Socket.IO** — listens for `connection` events, then handles 3 real-time events per socket:
   - `join-workspace` — puts the socket into a room identified by workspace ID
   - `code-change` — broadcasts new code to all other users in the room, persists to MongoDB
   - `language-change` — broadcasts language switch, persists to MongoDB
6. **Connect to MongoDB** — via Mongoose, then starts listening on port 3000 (production) or 5000 (dev)

### Authentication System

**Model (`User.ts`):**
- `name` (String, required)
- `email` (String, required, unique) — prevents duplicate accounts
- `passwordHash` (String, required) — **never** stores plaintext passwords
- `createdAt` (Date, auto)

**Middleware (`authMiddleware.ts`):**
- Intercepts every protected request
- Extracts `Bearer <token>` from the `Authorization` header
- Calls `jwt.verify()` with the server's secret key
- On success: attaches decoded payload (`{ userId }`) to `req.user`, calls `next()`
- On failure: returns `401 Unauthorized` immediately

**Signup flow (`authController.ts → signup`):**
```
Client POST { name, email, password }
  → Validate fields exist
  → Check email uniqueness in DB
  → bcrypt.hash(password, 10) → passwordHash
  → User.create({ name, email, passwordHash })
  → jwt.sign({ userId }, secret, { expiresIn: '1d' })
  → Return { token, user }
```

**Login flow (`authController.ts → login`):**
```
Client POST { email, password }
  → Find user by email (generic error if not found — prevents email enumeration)
  → bcrypt.compare(password, user.passwordHash)
  → If match: jwt.sign({ userId }) → Return { token, user }
  → If no match: 401 "Invalid email or password"
```

### Workspace System

**Model (`Workspace.ts`):**
- `name` — display name
- `description` — optional
- `joinCode` — unique 6-char alphanumeric code (e.g., `A3X9K2`)
- `language` — current editor language (default: `javascript`)
- `code` — the live source code content
- `members` — array of User ObjectIds who have joined
- `createdBy` — ObjectId of the creator (has special permissions)

**Controller operations (`workspaceController.ts`):**

| Function | Route | Logic |
|----------|-------|-------|
| `createWorkspace` | `POST /api/workspaces` | Generates random joinCode, creates workspace, adds creator as first member |
| `getWorkspace` | `GET /api/workspaces/:id` | Returns full workspace data for the editor |
| `getUserWorkspaces` | `GET /api/workspaces` | Finds all workspaces where user is in `members` array |
| `joinWorkspace` | `POST /api/workspaces/join` | Looks up workspace by joinCode, adds user to members if not already present |
| `deleteWorkspace` | `DELETE /api/workspaces/:id` | Creator-only. Removes the workspace entirely |
| `leaveWorkspace` | `POST /api/workspaces/:id/leave` | Removes user from members. If creator + sole member → deletes workspace. If creator + others → requires ownership transfer |
| `regenerateJoinCode` | `PATCH /api/workspaces/:id/regenerate-code` | Creator-only. Generates new 6-char code, invalidates old one |

### Snapshot System

**Model (`Snapshot.ts`):**
- `workspaceId` — reference to parent workspace
- `name` — user-given name (e.g., "Before refactor")
- `code` — frozen copy of workspace code at save time
- `savedAt` — timestamp

**Controller operations (`snapshotController.ts`):**

All operations verify the requesting user is a workspace member via `checkMembership()`.

| Function | Route | Logic |
|----------|-------|-------|
| `saveSnapshot` | `POST /api/snapshots` | Reads current `workspace.code`, saves as new Snapshot |
| `getSnapshots` | `GET /api/snapshots/:workspaceId` | Lists all snapshots for a workspace, sorted newest-first |
| `restoreSnapshot` | `POST /api/snapshots/:snapshotId/restore` | Overwrites `workspace.code` with snapshot's frozen code |
| `deleteSnapshot` | `DELETE /api/snapshots/:snapshotId` | Removes snapshot document |

### Code Execution Engine

**How it works (`executorController.ts`):**

When a user clicks "Run Code", the backend spawns a **Docker container** with strict security limits:

```
docker run -i --rm \
  --memory=64m          # Max 64MB RAM (prevents OOM attacks)
  --cpus=0.5            # Half a CPU core (prevents CPU pinning)
  --network=none        # No internet access (prevents data exfiltration)
  --pids-limit=64       # Max 64 processes (prevents fork bombs)
  <image> <command>
```

**Supported languages:**

| Language | Docker Image | Execution Method |
|----------|-------------|------------------|
| JavaScript | `node:18-alpine` | `node -e <code>` |
| Python | `python:3-alpine` | `python3 -c <code>` |
| Java | `eclipse-temurin:17-jdk-alpine` | Extract class name → `javac` → `java` |
| C++ | `frolvlad/alpine-gxx` | Write to `main.cpp` → `g++` → `./main` |
| Text | `busybox` | `echo <code>` |

**Security features:**
- **10-second timeout** — kills hung/infinite processes
- **stdin piping** — user input is written to container stdin
- **stdout/stderr capture** — streamed back to client with execution time
- **Auto-cleanup** — `--rm` flag removes container filesystem after exit

---

## Deep Dive: Frontend

### Routing & Auth Guards (`App.tsx`)

```
/              → Home (GuestRoute — redirects to /dashboard if logged in)
/features      → Features (public)
/login         → Login (GuestRoute)
/signup        → Signup (GuestRoute)
/dashboard     → Dashboard (ProtectedRoute — redirects to /login if not logged in)
/workspace/:id → WorkspaceEditor (ProtectedRoute)
```

**Guard pattern:** Checks `localStorage.getItem('collabryx_token')`. If token exists → user is authenticated.

### API Service Layer (`api.ts`)

```typescript
const api = axios.create({ baseURL: '/api' });

// Interceptor auto-injects JWT on every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('collabryx_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
```

Uses relative `/api` base URL — in production, Nginx proxies this to the backend on port 3000.

### Key Pages

**WorkspaceEditor.tsx** (most complex page):
1. Fetches workspace data via API on mount
2. Opens Socket.IO connection, joins workspace room
3. Renders Monaco Editor with the workspace code
4. On local edit → emits `code-change` to server → server broadcasts to all others
5. On remote `code-change` event → updates editor (with `isExternalChange` flag to prevent echo loops)
6. "Run Code" button → `POST /api/execute` with code + language + optional stdin input
7. Console panel slides up from bottom showing output, errors, and execution time
8. Snapshot sidebar on the right: save/restore/delete code snapshots

**Dashboard.tsx:**
- Lists all workspaces where user is a member
- Create workspace modal (name + description)
- Join workspace modal (enter 6-char join code)
- Delete/Leave workspace with confirmation

### Components

- **Background3D** — Three.js scene with 120 floating particles connected by lines when nearby. Particles react to mouse movement. Creates the "neural network" aesthetic.
- **CodeMockup** — Animated typing/untyping effect for decorative code blocks on login/signup pages.
- **AvatarDropdown** — User initial in a gradient circle. Opens dropdown with Profile/Settings/Logout.
- **SettingsDrawer** — Side panel with profile editing (display name) and theme toggle (dark/light).
- **Navbar** — Fixed floating nav bar. Shows brand logo, theme toggle, auth buttons (guest) or avatar (logged in). Hides completely on workspace editor pages.

---

## API Reference

All routes except auth require `Authorization: Bearer <jwt_token>` header.

| Method | Endpoint | Auth | Request Body | Response |
|--------|----------|------|-------------|----------|
| `POST` | `/api/auth/signup` | No | `{ name, email, password }` | `{ token, user }` |
| `POST` | `/api/auth/login` | No | `{ email, password }` | `{ token, user }` |
| `GET` | `/api/auth/me` | Yes | — | `{ user }` |
| `GET` | `/api/workspaces` | Yes | — | `{ workspaces[] }` |
| `POST` | `/api/workspaces` | Yes | `{ name, description? }` | `{ workspace }` |
| `GET` | `/api/workspaces/:id` | Yes | — | `{ workspace }` |
| `POST` | `/api/workspaces/join` | Yes | `{ joinCode }` | `{ workspace }` |
| `DELETE` | `/api/workspaces/:id` | Yes | — | `{ message }` |
| `POST` | `/api/workspaces/:id/leave` | Yes | `{ newOwnerId? }` | `{ message }` |
| `PATCH` | `/api/workspaces/:id/regenerate-code` | Yes | — | `{ joinCode }` |
| `POST` | `/api/snapshots` | Yes | `{ workspaceId, name }` | `{ snapshot }` |
| `GET` | `/api/snapshots/:workspaceId` | Yes | — | `{ snapshots[] }` |
| `POST` | `/api/snapshots/:snapshotId/restore` | Yes | — | `{ restoredCode }` |
| `DELETE` | `/api/snapshots/:snapshotId` | Yes | — | `{ message }` |
| `POST` | `/api/execute` | Yes | `{ code, language, input? }` | `{ output, executionTime, error }` |

---

## Local Development

### Prerequisites
- Node.js v20+
- MongoDB Atlas account (free tier works)
- Docker Desktop (for code execution feature)

### Steps

```bash
# 1. Clone the repository
git clone https://github.com/jaisanish/collabryx.git
cd collabryx

# 2. Install all dependencies (root + frontend + backend)
npm run install:all

# 3. Configure backend environment
cp .env.example backend/.env
# Edit backend/.env with your MongoDB URI and JWT secret:
#   MONGO_URI=mongodb+srv://<user>:<pass>@cluster.mongodb.net/collabryx
#   JWT_SECRET=your_secret_key
#   PORT=5000

# 4. Start both frontend and backend in development mode
npm run dev
# Frontend: http://localhost:5173 (Vite dev server)
# Backend:  http://localhost:5000 (Express + Socket.IO)
```

> **Note:** For code execution to work locally, Docker must be running and accessible at `/usr/bin/docker`.

---

## AWS Deployment Guide

### Phase 1: AWS Account + EC2 Instance

1. Sign up at [aws.amazon.com](https://aws.amazon.com/) (Free Tier includes `t2.micro`/`t3.micro`)
2. Go to **EC2 → Launch Instance**:
   - **Name:** `Collabryx-Server`
   - **OS:** Ubuntu 22.04 LTS (64-bit x86)
   - **Instance type:** `t2.micro` (Free Tier)
   - **Key pair:** Create `collabryx-key` (.pem) — **save this file, you can only download it once**
   - **Security Groups:** Allow **SSH (22)** + **HTTP (80)**
3. Launch and note the **Public IPv4 address**

### Phase 2: Connect via SSH

```bash
# Set key permissions (required — SSH refuses insecure keys)
chmod 400 collabryx-key.pem

# Connect to your server
ssh -i "collabryx-key.pem" ubuntu@16.16.68.190
```

### Phase 3: Deploy

```bash
# Clone your repo on the server
git clone https://github.com/jaisanish/collabryx.git
cd collabryx

# Create the backend .env file
nano backend/.env
# Paste:
#   MONGO_URI=mongodb+srv://<user>:<pass>@cluster.mongodb.net/collabryx
#   JWT_SECRET=your_secret_key
#   PORT=5000
# Save: Ctrl+O → Enter → Ctrl+X

# Run the deployment script
chmod +x deploy/deploy.sh
./deploy/deploy.sh
```

**What `deploy.sh` does (in order):**
1. Installs system packages: `curl`, `git`, `nginx`, `build-essential`
2. Creates 2GB swap file (prevents OOM during `npm run build` on low-memory instances)
3. Installs Docker Engine + adds `ubuntu` user to docker group
4. Pre-pulls all language Docker images (node, python, java, g++, busybox)
5. Installs Node.js v20 LTS
6. Installs PM2 globally
7. Builds backend (`tsc` → compiles TypeScript to `dist/`)
8. Builds frontend (`vite build` → static files to `dist/`)
9. Copies `nginx.conf` to `/etc/nginx/sites-available/default`
10. Starts backend with PM2, saves process list, configures auto-start on reboot

### Phase 4: Verify

Visit `http://16.16.68.190` in your browser.

---

## EC2 Access & Management

### SSH into your server
```bash
ssh -i "collabryx-key.pem" ubuntu@16.16.68.190
```

### Common management commands
```bash
# View backend logs
pm2 logs collabryx-backend --lines 50

# Restart backend after code changes
pm2 restart collabryx-backend

# Check backend status
pm2 status

# Check if Docker is running
sudo systemctl status docker

# Test Docker permissions
docker ps

# Check Nginx status
sudo systemctl status nginx

# View Nginx error logs
sudo tail -f /var/log/nginx/error.log
```

### Redeploy after code changes
```bash
# On your local machine:
git add .
git commit -m "your changes"
git push origin main

# On the EC2 server:
cd ~/collabryx
git pull origin main

# Rebuild backend
cd backend && npm run build && cd ..

# Rebuild frontend (if frontend changed)
cd frontend && npm run build && cd ..

# Restart
pm2 restart collabryx-backend
```

### Fix Docker socket permissions (if code execution fails)
```bash
# This is the most common issue after a server reboot
sudo chmod 666 /var/run/docker.sock
```

---

## Environment Variables

Create `backend/.env` with:

```env
# MongoDB connection string (get from MongoDB Atlas dashboard)
MONGO_URI=mongodb+srv://<user>:<password>@cluster.mongodb.net/collabryx

# Secret key for signing JWT tokens (use any random string)
JWT_SECRET=your_super_secret_jwt_key_here

# Port for the backend server
# Use 5000 for local development, 3000 for production (PM2 overrides this)
PORT=5000
```

> **Important:** Add your EC2's public IP to MongoDB Atlas → Network Access → IP Allowlist.

---

## Key Design Decisions (Interview Talking Points)

1. **Why Socket.IO over plain WebSockets?** — Built-in room management (`socket.join(workspaceId)`) makes broadcasting to specific workspace members trivial. Auto-reconnection and fallback to long-polling for reliability.

2. **Why Docker for code execution?** — Complete process isolation. Each execution runs in a fresh container with no network, limited memory/CPU, and auto-cleanup. Prevents malicious code from affecting the host.

3. **Why JWT over sessions?** — Stateless authentication scales horizontally. No server-side session storage needed. Token contains the userId payload, verified on each request via the middleware.

4. **Why Monaco Editor?** — Same editor engine as VS Code. Provides syntax highlighting, autocomplete, and keybindings that developers expect. Loaded via CDN through `@monaco-editor/react`.

5. **Why Nginx reverse proxy?** — Serves static frontend files at native speed, handles WebSocket protocol upgrades for Socket.IO, and proxies API calls to the Node.js backend — all on port 80.

6. **Why PM2?** — Production process manager that auto-restarts on crash, provides log management, and configures systemd startup so the app survives server reboots.

7. **Why Mongoose over raw MongoDB driver?** — Schema validation at the application layer, TypeScript interfaces for type safety, and built-in query helpers (`findById`, `findByIdAndUpdate`).
