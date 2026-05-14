# Perplexity Clone — Frontend

React + Vite UI for the Perplexity-style search/chat app.

## Setup

```bash
npm install
```

Create `frontend/.env` with:

```
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGciOi...        # anon (public) key
VITE_API_BASE=http://localhost:3000          # optional, defaults to localhost:3000
```

If `VITE_SUPABASE_*` is not set, the app runs in guest-only mode (chats stored in `localStorage` only).

## Run

```bash
npm run dev
npm run build
```

## Modes

- **Guest** — chats persist only in `localStorage` under the key `perplexity.guest.chats`. No data leaves the browser beyond the actual `/perplexity_ask` request.
- **Signed in** — chats persist server-side in Upstash Vector via the backend, scoped to your Supabase user. Available across devices once you sign in.

## Supabase project setup (one-time)

1. Create a free project at [supabase.com](https://supabase.com).
2. **Authentication → Providers → Email**: enable. For an MVP, optionally disable "Confirm email" so signups can log in immediately.
3. Project Settings → API: copy the **URL** and **anon public** key into `frontend/.env`. Copy the **service_role** key into `backend/.env`.

## Stack

- React 19 + Vite 8 + TypeScript
- `@supabase/supabase-js` (auth + JWT)
- `framer-motion`, `lucide-react`, `markdown-to-jsx`
