# Real-Time AI Support Chatbot (Angular 20 + Socket.IO + Ollama)

A real-time chat widget and backend connecting an **Angular 20** frontend to a locally hosted **Ollama** LLM over **Socket.IO**, keeping conversation prompts on local hardware instead of external cloud APIs. Includes a human-representative handoff trigger, session history, typing indicators, and backend security/diagnostics routes.

## Architecture

- **Frontend (`frontend/`):** Angular 20 standalone TypeScript app (`ChatComponent` + `ChatService`) using `socket.io-client` with WebSocket transport and polling fallback, message timestamps, avatars, and automatic session initialization.
- **Backend (`backend/`):** Node.js + Express + Socket.IO server with `helmet` security headers, `express-rate-limit` (100 req / 15 min on `/api/`), UUID session management with 24-hour TTL cleanup, a 6-message sliding context window for Ollama (`tinyllama` / `llama3` via `http://localhost:11434/api/generate`), graceful shutdown (`SIGTERM`/`SIGINT`), and human handoff (`rep_connected`) when a user asks for a representative.
- **Optional Persistence & Auth Modules (`backend/models/`, `backend/routes/`, `backend/middleware/`, `backend/config/`):** Mongoose schemas (`User`, `Session`, `Message`) and bcrypt/JWT auth routes included for extending the in-memory server with MongoDB persistence.

## Repository Layout

```text
Real-Time_Response_Chatbots/
├── backend/
│   ├── server.js              # Express + Socket.IO + Ollama server and diagnostics
│   ├── package.json
│   ├── config/db.js           # Optional MongoDB connection helper
│   ├── middleware/            # Optional JWT auth middleware
│   ├── models/                # Optional Mongoose schemas (User, Session, Message)
│   └── routes/auth.js         # Optional register/login endpoints
├── frontend/
│   ├── angular.json
│   ├── package.json
│   └── src/
│       ├── app/components/chat-widget/   # Standalone Angular chat widget
│       ├── app/services/chat.service.ts  # Socket.IO client service
│       └── assets/                       # User, AI, and rep avatars
├── LICENSE                    # MIT License
└── README.md
```

## Quick Start

### 1. Start Ollama Locally

Install [Ollama](https://ollama.com/) and pull a lightweight model:

```bash
ollama pull tinyllama
ollama serve
```

*(Override the default model or host with `OLLAMA_MODEL` and `OLLAMA_BASE_URL` in `backend/.env`.)*

### 2. Start the Backend (Terminal 1)

```bash
cd backend
npm install
npm start
```

Runs at `http://localhost:3000`.

### 3. Start the Angular Frontend (Terminal 2)

```bash
cd frontend
npm install
npm start
```

Open `http://localhost:4200`. Typing a message containing `human` or `representative` triggers the `rep_connected` handoff event.

## Socket.IO Events

| Direction | Event | Payload / Behavior |
| :--- | :--- | :--- |
| Client -> Server | `start_session` | `{ userId? }` — creates or resumes session, returns `session_started` and `chat_history` |
| Client -> Server | `get_history` | `{ sessionId, limit?, offset? }` — emits paginated `chat_history` |
| Client -> Server | `send_message` | `{ sessionId, sender, text }` — relays message, emits `ai_typing` + Ollama reply (or `rep_connected` handoff) |
| Client -> Server | `typing` | `{ sessionId, isTyping }` — broadcasts `user_typing` to other connected clients |
| Server -> Client | `new_message` | `{ sessionId, sender, text, timestamp }` |
| Server -> Client | `rep_connected` | `{ sessionId, repId, name }` |

## REST Diagnostics Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Server uptime, memory, active sessions, and Ollama connectivity/latency |
| `GET` | `/available-models` | Lists models currently pulled in local Ollama (`/api/tags`) |
| `GET` | `/test-ollama` | Sends a quick smoke-test prompt to the configured Ollama model |

## License

Licensed under the [MIT License](LICENSE).
