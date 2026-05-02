# Perplexity Clone — Backend

Express server that performs web search (Tavily) and streams an LLM-generated answer (Groq) back as Server-Sent Events.

## Setup

```bash
bun install
```

Create `.env` with:

```
TAVILY_API_KEY=tvly-...
GROQ_GATEWAY=gsk_...
PORT=3000           # optional
```

## Run

```bash
bun run dev      # auto-reload
bun run start    # one-shot
bun run typecheck
```

## Endpoints

### `GET /health`
Returns `{ "status": "ok", "model": "<model id>" }`.

### `POST /perplexity_ask`

Request body:
```json
{ "query": "your question here" }
```

Response: `text/event-stream` with named events.

| Event     | Payload                                   | When                                 |
|-----------|-------------------------------------------|--------------------------------------|
| `sources` | `[{ title, url, content, score }, ...]`   | Once, right after Tavily returns     |
| `chunk`   | `"<text>"` (a partial of the LLM output)  | Repeatedly while the LLM streams     |
| `done`    | `{ "ok": true }`                          | Once, at the end of a successful run |
| `error`   | `{ "message": "..." }`                    | Only on failure                      |

The concatenation of all `chunk` payloads forms the full LLM response, which is wrapped in `<ANSWER>...</ANSWER><FOLLOW_UPS><question>...</question>...</FOLLOW_UPS>` tags (see `prompt.ts`). The frontend parses those tags out of the assembled string.

### Test with curl

```bash
curl -N -X POST http://localhost:3000/perplexity_ask \
  -H "Content-Type: application/json" \
  -d '{"query":"who won the latest super bowl"}'
```

## Stack

- Bun + Express 5
- `ai` (Vercel AI SDK v6) + `@ai-sdk/groq` for streaming generation
- `@tavily/core` for web search
- `zod` for env + request validation
- `cors` for cross-origin frontend access

## Model

Currently `llama-3.3-70b-versatile` via Groq (free tier). Change `GROQ_MODEL` in `index.ts` to swap.
