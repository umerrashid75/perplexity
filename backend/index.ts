import express, { type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import { tavily } from "@tavily/core";
import Groq from "groq-sdk";
import { LRUCache } from "lru-cache";
import pino, { type Logger } from "pino";
import { SYSTEM_PROMPT, PROMPT_TEMPLATE } from "./prompt";
import { isAuthEnabled, optionalAuth, requireAuth } from "./auth";
import {
  type ChatMessage,
  type ChatSource,
  deleteChat,
  getChat,
  isVectorEnabled,
  listChats,
  upsertChat,
} from "./chats";

const log = pino({ level: process.env.LOG_LEVEL ?? "info" });

const env = z
  .object({
    TAVILY_API_KEY: z.string().min(1, "TAVILY_API_KEY is required"),
    GROQ_GATEWAY: z.string().min(1, "GROQ_GATEWAY is required"),
    PORT: z.string().default("3000"),
    CORS_ORIGINS: z.string().default("http://localhost:5173"),
    GROQ_FAST_MODEL: z.string().default("llama-3.1-8b-instant"),
    GROQ_PRO_MODEL: z.string().default("llama-3.3-70b-versatile"),
  })
  .parse(process.env);

const GROQ_MODEL = env.GROQ_FAST_MODEL;
const MAX_QUERY_LENGTH = 500;
const MAX_HISTORY_MESSAGES = 40;
const SSE_KEEPALIVE_MS = 15_000;

const tavilyClient = tavily({ apiKey: env.TAVILY_API_KEY });
const groq = new Groq({ apiKey: env.GROQ_GATEWAY });

const queryCache = new LRUCache<string, { sources: ChatSource[]; answer: string }>({
  max: 200,
  ttl: 5 * 60 * 1000,
});

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  sources: z
    .array(
      z.object({
        title: z.string(),
        url: z.string(),
        content: z.string(),
        score: z.number(),
      }),
    )
    .optional(),
});

const askSchema = z.object({
  query: z.string().trim().min(1, "query is required").max(MAX_QUERY_LENGTH),
  chatId: z.string().min(1).max(128),
  history: z.array(messageSchema).max(MAX_HISTORY_MESSAGES).default([]),
});

const app = express();
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "256kb" }));

const allowedOrigins = env.CORS_ORIGINS.split(",").map((o) => o.trim());
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      cb(new Error("Not allowed by CORS"));
    },
    credentials: true,
  }),
);

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user as { id?: string } | undefined)?.id ?? ipKeyGenerator(req.ip ?? "unknown"),
  message: { error: "Too many requests, please try again later." },
});

function sseEvent(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    model: GROQ_MODEL,
    vectorDb: isVectorEnabled(),
    auth: isAuthEnabled(),
  });
});

app.get("/chats", requireAuth, async (req: Request, res: Response) => {
  try {
    const chats = await listChats(req.user!.id);
    res.json(chats);
  } catch (err) {
    log.error({ err }, "[chats:list] error");
    res.status(500).json({ error: "Failed to list chats" });
  }
});

app.get("/chats/:id", requireAuth, async (req: Request, res: Response) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) {
    res.status(400).json({ error: "Missing chat id" });
    return;
  }
  try {
    const chat = await getChat(req.user!.id, id);
    if (!chat) {
      res.status(404).json({ error: "Chat not found" });
      return;
    }
    res.json(chat);
  } catch (err) {
    log.error({ err }, "[chats:get] error");
    res.status(500).json({ error: "Failed to fetch chat" });
  }
});

app.delete("/chats/:id", requireAuth, async (req: Request, res: Response) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) {
    res.status(400).json({ error: "Missing chat id" });
    return;
  }
  try {
    await deleteChat(req.user!.id, id);
    res.json({ ok: true });
  } catch (err) {
    log.error({ err }, "[chats:delete] error");
    res.status(500).json({ error: "Failed to delete chat" });
  }
});

