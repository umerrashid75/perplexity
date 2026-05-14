# Perplexity Clone — Backend

Express server that performs web search (Tavily), streams an LLM-generated answer (Groq) back as Server-Sent Events, and persists per-user chat sessions to Upstash Vector.

## Setup

```bash
bun install
```

Create `backend/.env` with:

```
TAVILY_API_KEY=tvly-...
GROQ_GATEWAY=gsk_...

# Optional — enable signed-in chat persistence
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOi...           # service role, server-side only
UPSTASH_VECTOR_REST_URL=https://<vector>.upstash.io
UPSTASH_VECTOR_REST_TOKEN=...

PORT=3000
```

If `SUPABASE_*` is missing, auth is disabled and `/chats` routes return 401. If `UPSTASH_VECTOR_*` is missing, persistence is skipped (ask still works).

## Run

```bash
bun run dev        # auto-reload
bun run start      # one-shot
bun run typecheck
```

## Endpoints

### `GET /health`
`{ "status": "ok", "model": "...", "vectorDb": true, "auth": true }`

### Chat sessions (require `Authorization: Bearer <supabase-jwt>`)

| Method | Path           | Description                          |
|--------|----------------|--------------------------------------|
| GET    | `/chats`       | List the signed-in user's chats      |
| GET    | `/chats/:id`   | Fetch a single chat with full thread |
| DELETE | `/chats/:id`   | Delete a chat                        |

### `POST /perplexity_ask`

Auth optional. Body:
```json
{
  "chatId": "uuid-from-client",
  "query": "your question",
  "history": [{ "role": "user", "content": "earlier message" }]
}
```

Streams `text/event-stream`:

| Event       | Payload                                 |
|-------------|-----------------------------------------|
| `sources`   | `[{ title, url, content, score }, ...]` |
| `chunk`     | `"<partial text>"`                      |
| `followups` | `["question", ...]`                     |
| `done`      | `{ "ok": true, "chatId": "..." }`       |
| `error`     | `{ "message": "..." }`                  |

If the request includes a valid Supabase JWT, the backend upserts the **whole chat as a single vector** in Upstash (one vector per chatId, embedded by the chat's first message, full thread in metadata, namespaced by user). Guests are not persisted server-side.

## Storage model

Upstash Vector namespace per user: `user_<userIdNoDashes>`. One vector per chat:
- `id` = `chatId` (client-generated UUID)
- embedded data = chat title (= first user message, truncated to 200 chars)
- metadata = `{ title, messages, createdAt, updatedAt }`

This means **history is grouped by chat session**, not per-message.

## Stack

- Bun + Express 5
- `groq-sdk` (streaming completions)
- `@tavily/core` (web search)
- `@supabase/supabase-js` (JWT verification)
- `@upstash/vector` (chat persistence)
- `zod` (env + request validation)
