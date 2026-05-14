import { Index } from "@upstash/vector";

export interface ChatSource {
  title: string;
  url: string;
  content: string;
  score: number;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  sources?: ChatSource[];
}

export interface ChatRecord {
  chatId: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface ChatSummary {
  chatId: string;
  title: string;
  updatedAt: number;
}

let cachedIndex: Index | null = null;

function getIndex(): Index | null {
  if (cachedIndex) return cachedIndex;
  const url = process.env.UPSTASH_VECTOR_REST_URL;
  const token = process.env.UPSTASH_VECTOR_REST_TOKEN;
  if (!url || !token) return null;
  cachedIndex = new Index({ url, token });
  return cachedIndex;
}

export function isVectorEnabled(): boolean {
  return getIndex() !== null;
}

function namespaceFor(userId: string): string {
  return `user_${userId.replace(/-/g, "")}`;
}

export async function listChats(userId: string): Promise<ChatSummary[]> {
  const index = getIndex();
  if (!index) return [];
  const ns = index.namespace(namespaceFor(userId));
  const summaries: ChatSummary[] = [];
  let cursor: string = "0";
  for (let i = 0; i < 10; i++) {
    const page: { vectors: Array<{ id: string | number; metadata?: Record<string, unknown> }>; nextCursor?: string } =
      await ns.range({ cursor, limit: 100, includeMetadata: true });
    for (const v of page.vectors) {
      const meta = v.metadata;
      if (!meta) continue;
      summaries.push({
        chatId: String(v.id),
        title: String(meta.title ?? "Untitled"),
        updatedAt: Number(meta.updatedAt ?? 0),
      });
    }
    if (!page.nextCursor || page.nextCursor === "0" || page.vectors.length === 0) break;
    cursor = page.nextCursor;
  }
  summaries.sort((a, b) => b.updatedAt - a.updatedAt);
  return summaries;
}

export async function getChat(userId: string, chatId: string): Promise<ChatRecord | null> {
  const index = getIndex();
  if (!index) return null;
  const ns = index.namespace(namespaceFor(userId));
  const fetched = await ns.fetch([chatId], { includeMetadata: true });
  const record = fetched[0];
  if (!record || !record.metadata) return null;
  const meta = record.metadata as Record<string, unknown>;
  return {
    chatId: String(record.id),
    title: String(meta.title ?? "Untitled"),
    messages: Array.isArray(meta.messages) ? (meta.messages as ChatMessage[]) : [],
    createdAt: Number(meta.createdAt ?? 0),
    updatedAt: Number(meta.updatedAt ?? 0),
  };
}

export async function upsertChat(
  userId: string,
  chatId: string,
  title: string,
  messages: ChatMessage[],
  createdAt: number,
): Promise<void> {
  const index = getIndex();
  if (!index) return;
  const ns = index.namespace(namespaceFor(userId));
  await ns.upsert({
    id: chatId,
    data: title,
    metadata: {
      title,
      messages,
      createdAt,
      updatedAt: Date.now(),
    },
  });
}

export async function deleteChat(userId: string, chatId: string): Promise<void> {
  const index = getIndex();
  if (!index) return;
  const ns = index.namespace(namespaceFor(userId));
  await ns.delete([chatId]);
}
