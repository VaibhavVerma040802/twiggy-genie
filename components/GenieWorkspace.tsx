"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentToolTrace } from "@/lib/agent/loop";
import type {
  CartView,
  OrderPreviewResult,
  TrackOrderResult,
} from "@/lib/services/types";
import { AuthPanel, type ClientProfile, type ClientUser } from "./AuthPanel";
import { CartOrderPanel } from "./CartOrderPanel";
import { ProfileDrawer } from "./ProfileDrawer";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTrace?: AgentToolTrace[];
}

const STARTER_PROMPTS = [
  "something spicy under 300 in 30 minutes, no peanuts",
  "something nice",
  "make it two",
  "10 paneer biryanis",
];

function ToolTraceAccordion({ trace }: { trace: AgentToolTrace[] }) {
  const [open, setOpen] = useState(false);
  if (trace.length === 0) return null;

  return (
    <div className="mt-2 rounded-lg border border-stone-200 bg-stone-50 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-1.5 font-medium text-stone-700 hover:text-stone-900"
      >
        <span>
          Tool trace ({trace.length} call{trace.length === 1 ? "" : "s"})
        </span>
        <span>{open ? "Hide" : "Show"}</span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-stone-200 p-2.5">
          {trace.map((entry, idx) => (
            <div
              key={`${entry.name}-${idx}`}
              className="rounded border border-stone-200 bg-white p-2 font-mono text-[11px]"
            >
              <div className="flex items-center gap-2">
                <span className="font-semibold text-stone-900">{entry.name}</span>
                {entry.blockedByGate && (
                  <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-sans font-semibold text-red-700">
                    BLOCKED BY GATE
                  </span>
                )}
                {entry.isError && !entry.blockedByGate && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-sans font-semibold text-amber-800">
                    ERROR
                  </span>
                )}
              </div>
              <pre className="mt-1 overflow-x-auto text-stone-600">
                args: {JSON.stringify(entry.args)}
              </pre>
              <pre className="mt-1 max-h-40 overflow-auto text-stone-700">
                result: {JSON.stringify(entry.result, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function GenieWorkspace() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<ClientUser | null>(null);
  const [profile, setProfile] = useState<ClientProfile | null>(null);
  const [showProfile, setShowProfile] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [cart, setCart] = useState<CartView | null>(null);
  const [preview, setPreview] = useState<OrderPreviewResult | null>(null);
  const [activeOrder, setActiveOrder] = useState<TrackOrderResult | null>(null);
  const lastOrderStatusRef = useRef<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  // G3: When 5-second polling reports a new order status, push a short update into chat.
  const handleOrderUpdated = useCallback((next: TrackOrderResult) => {
    setActiveOrder(next);
    const prev = lastOrderStatusRef.current;
    if (prev !== null && prev !== next.status) {
      const label =
        next.status === "CANCELLED"
          ? "Order update (5s polling): Your order has been CANCELLED."
          : `Order update (5s polling): Your order is now ${next.status} (ETA ~${next.eta_minutes} min).`;
      setMessages((msgs) => [
        ...msgs,
        { id: `status-${Date.now()}-${next.status}`, role: "assistant", content: label },
      ]);
    }
    lastOrderStatusRef.current = next.status;
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      const res = await fetch("/api/cart");
      if (res.ok) {
        setCart((await res.json()) as CartView);
      }
    } catch {
      // Ignore transient cart fetch failures.
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/profile");
        if (res.ok) {
          const data = await res.json();
          setUser(data.user);
          setProfile(data.profile);
          await refreshCart();
        }
      } finally {
        setBooting(false);
      }
    })();
  }, [refreshCart]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    setProfile(null);
    setMessages([]);
    setCart(null);
    setPreview(null);
    setActiveOrder(null);
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setChatError(null);
    setSending(true);
    setInput("");

    const priorHistory = messages.map((m) => ({
      role: m.role,
      content: m.content,
      toolTrace: m.toolTrace,
    }));

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: trimmed,
    };
    const assistantId = `a-${Date.now()}`;
    const assistantPlaceholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      toolTrace: [],
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed, history: priorHistory }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        setChatError(errData.message ?? "Chat request failed.");
        setMessages((prev) => prev.filter((m) => m.id !== assistantId));
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const clean = line.trim();
          if (!clean) continue;
          const event = JSON.parse(clean);

          if (event.type === "text_delta") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + event.text } : m
              )
            );
          } else if (event.type === "tool_result") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, toolTrace: [...(m.toolTrace ?? []), event.entry] }
                  : m
              )
            );
          } else if (event.type === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: event.text, toolTrace: event.toolTrace }
                  : m
              )
            );
            if (event.preview) setPreview(event.preview as OrderPreviewResult);
            if (event.cart) setCart(event.cart as CartView);
            if (event.order) {
              const ord = event.order as { order_id?: string };
              setPreview(null);
              if (ord.order_id) {
                const trackRes = await fetch(`/api/orders/${ord.order_id}`);
                if (trackRes.ok) {
                  const tracked = (await trackRes.json()) as TrackOrderResult;
                  lastOrderStatusRef.current = tracked.status;
                  setActiveOrder(tracked);
                }
              }
            }
            await refreshCart();
          } else if (event.type === "error") {
            setChatError(event.message ?? "Agent error.");
          }
        }
      }
    } catch {
      setChatError("Streaming connection failed.");
    } finally {
      setSending(false);
    }
  }

  if (booting) {
    return (
      <main className="flex min-h-screen items-center justify-center text-sm text-stone-500">
        Loading Twiggy Genie...
      </main>
    );
  }

  if (!user || !profile) {
    return (
      <AuthPanel
        onAuthenticated={async ({ user: u, profile: p }) => {
          setUser(u);
          setProfile(p);
          await refreshCart();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div>
            <h1 className="text-lg font-bold text-stone-900">Twiggy Genie</h1>
            <p className="text-xs text-stone-500">
              {profile.city} · {profile.diet}
              {profile.allergens.length > 0
                ? ` · no ${profile.allergens.join(", ")}`
                : ""}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="rounded-lg border border-stone-300 px-3 py-1.5 font-medium text-stone-700 hover:bg-stone-50"
            >
              Profile
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg border border-stone-300 px-3 py-1.5 font-medium text-stone-700 hover:bg-stone-50"
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-3">
        <section className="flex h-[calc(100vh-110px)] flex-col rounded-2xl border border-stone-200 bg-white shadow-sm lg:col-span-2">
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.length === 0 && (
              <div className="space-y-3 py-8 text-center">
                <p className="text-sm font-medium text-stone-700">
                  What are you craving today?
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => sendMessage(prompt)}
                      className="rounded-full border border-stone-300 bg-stone-50 px-3 py-1.5 text-xs text-stone-700 hover:border-amber-600 hover:text-amber-800"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === "user" ? "items-end" : "items-start"
                }`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap ${
                    msg.role === "user"
                      ? "bg-amber-700 text-white"
                      : "bg-stone-100 text-stone-900"
                  }`}
                >
                  {msg.content || (sending && msg.role === "assistant" ? "Thinking..." : "")}
                </div>
                {msg.role === "assistant" && msg.toolTrace && (
                  <div className="w-full max-w-[85%]">
                    <ToolTraceAccordion trace={msg.toolTrace} />
                  </div>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          {chatError && (
            <p className="mx-4 mb-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
              {chatError}
            </p>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(input);
            }}
            className="flex gap-2 border-t border-stone-200 p-3"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder="Ask Genie in English or Hinglish..."
              className="flex-1 rounded-xl border border-stone-300 px-3 py-2 text-sm outline-none focus:border-amber-600"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="rounded-xl bg-amber-700 px-5 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
            >
              {sending ? "..." : "Send"}
            </button>
          </form>
        </section>

        <CartOrderPanel
          cart={cart}
          preview={preview}
          activeOrder={activeOrder}
          onOrderUpdated={handleOrderUpdated}
        />
      </main>

      {showProfile && (
        <ProfileDrawer
          profile={profile}
          onSaved={(next) => {
            setProfile(next);
            refreshCart();
          }}
          onClose={() => setShowProfile(false)}
        />
      )}
    </div>
  );
}