app.post("/snappy_ask", optionalAuth, apiLimiter, async (req: Request, res: Response) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid request body",
      issues: parsed.error.flatten(),
    });
    return;
  }
  const { query, chatId, history } = parsed.data;
  const userId = req.user?.id ?? null;
  const reqId = crypto.randomUUID();
  const reqLog = log.child({ reqId, userId: userId ?? "guest", chatId });
  reqLog.info({ query }, "[ask] start");

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const abortController = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abortController.abort();
  });

  const keepaliveTimer = setInterval(() => {
    if (!abortController.signal.aborted) res.write(": keepalive\n\n");
  }, SSE_KEEPALIVE_MS);

  try {
    let sources: ChatSource[];
    let tavilySummary: string;

    const isFreshQuery = history.length === 0;
    const searchQuery = isFreshQuery ? query : await rewriteQueryForSearch(query, history, reqLog);
    reqLog.info({ searchQuery }, "[ask] resolved search query");

    const cacheKey = searchQuery.toLowerCase().trim();
    const cached = isFreshQuery ? queryCache.get(cacheKey) : undefined;

    if (cached) {
      reqLog.info("[ask] cache hit");
      sources = cached.sources;
      tavilySummary = cached.answer;
    } else {
      reqLog.info("[ask] searching tavily");
      const searchResponse = await tavilyClient.search(searchQuery, {
        searchDepth: "basic",
        maxResults: 5,
        includeAnswer: false,
        timeout: 4,
      });

      sources = searchResponse.results.map((r) => ({
        title: r.title,
        url: r.url,
        content: r.content,
        score: r.score ?? 0,
      }));

      tavilySummary =
        sources.map((s) => `${s.title}: ${s.content}`).join("\n\n") ||
        "No results found.";

      if (isFreshQuery) queryCache.set(cacheKey, { sources, answer: tavilySummary });
    }

    if (abortController.signal.aborted) {
      clearInterval(keepaliveTimer);
      return;
    }
    sseEvent(res, "sources", sources);

    reqLog.info("[ask] calling LLM");
    const prompt = PROMPT_TEMPLATE
      .replace("{{TAVILY_SUMMARY}}", tavilySummary)
      .replace("{{USER_QUERY}}", query);

    const stream = await groq.chat.completions.create({
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        ...history.map((m) => ({ role: m.role, content: m.content })),
        { role: "user", content: prompt },
      ],
      model: GROQ_MODEL,
      stream: true,
      max_tokens: 300,
    }, { signal: abortController.signal });

    let fullAnswer = "";
    let chunkCount = 0;

    for await (const chunk of stream) {
      if (abortController.signal.aborted) break;
      const content = chunk.choices[0]?.delta?.content ?? "";
      if (!content) continue;
      fullAnswer += content;
      sseEvent(res, "chunk", content);
      chunkCount++;
    }

    reqLog.info({ chunkCount }, "[ask] stream complete");

    if (userId && !abortController.signal.aborted && fullAnswer && isVectorEnabled()) {
      const isFirstMessage = history.length === 0;
      const title = isFirstMessage
        ? query
        : history.find((m) => m.role === "user")?.content ?? query;
      const createdAt = isFirstMessage ? Date.now() : await resolveCreatedAt(userId, chatId);
      const messages: ChatMessage[] = [
        ...history,
        { role: "user", content: query },
        { role: "assistant", content: fullAnswer, sources },
      ];
      try {
        await upsertChat(userId, chatId, title.slice(0, 200), messages, createdAt);
      } catch (err) {
        reqLog.error({ err }, "[ask] failed to persist chat");
      }
    }

    if (!abortController.signal.aborted) {
      sseEvent(res, "done", { ok: true, chatId });
      res.end();
    }
  } catch (err) {
    if (abortController.signal.aborted) {
      clearInterval(keepaliveTimer);
      return;
    }
    reqLog.error({ err }, "[snappy_ask] error");
    if (!res.headersSent) {
      res.status(500).json({ error: "Internal server error" });
      clearInterval(keepaliveTimer);
      return;
    }
    sseEvent(res, "error", { message: "An error occurred. Please try again." });
    res.end();
  } finally {
    clearInterval(keepaliveTimer);
  }
});

async function rewriteQueryForSearch(
  query: string,
  history: Array<{ role: string; content: string }>,
  reqLog: Logger,
): Promise<string> {
  const context = history
    .slice(-4)
    .map((m) => `${m.role}: ${m.content.slice(0, 300)}`)
    .join("\n");
  try {
    const result = await groq.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You are a search query rewriter. Given a conversation and a follow-up question, rewrite the question as a concise, standalone web search query. Output only the search query — no explanation, no punctuation changes.",
        },
        {
          role: "user",
          content: `Conversation:\n${context}\n\nFollow-up: ${query}\n\nStandalone search query:`,
        },
      ],
      model: GROQ_MODEL,
      stream: false,
      max_tokens: 64,
    });
    const rewritten = result.choices[0]?.message?.content?.trim();
    return rewritten || query;
  } catch (err) {
    reqLog.warn({ err }, "[ask] query rewrite failed, using original");
    return query;
  }
}

async function resolveCreatedAt(userId: string, chatId: string): Promise<number> {
  try {
    const existing = await getChat(userId, chatId);
    return existing?.createdAt ?? Date.now();
  } catch {
    return Date.now();
  }
}

app.use((err: Error, _req: Request, res: Response, _next: express.NextFunction) => {
  log.error({ err }, "[unhandled]");
  if (!res.headersSent) {
    res.status(500).json({ error: "Internal server error" });
  }
});

const port = Number(env.PORT);
app.listen(port, () => {
  log.info({ port, model: GROQ_MODEL, vectorDb: isVectorEnabled(), auth: isAuthEnabled() },
    "Snappy backend listening");
});
