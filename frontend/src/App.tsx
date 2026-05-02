import React, { useState, useEffect, useRef } from 'react';
import { Search, Globe, Library, Clock, Settings, HelpCircle, ArrowUp, Link as LinkIcon, Sparkles, MessageSquare } from 'lucide-react';
import Markdown from 'markdown-to-jsx';
import { motion, AnimatePresence } from 'framer-motion';

// --- Types ---

interface Source {
  title: string;
  url: string;
  content: string;
  score: number;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
  sources?: Source[];
  followUps?: string[];
  isStreaming?: boolean;
}

// --- Components ---

const Sidebar = ({ history, onHistoryClick }: { 
  history: {id: string, query: string}[],
  onHistoryClick: (query: string) => void 
}) => (
  <nav className="sidebar">
    <div className="logo">
      <Sparkles size={24} color="var(--primary)" />
      <span>Perplexity</span>
    </div>
    <div className="nav-items">
      <NavItem icon={<Globe size={20} />} label="Home" active />
      <div className="history-section">
        <div className="section-header">
          <Clock size={16} />
          <span>History</span>
        </div>
        <div className="history-search">
           <Search size={14} />
           <input type="text" placeholder="Search history..." />
        </div>
        <div className="history-list">
          {history.map((item) => (
            <div 
              key={item.id} 
              className="history-item"
              onClick={() => onHistoryClick(item.query)}
            >
              {item.query}
            </div>
          ))}
          {history.length === 0 && <div className="no-history">No past searches</div>}
        </div>
      </div>
    </div>
    <div className="nav-footer">
      <NavItem icon={<Settings size={20} />} label="Settings" />
      <NavItem icon={<HelpCircle size={20} />} label="Support" />
    </div>
  </nav>
);

const NavItem = ({ icon, label, active = false }: { icon: React.ReactNode, label: string, active?: boolean }) => (
  <div className={`nav-item ${active ? 'active' : ''}`}>
    {icon}
    <span>{label}</span>
  </div>
);

const SourceCard = ({ source }: { source: Source }) => (
  <a href={source.url} target="_blank" rel="noopener noreferrer" className="source-card">
    <div className="source-title">{source.title}</div>
    <div className="source-url">
      <LinkIcon size={12} />
      <span>{new URL(source.url).hostname}</span>
    </div>
  </a>
);

