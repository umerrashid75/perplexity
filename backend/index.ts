import express, { type Request, type Response } from "express";
import cors from "cors";
import { z } from "zod";
import { tavily } from "@tavily/core";
import { Index } from "@upstash/vector";
import Groq from "groq-sdk";
import { SYSTEM_PROMPT, PROMPT_TEMPLATE } from "./prompt";

const env = z
  .object({
    TAVILY_API_KEY: z.string().min(1, "TAVILY_API_KEY is required"),
    GROQ_GATEWAY: z.string().min(1, "GROQ_GATEWAY is required"),
    UPSTASH_VECTOR_REST_URL: z.string().optional(),
    UPSTASH_VECTOR_REST_TOKEN: z.string().optional(),
    PORT: z.string().default("3000"),
  })
  .parse(process.env);

const GROQ_MODEL = "llama-3.3-70b-versatile";
const MAX_QUERY_LENGTH = 500;

const tavilyClient = tavily({ apiKey: env.TAVILY_API_KEY });
const groq = new Groq({ apiKey: env.GROQ_GATEWAY });

// Initialize Upstash Vector if credentials are provided
const index = env.UPSTASH_VECTOR_REST_URL && env.UPSTASH_VECTOR_REST_TOKEN
  ? new Index({
      url: env.UPSTASH_VECTOR_REST_URL,
      token: env.UPSTASH_VECTOR_REST_TOKEN,
    })
  : null;

const askSchema = z.object({
  query: z.string().trim().min(1, "query is required").max(MAX_QUERY_LENGTH),
});

const app = express();
app.use(express.json({ limit: "16kb" }));
app.use(cors());

function sseEvent(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", model: GROQ_MODEL, vectorDb: !!index });
});

app.get("/history", async (_req: Request, res: Response) => {
  if (!index) {
    res.json([]);
    return;
  }
  try {
    const results = await index.range({
       cursor: 0,
       limit: 20,
       includeMetadata: true
    });
    res.json(results.vectors.map(v => ({ id: v.id, query: v.metadata?.query })));
  } catch (err) {
    console.error("[history] error:", err);
    res.status(500).json({ error: "Failed to fetch history" });
  }
});

