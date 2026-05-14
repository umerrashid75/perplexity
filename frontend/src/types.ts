export interface Source {
  title: string;
  url: string;
  content: string;
  score: number;
}

export interface Message {
  role: 'user' | 'assistant';
  content: string;
  sources?: Source[];
  isStreaming?: boolean;
}

export interface ChatSummary {
  chatId: string;
  title: string;
  updatedAt: number;
}

export interface ChatRecord {
  chatId: string;
  title: string;
  messages: Message[];
  createdAt: number;
  updatedAt: number;
}
