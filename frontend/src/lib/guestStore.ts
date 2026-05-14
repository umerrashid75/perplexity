import type { ChatRecord, ChatSummary, Message } from '../types';

const KEY = 'perplexity.guest.chats';

interface StoredChat extends ChatRecord {}

function load(): Record<string, StoredChat> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function save(chats: Record<string, StoredChat>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(chats));
  } catch (err) {
    console.error('guestStore: failed to persist', err);
  }
}

export function listGuestChats(): ChatSummary[] {
  const all = load();
  return Object.values(all)
    .map((c) => ({ chatId: c.chatId, title: c.title, updatedAt: c.updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getGuestChat(chatId: string): ChatRecord | null {
  const all = load();
  return all[chatId] ?? null;
}

export function upsertGuestChat(chatId: string, title: string, messages: Message[]): void {
  const all = load();
  const existing = all[chatId];
  const now = Date.now();
  all[chatId] = {
    chatId,
    title,
    messages,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  save(all);
}

export function deleteGuestChat(chatId: string): void {
  const all = load();
  delete all[chatId];
  save(all);
}