export default function App() {
  const [query, setQuery] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [history, setHistory] = useState<{id: string, query: string}[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchHistory();
  }, []);

  const fetchHistory = async () => {
    try {
      const response = await fetch('http://localhost:3000/history');
      const data = await response.json();
      setHistory(data);
    } catch (err) {
      console.error('Failed to fetch history:', err);
    }
  };

  const handleHistoryClick = (queryText: string) => {
    handleSearch(undefined, queryText);
  };

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleSearch = async (e?: React.FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const activeQuery = overrideQuery || query;
    if (!activeQuery.trim() || isSearching) return;

    const userQuery = activeQuery;
    setQuery('');
    setIsSearching(true);

    const newUserMessage: Message = { role: 'user', content: userQuery };
    const newAssistantMessage: Message = { role: 'assistant', content: '', sources: [], isStreaming: true };
    
    setMessages(prev => [...prev, newUserMessage, newAssistantMessage]);

    try {
      const response = await fetch('http://localhost:3000/perplexity_ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: userQuery }),
      });

      if (!response.body) throw new Error('No body');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.trim()) continue;
          
          if (line.startsWith('event: ')) {
            currentEvent = line.replace('event: ', '').trim();
          } else if (line.startsWith('data: ')) {
            const dataStr = line.replace('data: ', '');
            try {
              const data = JSON.parse(dataStr);
              
              if (currentEvent === 'sources') {
                setMessages(prev => {
                  const last = prev[prev.length - 1];
                  return [...prev.slice(0, -1), { ...last, sources: data }];
                });
              } else if (currentEvent === 'chunk') {
                setMessages(prev => {
                  const last = prev[prev.length - 1];
                  return [...prev.slice(0, -1), { ...last, content: last.content + data }];
                });
              } else if (currentEvent === 'followups') {
                setMessages(prev => {
                  const last = prev[prev.length - 1];
                  return [...prev.slice(0, -1), { ...last, followUps: data }];
                });
              } else if (currentEvent === 'done') {
                 setMessages(prev => {
                  const last = prev[prev.length - 1];
                  return [...prev.slice(0, -1), { ...last, isStreaming: false }];
                });
              }
            } catch (err) {
              console.error('Failed to parse SSE data', err);
            }
          }
        }
      }
    } catch (err) {
      console.error('Search error:', err);
      setMessages(prev => {
        const last = prev[prev.length - 1];
        return [...prev.slice(0, -1), { ...last, content: 'Error: Failed to connect to backend.', isStreaming: false }];
      });
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <div className="app-container">
      <Sidebar history={history} onHistoryClick={handleHistoryClick} />
      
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
              </motion.div>
            ) : (
              <div className="messages-list">
                {messages.map((msg, idx) => (
                  <motion.div 
                    key={idx}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className={`message-row ${msg.role}`}
                  >
                    <div className="message-header">
                      {msg.role === 'user' ? <MessageSquare size={18} /> : <Sparkles size={18} color="var(--primary)" />}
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
                                {msg.sources.map((s, i) => <SourceCard key={i} source={s} />)}
                              </div>
                            </div>
                          )}
                          <div className="answer-text">
                            <Markdown options={{ overrides: { a: { props: { target: '_blank', rel: 'noopener noreferrer' } } } }}>
                              {msg.content.split('__FOLLOW_UPS__')[0]}
                            </Markdown>
                            {msg.isStreaming && <span className="cursor-blink" />}
                          </div>

                          {msg.followUps && msg.followUps.length > 0 && (
                            <div className="followups-section fade-in">
                              <div className="section-title">Follow-up</div>
                              <div className="followups-list">
                                {msg.followUps.map((q, i) => (
                                  <button 
                                    key={i} 
                                    className="followup-btn"
                                    onClick={() => handleHistoryClick(q)}
                                  >
                                    {q}
                                    <ArrowUp size={14} style={{ transform: 'rotate(90deg)', opacity: 0.5 }} />
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </motion.div>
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
          margin-bottom: 2rem;
          color: var(--text);
        }

        .nav-items {
          display: flex;
          flex-direction: column;
          gap: 0.5rem;
          flex: 1;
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

        .nav-item:hover {
          background: var(--surface-hover);
          color: var(--text);
        }

        .nav-item.active {
          background: var(--surface);
          color: var(--primary);
        }

        .history-section {
          margin-top: 2rem;
          display: flex;
          flex-direction: column;
          gap: 1rem;
          flex: 1;
          overflow: hidden;
        }

        .section-header {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          font-size: 0.875rem;
          font-weight: 600;
          color: var(--text-muted);
          padding: 0 0.75rem;
        }

        .history-search {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius-md);
          padding: 0.5rem 0.75rem;
          margin: 0 0.5rem;
          color: var(--text-muted);
        }

        .history-search input {
          background: transparent;
          border: none;
          outline: none;
          color: var(--text);
          font-size: 0.8125rem;
          width: 100%;
        }

        .history-list {
          flex: 1;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          gap: 0.25rem;
          padding: 0 0.5rem;
        }

        .history-item {
          padding: 0.6rem 0.75rem;
          border-radius: var(--radius-md);
          font-size: 0.8125rem;
          color: var(--text-muted);
          cursor: pointer;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          transition: all 0.2s;
        }

        .history-item:hover {
          background: var(--surface-hover);
          color: var(--text);
        }

        .no-history {
          font-size: 0.75rem;
          color: var(--text-muted);
          text-align: center;
          padding: 2rem 0;
          opacity: 0.5;
        }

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

        .message-row {
          margin-bottom: 3rem;
        }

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

        .sources-section {
          margin-bottom: 1.5rem;
        }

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

        .answer-text p {
          margin-bottom: 1rem;
        }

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

        .followups-section {
          margin-top: 1.5rem;
          border-top: 1px solid var(--border);
          padding-top: 1.5rem;
        }

        .followups-list {
          display: flex;
          flex-direction: column;
          gap: 0.5rem;
        }

        .followup-btn {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0.875rem 1rem;
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius-md);
          color: var(--text);
          font-size: 0.9375rem;
          text-align: left;
          cursor: pointer;
          transition: all 0.2s;
        }

        .followup-btn:hover {
          background: var(--surface-hover);
          border-color: var(--primary-muted);
          transform: translateX(4px);
        }

        .loader {
          width: 20px;
          height: 20px;
          border: 2px solid rgba(255, 255, 255, 0.3);
          border-radius: 50%;
          border-top-color: white;
          animation: spin 0.8s linear infinite;
        }

        @keyframes spin {
          to { transform: rotate(360deg); }
        }

        @media (max-width: 768px) {
          .sidebar { display: none; }
          .search-container-fixed { left: 0; }
        }
      `}</style>
    </div>
  );
}
