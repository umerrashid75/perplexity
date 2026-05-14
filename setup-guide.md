# Perplexity Clone Setup Guide

This guide will help you set up the remaining configurations for the Perplexity clone.

## 1. Supabase (Authentication)

Supabase is used for user authentication.

1.  **Create a Project**: Go to [Supabase](https://supabase.com/) and create a new project.
2.  **Get API Keys**:
    - Go to **Project Settings** > **API**.
    - Copy the **Project URL**.
    - Copy the **`anon` public** key (for the frontend).
    - Copy the **`service_role` secret** key (for the backend).
3.  **Authentication Settings**:
    - Go to **Authentication** > **Providers**.
    - Ensure **Email** is enabled.
    - (Optional) Disable "Confirm Email" if you want to test quickly without email verification.

## 2. Upstash (Chat Persistence)

Upstash Vector is used to store chat history.

1.  **Create a Vector Index**: Go to [Upstash Console](https://console.upstash.com/vector).
2.  **Configuration**:
    - Create a new index.
    - Choose any region.
    - **Dimensions**: The current code uses the chat title as data, so the dimension doesn't strictly matter for the current "KV-style" usage, but usually, 768 or 1536 is standard for LLM embeddings. For now, any setting is fine as the code uses `upsert` with metadata.
3.  **Get API Keys**:
    - Copy the **Vector REST URL**.
    - Copy the **Vector REST Token**.

## 3. Tavily (Search)

Tavily is the search engine that provides the context for the LLM.

1.  **Get API Key**: Go to [Tavily](https://tavily.com/) and sign up for an API key.
2.  **Limit Usage**: The "Basic" search depth is usually enough and cheaper/faster.

## 4. Groq (LLM)

Groq provides the lightning-fast LLM inference.

1.  **Get API Key**: Go to [Groq Console](https://console.groq.com/keys) and create an API key.

## 5. Environment Variables

Create `.env` files in both `backend` and `frontend` directories (or use the root `.env` if using the workspace setup).

### Backend (`backend/.env`)
```env
TAVILY_API_KEY=your_tavily_key
GROQ_GATEWAY=your_groq_key
UPSTASH_VECTOR_REST_URL=your_upstash_url
UPSTASH_VECTOR_REST_TOKEN=your_upstash_token
SUPABASE_URL=your_supabase_url
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
```

### Frontend (`frontend/.env`)
```env
VITE_API_BASE=http://localhost:3000
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

## 6. Running the Project

Once the variables are set:

1.  Install dependencies: `pnpm install`
2.  Run dev server: `pnpm dev`
