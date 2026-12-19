import { NextResponse } from 'next/server';
import {
  ExplainError,
  MESSAGES,
  allowRequest,
  cacheGet,
  cacheKey,
  cacheSet,
  clientIp,
  explain,
  followUp,
  isConfigured,
  parseChatMessages,
  parseExplainBody,
} from '@/lib/explain';

/* "Explain this" for a selection in a lesson. Open to anonymous readers;
   abuse is held back by a per-IP limit in lib/explain.ts.

   POST { text, context?, topic?, section? }
   200  { explanation, kind: 'word' | 'passage' }

   Follow-up chat: add messages: [{ role: 'assistant' | 'user', text }, ...]
   (the explanation first, the reader's question last) and get 200 { reply }.
   4xx/5xx { error }  (a message that can be shown to the reader as is) */

// Gemini gets 20s before we give up on it.
export const maxDuration = 30;

const noStore = { 'Cache-Control': 'no-store' };
const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: noStore });

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);

  let input;
  let messages;
  try {
    input = parseExplainBody(body);
    messages = parseChatMessages(body);
  } catch (err) {
    if (err instanceof ExplainError) return fail(err.status, err.message);
    throw err;
  }

  if (!isConfigured()) return fail(503, MESSAGES.notConfigured);

  if (messages) {
    if (!allowRequest(clientIp(req))) return fail(429, MESSAGES.rateLimited);
    try {
      const reply = await followUp(input, messages);
      return NextResponse.json({ reply }, { headers: noStore });
    } catch (err) {
      if (err instanceof ExplainError) return fail(err.status, err.message);
      console.error('[explain] unexpected follow-up failure', err instanceof Error ? err.message : err);
      return fail(502, MESSAGES.upstream);
    }
  }

  // Repeat look-ups are free: serve them before counting against the limit.
  const key = cacheKey(input);
  const cached = cacheGet(key);
  if (cached) return NextResponse.json({ explanation: cached, kind: input.kind }, { headers: noStore });

  if (!allowRequest(clientIp(req))) return fail(429, MESSAGES.rateLimited);

  try {
    const explanation = await explain(input);
    cacheSet(key, explanation);
    return NextResponse.json({ explanation, kind: input.kind }, { headers: noStore });
  } catch (err) {
    if (err instanceof ExplainError) return fail(err.status, err.message);
    console.error('[explain] unexpected failure', err instanceof Error ? err.message : err);
    return fail(502, MESSAGES.upstream);
  }
}
