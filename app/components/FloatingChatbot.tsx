"use client";

import { useState, useRef, useEffect } from "react";

type Message = {
  role: "user" | "assistant";
  content: string;
};

type ChatMode = "basic" | "tools" | "rag";

const INK = "#0f172a";
const ACCENT = "#0369a1";

// What each mode does on the backend (backend/main.py /chat).
const MODE_HELP: Record<ChatMode, string> = {
  basic: "Plain chat. It remembers this conversation until you press Clear.",
  tools:
    "Can call two tools: weather lookup and web search. Each message is answered on its own, without memory.",
  rag: "Searches saved notes first and answers using them. Each message is answered on its own, without memory.",
};

export default function FloatingChatbot() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<ChatMode>("basic");
  const [loading, setLoading] = useState(false);
  const [userId] = useState(() => `user_${Date.now()}`);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "end",
    });
  }, [messages, loading]);

  // Other parts of the page open the chat with: window.dispatchEvent(new Event("open-chatbot"))
  useEffect(() => {
    const open = () => setIsOpen(true);
    window.addEventListener("open-chatbot", open);
    return () => window.removeEventListener("open-chatbot", open);
  }, []);

  // Focus input when chat opens
  useEffect(() => {
    if (isOpen) inputRef.current?.focus();
  }, [isOpen]);

  const sendMessage = async () => {
    if (!input.trim() || loading) return;

    const userMessage: Message = { role: "user", content: input.trim() };
    setMessages((prev) => [...prev, userMessage]);
    const messageToSend = input.trim();
    setInput("");
    setLoading(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, message: messageToSend, mode }),
      });

      const data = await response.json();

      if (data.response) {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: data.response },
        ]);
      } else {
        throw new Error("Invalid response");
      }
    } catch (err) {
      console.error(err);
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: "Oops! Something went wrong." },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const clearHistory = async () => {
    try {
      await fetch("/api/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId }),
      });
      setMessages([]);
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div
      // Hidden while the tank game is being played (see NorthKorea.tsx).
      className="floating-chatbot"
      style={{
        position: "fixed",
        bottom: "24px",
        right: "24px",
        zIndex: 9999,
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          pointerEvents: "auto",
          display: "flex",
          alignItems: "flex-end",
          gap: "16px",
        }}
      >
        {/* Chat Window */}
        {isOpen && (
          <div
            className="chatbot-window"
            role="dialog"
            aria-label="AI assistant chat"
            style={{
              background: "#ffffff",
              color: INK,
              fontFamily:
                '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
              width: "380px",
              maxWidth: "90vw",
              height: "580px",
              borderRadius: "12px",
              boxShadow: "0 8px 30px rgba(15, 23, 42, 0.18)",
              border: "1px solid rgba(15, 23, 42, 0.10)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              animation: "slideUp 0.2s ease-out",
            }}
          >
            {/* Header */}
            <div
              style={{
                background: INK,
                padding: "14px 16px 14px 20px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <h2
                style={{
                  color: "#ffffff",
                  fontSize: "16px",
                  fontWeight: "600",
                  margin: 0,
                }}
              >
                AI Assistant
              </h2>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close AI chat"
                style={{
                  background: "rgba(255, 255, 255, 0.12)",
                  border: "1px solid rgba(255, 255, 255, 0.2)",
                  cursor: "pointer",
                  padding: "8px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "999px",
                }}
                className="chatbot-close"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="2.5"
                >
                  <line x1="18" y1="6" x2="6" y2="18"></line>
                  <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
              </button>
            </div>

            {/* Mode Selector */}
            <div
              style={{
                background: "#ffffff",
                borderBottom: "1px solid rgba(15, 23, 42, 0.10)",
                padding: "12px 16px 10px",
              }}
            >
              <div
                style={{ display: "flex", gap: "8px", alignItems: "center" }}
              >
                {(["basic", "tools", "rag"] as ChatMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    aria-pressed={mode === m}
                    className="chatbot-tab"
                    style={{
                      background: mode === m ? ACCENT : "#ffffff",
                      color: mode === m ? "#ffffff" : INK,
                      fontSize: "13px",
                      fontWeight: "600",
                      border:
                        mode === m
                          ? `1px solid ${ACCENT}`
                          : "1px solid rgba(15, 23, 42, 0.18)",
                      padding: "8px 14px",
                      borderRadius: "999px",
                      cursor: "pointer",
                    }}
                  >
                    {m === "rag" ? "RAG" : m.charAt(0).toUpperCase() + m.slice(1)}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={clearHistory}
                  className="chatbot-tab"
                  style={{
                    background: "#ffffff",
                    color: INK,
                    fontSize: "13px",
                    fontWeight: "600",
                    border: "1px solid rgba(15, 23, 42, 0.18)",
                    padding: "8px 14px",
                    borderRadius: "999px",
                    marginLeft: "auto",
                    cursor: "pointer",
                  }}
                >
                  Clear
                </button>
              </div>
              <p
                style={{
                  margin: "8px 0 0",
                  fontSize: "13px",
                  lineHeight: 1.4,
                  color: "rgba(15, 23, 42, 0.72)",
                }}
              >
                {MODE_HELP[mode]}
              </p>
            </div>

            {/* Messages Area */}
            <div
              style={{
                background: "transparent",
                flex: 1,
                overflowY: "auto",
                padding: "20px",
                display: "flex",
                flexDirection: "column",
                gap: "12px",
              }}
            >
              {messages.length === 0 && !loading && (
                <div
                  style={{
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexDirection: "column",
                  }}
                >
                  <div
                    style={{
                      width: "80px",
                      height: "80px",
                      background: "rgba(3, 105, 161, 0.08)",
                      borderRadius: "50%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      marginBottom: "16px",
                    }}
                  >
                    <svg
                      width="36"
                      height="36"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke={ACCENT}
                      strokeWidth="2"
                      aria-hidden="true"
                    >
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                    </svg>
                  </div>
                  <p
                    style={{
                      color: "rgba(15, 23, 42, 0.62)",
                      fontSize: "15px",
                      textAlign: "center",
                      margin: 0,
                      fontWeight: "500",
                    }}
                  >
                    Start a conversation
                  </p>
                </div>
              )}

              {messages.map((msg, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    justifyContent:
                      msg.role === "user" ? "flex-end" : "flex-start",
                  }}
                >
                  <div
                    style={{
                      background: msg.role === "user" ? INK : "#ffffff",
                      color: msg.role === "user" ? "#ffffff" : INK,
                      fontSize: "14px",
                      fontWeight: "400",
                      lineHeight: "1.5",
                      padding: "10px 14px",
                      borderRadius: "12px",
                      maxWidth: "80%",
                      wordWrap: "break-word",
                      border:
                        msg.role === "assistant"
                          ? "1px solid rgba(15, 23, 42, 0.10)"
                          : "none",
                    }}
                  >
                    {msg.content}
                  </div>
                </div>
              ))}

              {loading && (
                <div style={{ display: "flex", justifyContent: "flex-start" }}>
                  <div
                    role="status"
                    aria-label="Assistant is typing"
                    style={{
                      background: "#ffffff",
                      padding: "12px 16px",
                      borderRadius: "12px",
                      display: "flex",
                      gap: "4px",
                      border: "1px solid rgba(15, 23, 42, 0.10)",
                    }}
                  >
                    <span
                      style={{
                        width: "8px",
                        height: "8px",
                        background: ACCENT,
                        borderRadius: "50%",
                        animation: "chat-dot 1.4s infinite ease-in-out",
                      }}
                    />
                    <span
                      style={{
                        width: "8px",
                        height: "8px",
                        background: ACCENT,
                        borderRadius: "50%",
                        animation: "chat-dot 1.4s infinite ease-in-out 0.2s",
                      }}
                    />
                    <span
                      style={{
                        width: "8px",
                        height: "8px",
                        background: ACCENT,
                        borderRadius: "50%",
                        animation: "chat-dot 1.4s infinite ease-in-out 0.4s",
                      }}
                    />
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Input Area */}
            <div
              style={{
                background: "#ffffff",
                borderTop: "1px solid rgba(15, 23, 42, 0.10)",
                padding: "12px 16px",
              }}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendMessage();
                }}
                style={{
                  display: "flex",
                  gap: "10px",
                  alignItems: "center",
                }}
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Type a message..."
                  aria-label="Message to the AI assistant"
                  style={{
                    fontSize: "14px",
                    background: "#ffffff",
                    border: "1px solid rgba(15, 23, 42, 0.25)",
                    color: INK,
                    padding: "12px 16px",
                    borderRadius: "8px",
                    flex: 1,
                    minWidth: 0,
                  }}
                  disabled={loading}
                />
                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  style={{
                    background:
                      loading || !input.trim()
                        ? "rgba(15, 23, 42, 0.12)"
                        : ACCENT,
                    color:
                      loading || !input.trim()
                        ? "rgba(15, 23, 42, 0.5)"
                        : "#ffffff",
                    fontSize: "14px",
                    fontWeight: "600",
                    padding: "12px 20px",
                    borderRadius: "8px",
                    border: "none",
                    cursor:
                      loading || !input.trim() ? "not-allowed" : "pointer",
                  }}
                  className="chatbot-send"
                >
                  Send
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Floating Button */}
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="chatbot-button"
          data-open={isOpen ? "true" : "false"}
          aria-label={isOpen ? "Close AI chat" : "Open AI chat"}
          aria-expanded={isOpen}
          style={{
            width: "64px",
            height: "64px",
            background: INK,
            borderRadius: "999px",
            border: "1px solid rgba(255, 255, 255, 0.2)",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "4px",
            fontWeight: "600",
            fontSize: "15px",
            color: "#ffffff",
            boxShadow: "0 8px 30px rgba(15, 23, 42, 0.35)",
          }}
        >
          AI
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.5"
            aria-hidden="true"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          </svg>
        </button>
      </div>
      <style jsx>{`
        @keyframes slideUp {
          from {
            transform: translateY(20px);
            opacity: 0;
          }
          to {
            transform: translateY(0);
            opacity: 1;
          }
        }
      `}</style>
    </div>
  );
}
