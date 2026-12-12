// POST /studio/velmora/turn
// Protected by functions/studio/_middleware.ts (studio login).
// Thin proxy to Poe's OpenAI-compatible chat API so the key never reaches the page.
//
// Request:  { system: string, messages: [{ role: "user" | "assistant", content: string }] }
// Response: { text: string }  or  { error: string }

interface Env {
  POE_API_KEY: string;
  VELMORA_MODEL?: string; // defaults to claude-haiku-5.5
}

type Msg = { role: "user" | "assistant"; content: string };

const POE_URL = "https://api.poe.com/v1/chat/completions";
const DEFAULT_MODEL = "claude-haiku-5.5";
const MAX_SYSTEM_CHARS = 60_000; // room for rules + ledger + dossiers
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 8_000;
const MAX_TOKENS = 1_200;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.POE_API_KEY) return json({ error: "Server is missing POE_API_KEY" }, 500);

  let body: { system?: unknown; messages?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "Body must be JSON" }, 400);
  }

  const system = typeof body.system === "string" ? body.system : "";
  const raw = Array.isArray(body.messages) ? body.messages : null;
  if (!raw || raw.length === 0) return json({ error: "messages is required" }, 400);
  if (system.length > MAX_SYSTEM_CHARS) return json({ error: "system is too long" }, 413);
  if (raw.length > MAX_MESSAGES) return json({ error: "Too many messages" }, 413);

  const messages: Msg[] = [];
  for (const m of raw) {
    const role = (m as Msg)?.role;
    const content = (m as Msg)?.content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
      return json({ error: "Each message needs role user|assistant and string content" }, 400);
    }
    if (content.length > MAX_MESSAGE_CHARS) return json({ error: "A message is too long" }, 413);
    messages.push({ role, content });
  }

  const upstream = await fetch(POE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.POE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: env.VELMORA_MODEL || DEFAULT_MODEL,
      max_tokens: MAX_TOKENS,
      messages: system ? [{ role: "system", content: system }, ...messages] : messages,
    }),
  });

  if (!upstream.ok) {
    const detail = (await upstream.text()).slice(0, 300);
    return json({ error: `Model call failed (${upstream.status})`, detail }, 502);
  }

  const data = (await upstream.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const text = data.choices?.[0]?.message?.content ?? "";
  return json({ text });
};