app.post("/perplexity_ask", async (req: Request, res: Response) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid request body",
      issues: parsed.error.flatten(),
    });
    return;
  }
  const { query } = parsed.data;
  console.log(`[ask] query="${query}"`);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const abortController = new AbortController();
  let clientGone = false;
  res.on("close", () => {
    if (!res.writableEnded) {
      clientGone = true;
      abortController.abort();
    }
  });

  try {
    // 1. Semantic Cache Check
    if (index) {
      console.log(`[ask] checking semantic cache...`);
      const cacheResults = await index.query({
        data: query,
        topK: 1,
        includeMetadata: true,
      });

      if (cacheResults.length > 0 && (cacheResults[0].score || 0) > 0.9) {
        console.log(`[ask] cache hit! (score: ${cacheResults[0].score})`);
        const cachedData = cacheResults[0].metadata;
        if (cachedData) {
          sseEvent(res, "sources", cachedData.sources);
          // Stream the cached answer in small chunks to simulate real-time
          const words = (cachedData.answer as string).split(' ');
          for (const word of words) {
            if (clientGone) return;
            sseEvent(res, "chunk", word + ' ');
            await new Promise(r => setTimeout(r, 20));
          }
          sseEvent(res, "done", { ok: true, cached: true });
          res.end();
          return;
        }
      }
    }

    // 2. Normal Path: Tavily Search
    console.log(`[ask] searching tavily...`);
    const searchResponse = await tavilyClient.search(query, {
      searchDepth: "advanced",
      maxResults: 8,
      includeAnswer: true,
    });
    
    const sources = searchResponse.results.map((r) => ({
      title: r.title,
      url: r.url,
      content: r.content,
      score: r.score,
    }));

    if (clientGone) return;
    sseEvent(res, "sources", sources);
    
    // 3. Normal Path: Groq Generation
    console.log(`[ask] calling LLM...`);
    const tavilySummary = searchResponse.answer || "No summary provided by Tavily.";
    const prompt = PROMPT_TEMPLATE
      .replace("{{TAVILY_SUMMARY}}", tavilySummary)
      .replace("{{USER_QUERY}}", query);

    const stream = await groq.chat.completions.create({
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
      model: GROQ_MODEL,
      stream: true,
    });

    let fullAnswer = "";
    let chunkCount = 0;
    let followUpBuffer = "";
    let isParsingFollowUps = false;

    for await (const chunk of stream) {
      if (clientGone) break;
      const content = chunk.choices[0]?.delta?.content || "";
      if (content) {
        if (isParsingFollowUps) {
          followUpBuffer += content;
        } else {
          const combined = fullAnswer + content;
          if (combined.includes("__FOLLOW_UPS__")) {
            isParsingFollowUps = true;
            const parts = combined.split("__FOLLOW_UPS__");
            
            // Calculate what to send as the last chunk of the answer
            const answerPart = parts[0].substring(fullAnswer.length);
            if (answerPart) {
              fullAnswer += answerPart;
              sseEvent(res, "chunk", answerPart);
            }
            followUpBuffer = "__FOLLOW_UPS__" + parts[1];
          } else if ("__FOLLOW_UPS__".startsWith(content) || combined.includes("__")) {
             // Potential marker starting, buffer slightly to be sure
             // For simplicity, we'll just check if the last few chars of combined look like the start of the marker
             const markerStart = "__FOLLOW_UPS__";
             let foundPartial = false;
             for (let i = 1; i < markerStart.length; i++) {
               if (combined.endsWith(markerStart.substring(0, i))) {
                 foundPartial = true;
                 break;
               }
             }

             if (foundPartial) {
               // Buffer it instead of sending
               followUpBuffer += content;
               // If buffer grows too large without finding the marker, we'll flush it (unlikely for LLM)
               if (followUpBuffer.length > 50) {
                 sseEvent(res, "chunk", followUpBuffer);
                 fullAnswer += followUpBuffer;
                 followUpBuffer = "";
               }
             } else {
               fullAnswer += content;
               sseEvent(res, "chunk", content);
               chunkCount++;
             }
          } else {
            fullAnswer += content;
            sseEvent(res, "chunk", content);
            chunkCount++;
          }
        }
      }
    }


    // Process follow-ups if found
    if (followUpBuffer.includes("__FOLLOW_UPS__")) {
      try {
        const parts = followUpBuffer.split("__FOLLOW_UPS__");
        const jsonStr = parts[1].trim();
        // Handle potential trailing characters from LLM
        const questions = JSON.parse(jsonStr);
        if (Array.isArray(questions)) {
          sseEvent(res, "followups", questions);
        }
      } catch (err) {
        // Fallback: try to extract questions with regex if JSON.parse fails (e.g. if cut off)
        const match = followUpBuffer.match(/\[.*\]/s);
        if (match) {
          try {
            const questions = JSON.parse(match[0]);
            sseEvent(res, "followups", questions);
          } catch (e) {}
        }
      }
    }


    console.log(`[ask] stream complete (${chunkCount} chunks)`);


    // 4. Save to Vector DB
    if (index && !clientGone && fullAnswer) {
      console.log(`[ask] saving to vector db...`);
      await index.upsert({
        id: crypto.randomUUID(),
        data: query,
        metadata: {
          query,
          answer: fullAnswer,
          sources,
          timestamp: Date.now()
        }
      });
    }

    if (!clientGone) {
      sseEvent(res, "done", { ok: true });
      res.end();
    }
  } catch (err) {
    if (clientGone || abortController.signal.aborted) return;
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("[perplexity_ask] error:", err);
    if (!res.headersSent) {
      res.status(500).json({ error: message });
      return;
    }
    sseEvent(res, "error", { message });
    res.end();
  }
});



app.use((err: Error, _req: Request, res: Response, _next: express.NextFunction) => {
  console.error("[unhandled]", err);
  if (!res.headersSent) {
    res.status(500).json({ error: "Internal server error" });
  }
});

const port = Number(env.PORT);
app.listen(port, () => {
  console.log(`Perplexity backend listening on http://localhost:${port}`);
  console.log(`Model: ${GROQ_MODEL}`);
});
