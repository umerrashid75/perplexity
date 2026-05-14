import { supabase } from './supabase';
import type { ChatRecord, ChatSummary, Message, Source } from '../types';

const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined) ?? 'http://localhost:3000';

async function authHeaders(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function listChats(): Promise<ChatSummary[]> {
  const headers = await authHeaders();
  if (!headers.Authorization) return [];
  const res = await fetch(`${API_BASE}/chats`, { headers });
  if (!res.ok) throw new Error(`Failed to list chats (${res.status})`);
  return (await res.json()) as ChatSummary[];
}

export async function fetchChat(chatId: string): Promise<ChatRecord> {
  const headers = await authHeaders();
  const res = await fetch(`${API_BASE}/chats/${encodeURIComponent(chatId)}`, { headers });
  if (!res.ok) throw new Error(`Failed to fetch chat (${res.status})`);
  return (await res.json()) as ChatRecord;
}

export async function deleteChatRequest(chatId: string): Promise<void> {
  const headers = await authHeaders();
  const res = await fetch(`${API_BASE}/chats/${encodeURIComponent(chatId)}`, {
    method: 'DELETE',
    headers,
  });
  if (!res.ok) throw new Error(`Failed to delete chat (${res.status})`);
}

export interface AskCallbacks {
  onSources: (sources: Source[]) => void;
  onChunk: (text: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

export async function streamAsk(
  params: { chatId: string; query: string; history: Message[] },
  cb: AskCallbacks,
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(await authHeaders()),
  };

  const trimmedHistory = params.history
    .filter((m) => !m.isStreaming)
    .map(({ role, content, sources }) => ({ role, content, sources }));

  let response: Response;
  try {
    response = await fetch(`${API_BASE}/snappy_ask`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        chatId: params.chatId,
        query: params.query,
        history: trimmedHistory,
      }),
    });
  } catch (err) {
    cb.onError(err instanceof Error ? err.message : 'Network error');
    return;
  }

  if (!response.ok || !response.body) {
    cb.onError(`Request failed (${response.status})`);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      if (!line.trim()) continue;
      if (line.startsWith('event: ')) {
        currentEvent = line.replace('event: ', '').trim();
      } else if (line.startsWith('data: ')) {
        const dataStr = line.replace('data: ', '');
        try {
          const data = JSON.parse(dataStr);
          if (currentEvent === 'sources') cb.onSources(data as Source[]);
          else if (currentEvent === 'chunk') cb.onChunk(data as string);
          else if (currentEvent === 'done') cb.onDone();
          else if (currentEvent === 'error') cb.onError(String(data?.message ?? 'Stream error'));
        } catch (err) {
          console.error('Failed to parse SSE data', err);
        }
      }
    }
  }
}
