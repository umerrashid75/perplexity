import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Globe,
  Clock,
  Settings,
  HelpCircle,
  ArrowUp,
  Link as LinkIcon,
  Sparkles,
  MessageSquare,
  Plus,
  LogIn,
  LogOut,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import Markdown from 'markdown-to-jsx';
import { motion, AnimatePresence } from 'framer-motion';
import type { Session } from '@supabase/supabase-js';

import type { ChatSummary, Message, Source } from './types';
import { supabase, isSupabaseConfigured } from './lib/supabase';
import {
  deleteChatRequest,
  fetchChat,
  listChats,
  streamAsk,
} from './lib/api';
import {
  deleteGuestChat,
  getGuestChat,
  listGuestChats,
  upsertGuestChat,
} from './lib/guestStore';
import AuthModal from './components/AuthModal';

function newChatId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

interface SidebarProps {
  history: ChatSummary[];
  activeChatId: string | null;
  onHistoryClick: (chatId: string) => void;
  onNewChat: () => void;
  onDeleteChat: (chatId: string) => void;
  session: Session | null;
  onSignInClick: () => void;
  onSignOut: () => void;
}

const Sidebar = React.memo(function Sidebar({
  history,
  activeChatId,
  onHistoryClick,
  onNewChat,
  onDeleteChat,
  session,
  onSignInClick,
  onSignOut,
}: SidebarProps) {
  return (
    <nav className="sidebar">
      <div className="logo">
        <Sparkles size={24} color="var(--primary)" />
        <span>Snappy</span>
      </div>

      <button className="new-chat-btn" onClick={onNewChat}>
        <Plus size={16} />
        <span>New Chat</span>
      </button>

      <div className="nav-items">
        <NavItem icon={<Globe size={20} />} label="Home" active />
        <div className="history-section">
          <div className="section-header">
            <Clock size={16} />
            <span>{session ? 'Your chats' : 'Guest chats'}</span>
          </div>
          <div className="history-list">
            {history.map((item) => (
              <div
                key={item.chatId}
                className={`history-item ${activeChatId === item.chatId ? 'active' : ''}`}
                onClick={() => onHistoryClick(item.chatId)}
              >
                <span className="history-item-title">{item.title}</span>
                <button
                  className="history-item-delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteChat(item.chatId);
                  }}
                  aria-label="Delete chat"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            {history.length === 0 && (
              <div className="no-history">
                {session ? 'No chats yet' : 'No chats yet (guest mode)'}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="nav-footer">
        {session ? (
          <div className="account-block">
            <div className="account-info">
              <UserIcon size={16} />
              <span className="account-email">{session.user.email}</span>
            </div>
            <button className="account-action" onClick={onSignOut}>
              <LogOut size={14} />
              <span>Sign out</span>
            </button>
          </div>
        ) : (
          <button className="account-action signin" onClick={onSignInClick}>
            <LogIn size={14} />
            <span>Sign in</span>
          </button>
        )}
        <NavItem icon={<Settings size={20} />} label="Settings" />
        <NavItem icon={<HelpCircle size={20} />} label="Support" />
      </div>
    </nav>
  );
});

const NavItem = ({
  icon,
  label,
  active = false,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
}) => (
  <div className={`nav-item ${active ? 'active' : ''}`}>
    {icon}
    <span>{label}</span>
  </div>
);

const SourceCard = React.memo(function SourceCard({ source }: { source: Source }) {
  let host = source.url;
  try {
    host = new URL(source.url).hostname;
  } catch {
    /* keep raw url */
  }
  return (
    <a href={source.url} target="_blank" rel="noopener noreferrer" className="source-card">
      <div className="source-title">{source.title}</div>
      <div className="source-url">
        <LinkIcon size={12} />
        <span>{host}</span>
      </div>
    </a>
  );
});

const MessageRow = React.memo(function MessageRow({ msg }: { msg: Message }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`message-row ${msg.role}`}
    >
      <div className="message-header">
        {msg.role === 'user' ? (
          <MessageSquare size={18} />
        ) : (
          <Sparkles size={18} color="var(--primary)" />
        )}
        <span>{msg.role === 'user' ? 'You' : 'Answer'}</span>
      </div>

      <div className="message-content">
        {msg.role === 'user' ? (
          <h2>{msg.content}</h2>
        ) : (
          <>
            {msg.sources && msg.sources.length > 0 && (
              <div className="sources-section fade-in">
                <div className="section-title">Sources</div>
                <div className="sources-grid">
                  {msg.sources.map((s, i) => (
                    <SourceCard key={i} source={s} />
                  ))}
                </div>
              </div>
            )}
            <div className="answer-text">
              <Markdown
                options={{
                  overrides: {
                    a: { props: { target: '_blank', rel: 'noopener noreferrer' } },
                  },
                }}
              >
                {msg.content}
              </Markdown>
              {msg.isStreaming && <span className="cursor-blink" />}
            </div>
          </>
        )}
      </div>
    </motion.div>
  );
});

export default function App() {
  const [query, setQuery] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [history, setHistory] = useState<ChatSummary[]>([]);
  const [chatId, setChatId] = useState<string>(() => newChatId());
  const [session, setSession] = useState<Session | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingChunksRef = useRef('');
  const rafRef = useRef<number | null>(null);

  // ------ Auth state ------
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // ------ Load history when session changes ------
  const refreshHistory = useCallback(async () => {
    if (session) {
      try {
        const chats = await listChats();
        setHistory(chats);
      } catch {
        setHistory([]);
      }
    } else {
      setHistory(listGuestChats());
    }
  }, [session]);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleNewChat = () => {
    setMessages([]);
    setChatId(newChatId());
    setQuery('');
  };

  const handleSignOut = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    handleNewChat();
  };

  const handleHistoryClick = async (selectedChatId: string) => {
    if (selectedChatId === chatId) return;
    if (session) {
      try {
        const chat = await fetchChat(selectedChatId);
        setMessages(chat.messages);
        setChatId(chat.chatId);
      } catch {
        // ignore
      }
    } else {
      const chat = getGuestChat(selectedChatId);
      if (chat) {
        setMessages(chat.messages);
        setChatId(chat.chatId);
      }
    }
  };

  const handleDeleteChat = async (deleteId: string) => {
    if (session) {
      try {
        await deleteChatRequest(deleteId);
      } catch {
        return;
      }
    } else {
      deleteGuestChat(deleteId);
    }
    if (deleteId === chatId) handleNewChat();
    void refreshHistory();
  };

  const persistGuestChatIfNeeded = (
    activeChatId: string,
    finalMessages: Message[],
  ) => {
    if (session) return;
    const firstUser = finalMessages.find((m) => m.role === 'user');
    if (!firstUser) return;
    upsertGuestChat(activeChatId, firstUser.content.slice(0, 200), finalMessages);
    setHistory(listGuestChats());
  };

  const flushPendingChunks = useCallback(() => {
    const text = pendingChunksRef.current;
    if (!text) return;
    pendingChunksRef.current = '';
    rafRef.current = null;
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (!last) return prev;
      return [...prev.slice(0, -1), { ...last, content: last.content + text }];
    });
  }, []);

  const handleSearch = async (e?: React.FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const activeQuery = overrideQuery || query;
    if (!activeQuery.trim() || isSearching) return;

    const userQuery = activeQuery;
    setQuery('');
    setIsSearching(true);

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingChunksRef.current = '';

    const priorMessages: Message[] = messages.filter((m) => !m.isStreaming);
    const newUserMessage: Message = { role: 'user', content: userQuery };
    const newAssistantMessage: Message = {
      role: 'assistant',
      content: '',
      sources: [],
      isStreaming: true,
    };

    setMessages([...priorMessages, newUserMessage, newAssistantMessage]);

    const activeChatId = chatId;
    let streamedAnswer = '';
    let streamedSources: Source[] = [];

    await streamAsk(
      { chatId: activeChatId, query: userQuery, history: priorMessages },
      {
        onSources: (sources) => {
          streamedSources = sources;
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (!last) return prev;
            return [...prev.slice(0, -1), { ...last, sources }];
          });
        },
        onChunk: (text) => {
          streamedAnswer += text;
          pendingChunksRef.current += text;
          if (rafRef.current === null) {
            rafRef.current = requestAnimationFrame(flushPendingChunks);
          }
        },
        onDone: () => {
          if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
          }
          const remaining = pendingChunksRef.current;
          pendingChunksRef.current = '';
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (!last) return prev;
            return [
              ...prev.slice(0, -1),
              { ...last, content: last.content + remaining, isStreaming: false },
            ];
          });
        },
        onError: (msg) => {
          if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
          }
          pendingChunksRef.current = '';
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (!last) return prev;
            return [
              ...prev.slice(0, -1),
              { ...last, content: last.content || `Error: ${msg}`, isStreaming: false },
            ];
          });
        },
      },
    );

    const finalMessages: Message[] = [
      ...priorMessages,
      newUserMessage,
      {
        role: 'assistant',
        content: streamedAnswer,
        sources: streamedSources,
      },
    ];

    persistGuestChatIfNeeded(activeChatId, finalMessages);
    if (session) void refreshHistory();
    setIsSearching(false);
  };

  return (
    <div className="app-container">
      <Sidebar
        history={history}
        activeChatId={chatId}
        onHistoryClick={handleHistoryClick}
        onNewChat={handleNewChat}
        onDeleteChat={handleDeleteChat}
        session={session}
        onSignInClick={() => setAuthOpen(true)}
        onSignOut={handleSignOut}
      />

      <main className="main-content" ref={scrollRef}>
        <div className="content-inner">
          <AnimatePresence>
            {messages.length === 0 ? (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="welcome-view"
              >
                <h1>Where knowledge begins</h1>
                <p>Ask anything and get real-time answers from the web.</p>
                {!session && isSupabaseConfigured && (
                  <button className="welcome-signin" onClick={() => setAuthOpen(true)}>
                    Sign in to save chats across devices
                  </button>
                )}
              </motion.div>
            ) : (
              <div className="messages-list">
                {messages.map((msg, idx) => (
                  <MessageRow key={idx} msg={msg} />
                ))}
              </div>
            )}
          </AnimatePresence>
        </div>

        <div className="search-container-fixed">
          <form onSubmit={handleSearch} className="search-box">
            <input
              type="text"
              placeholder="Ask anything..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={isSearching}
            />
            <button type="submit" disabled={!query.trim() || isSearching}>
              {isSearching ? <div className="loader" /> : <ArrowUp size={20} />}
            </button>
          </form>
        </div>
      </main>

      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />

      <style>{`
        .app-container {
          display: flex;
          width: 100%;
          height: 100vh;
          overflow: hidden;
        }

        .sidebar {
          width: 240px;
          background: var(--bg);
          border-right: 1px solid var(--border);
          display: flex;
          flex-direction: column;
          padding: 1.5rem;
          flex-shrink: 0;
        }

        .logo {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          font-weight: 700;
          font-size: 1.25rem;
          margin-bottom: 1.25rem;
          color: var(--text);
        }

        .new-chat-btn {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 0.5rem;
          background: var(--primary);
          color: white;
          border: none;
          padding: 0.65rem 0.9rem;
          border-radius: var(--radius-md);
          font-weight: 600;
          font-size: 0.875rem;
          cursor: pointer;
          margin-bottom: 1.25rem;
          transition: background 0.2s, transform 0.1s;
        }
        .new-chat-btn:hover { background: var(--primary-hover); }
        .new-chat-btn:active { transform: scale(0.98); }

        .nav-items {
          display: flex;
          flex-direction: column;
          gap: 0.5rem;
          flex: 1;
          overflow: hidden;
        }

        .nav-footer {
          display: flex;
          flex-direction: column;
          gap: 0.5rem;
          padding-top: 1rem;
          border-top: 1px solid var(--border);
        }

        .nav-item {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          padding: 0.75rem;
          border-radius: var(--radius-md);
          cursor: pointer;
          color: var(--text-muted);
          transition: all 0.2s;
        }
        .nav-item:hover { background: var(--surface-hover); color: var(--text); }
        .nav-item.active { background: var(--surface); color: var(--primary); }

        .history-section {
          margin-top: 1rem;
          display: flex;
          flex-direction: column;
          gap: 0.75rem;
          flex: 1;
          overflow: hidden;
        }

        .section-header {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          font-size: 0.8125rem;
          font-weight: 600;
          color: var(--text-muted);
          padding: 0 0.5rem;
        }

        .history-list {
          flex: 1;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          gap: 0.15rem;
          padding: 0 0.25rem;
        }

        .history-item {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          padding: 0.55rem 0.6rem;
          border-radius: var(--radius-md);
          font-size: 0.8125rem;
          color: var(--text-muted);
          cursor: pointer;
          transition: all 0.2s;
          position: relative;
        }
        .history-item:hover { background: var(--surface-hover); color: var(--text); }
        .history-item.active { background: var(--surface); color: var(--text); }

        .history-item-title {
          flex: 1;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .history-item-delete {
          background: transparent;
          border: none;
          color: var(--text-muted);
          opacity: 0;
          cursor: pointer;
          padding: 0.2rem;
          border-radius: 4px;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: opacity 0.15s, background 0.15s;
        }
        .history-item:hover .history-item-delete { opacity: 1; }
        .history-item-delete:hover { background: rgba(239, 68, 68, 0.15); color: #ef4444; }

        .no-history {
          font-size: 0.75rem;
          color: var(--text-muted);
          text-align: center;
          padding: 2rem 0;
          opacity: 0.5;
        }

        .account-block {
          display: flex;
          flex-direction: column;
          gap: 0.4rem;
          padding: 0.5rem 0.6rem;
          background: var(--surface);
          border-radius: var(--radius-md);
        }
        .account-info {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          color: var(--text);
          font-size: 0.8125rem;
        }
        .account-email {
          flex: 1;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .account-action {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          background: transparent;
          border: 1px solid var(--border);
          color: var(--text-muted);
          padding: 0.45rem 0.6rem;
          border-radius: var(--radius-md);
          cursor: pointer;
          font-size: 0.8125rem;
          font-family: inherit;
          transition: all 0.2s;
        }
        .account-action:hover { background: var(--surface-hover); color: var(--text); }
        .account-action.signin {
          background: var(--primary);
          color: white;
          border-color: var(--primary);
          justify-content: center;
          font-weight: 600;
        }
        .account-action.signin:hover { background: var(--primary-hover); }

        .main-content {
          flex: 1;
          background: var(--bg);
          overflow-y: auto;
          position: relative;
          padding-bottom: 120px;
          display: flex;
          flex-direction: column;
          align-items: center;
        }

        .content-inner {
          max-width: 800px;
          width: 100%;
          padding: 2rem 1.5rem;
        }

        .welcome-view {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          height: 60vh;
          text-align: center;
        }
        .welcome-view h1 {
          font-size: 3rem;
          font-weight: 700;
          margin-bottom: 1rem;
          letter-spacing: -0.02em;
        }
        .welcome-view p {
          font-size: 1.25rem;
          color: var(--text-muted);
        }
        .welcome-signin {
          margin-top: 1.5rem;
          background: transparent;
          border: 1px solid var(--border);
          color: var(--text-muted);
          padding: 0.6rem 1.25rem;
          border-radius: var(--radius-md);
          cursor: pointer;
          font-size: 0.875rem;
          font-family: inherit;
          transition: all 0.2s;
        }
        .welcome-signin:hover { color: var(--text); border-color: var(--primary); }

        .message-row { margin-bottom: 3rem; }
        .message-header {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          color: var(--text-muted);
          font-size: 0.875rem;
          font-weight: 600;
          margin-bottom: 1rem;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }
        .message-content h2 {
          font-size: 2rem;
          font-weight: 600;
          letter-spacing: -0.01em;
        }
        .sources-section { margin-bottom: 1.5rem; }
        .section-title {
          font-size: 0.875rem;
          font-weight: 600;
          margin-bottom: 0.75rem;
          color: var(--text);
        }
        .sources-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
          gap: 0.75rem;
        }
        .source-card {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius-md);
          padding: 0.75rem;
          text-decoration: none;
          color: inherit;
          transition: all 0.2s;
        }
        .source-card:hover {
          background: var(--surface-hover);
          border-color: var(--text-muted);
        }
        .source-title {
          font-size: 0.875rem;
          font-weight: 600;
          margin-bottom: 0.4rem;
          display: -webkit-box;
          -webkit-line-clamp: 1;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        .source-url {
          display: flex;
          align-items: center;
          gap: 0.3rem;
          font-size: 0.75rem;
          color: var(--text-muted);
        }
        .answer-text {
          font-size: 1.125rem;
          line-height: 1.7;
          color: var(--text);
        }
        .answer-text p { margin-bottom: 1rem; }

        .search-container-fixed {
          position: fixed;
          bottom: 2rem;
          left: 240px;
          right: 0;
          display: flex;
          justify-content: center;
          pointer-events: none;
        }
        .search-box {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius-xl);
          width: 100%;
          max-width: 800px;
          padding: 0.5rem;
          display: flex;
          align-items: center;
          gap: 0.5rem;
          box-shadow: var(--shadow-md);
          pointer-events: auto;
          margin: 0 1.5rem;
        }
        .search-box input {
          flex: 1;
          background: transparent;
          border: none;
          outline: none;
          color: var(--text);
          padding: 0.75rem 1rem;
          font-size: 1rem;
          font-family: inherit;
        }
        .search-box button {
          background: var(--primary);
          color: white;
          border: none;
          border-radius: var(--radius-lg);
          width: 40px;
          height: 40px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.2s;
        }
        .search-box button:hover {
          background: var(--primary-hover);
          transform: scale(1.05);
        }
        .search-box button:disabled {
          background: var(--border);
          cursor: not-allowed;
          transform: none;
        }

        .cursor-blink {
          display: inline-block;
          width: 8px;
          height: 1.2em;
          background: var(--primary);
          margin-left: 4px;
          vertical-align: middle;
          animation: pulse 1s infinite;
        }

        .loader {
          width: 20px;
          height: 20px;
          border: 2px solid rgba(255, 255, 255, 0.3);
          border-radius: 50%;
          border-top-color: white;
          animation: spin 0.8s linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }

        @media (max-width: 768px) {
          .sidebar { display: none; }
          .search-container-fixed { left: 0; }
        }
      `}</style>
    </div>
  );
}
