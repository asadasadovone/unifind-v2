import { createClient } from '@supabase/supabase-js'

const MODEL = 'claude-sonnet-4-6'

// Fire-and-forget usage logger. Uses the anon key because the migration
// grants anon INSERT on ai_usage; the admin stats page reads with elevated
// creds. Anything that goes wrong here is swallowed with a warning — the
// chat response has already been sent to the user and must never be
// affected by analytics failing.
async function logUsage(row) {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!url || !key) return
    const client = createClient(url, key, { auth: { persistSession: false } })
    const { error } = await client.from('ai_usage').insert(row)
    if (error) console.warn('ai_usage insert failed:', error.message)
  } catch (err) {
    console.warn('ai_usage insert threw:', err?.message || err)
  }
}

export async function POST(req) {
  const body = await req.json()
  const {
    messages,
    uniName,
    field,
    location,
    programId = null,
    messageIndex = null,
    sessionId = null,
    userId = null,
  } = body

  const systemPrompt = `You are UniAsk AI, a friendly and knowledgeable university advisor helping prospective students learn about ${uniName || 'this university'}${field ? ` — ${field} program` : ''}${location ? ` in ${location}` : ''}. Answer questions concisely and helpfully about admissions requirements, scholarships, tuition costs, visa process, campus life, career prospects, and program details. Use **bold** for key terms, numbers, and important facts. Keep responses focused and under 200 words unless detail is specifically requested.`

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
      'anthropic-beta': 'messages-2023-12-15',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1024,
      stream: true,
      system: systemPrompt,
      messages: messages.map(m => ({ role: m.role, content: m.content })),
    }),
  })

  if (!res.ok) {
    const err = await res.text()
    return new Response(JSON.stringify({ error: err }), { status: 500 })
  }

  // Transform Anthropic SSE stream to plain text stream. While it's running
  // we also pull input_tokens from message_start and output_tokens from
  // message_delta.usage, so a single row can be logged once the stream ends.
  const reader = res.body.getReader()
  const decoder = new TextDecoder()

  let inputTokens = 0
  let outputTokens = 0

  const readable = new ReadableStream({
    async start(controller) {
      let buffer = ''
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() ?? ''
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue
            const data = line.slice(6)
            if (data === '[DONE]') continue
            try {
              const parsed = JSON.parse(data)
              if (parsed.type === 'content_block_delta' && parsed.delta?.type === 'text_delta') {
                controller.enqueue(new TextEncoder().encode(parsed.delta.text))
              } else if (parsed.type === 'message_start') {
                inputTokens = parsed.message?.usage?.input_tokens ?? inputTokens
                outputTokens = parsed.message?.usage?.output_tokens ?? outputTokens
              } else if (parsed.type === 'message_delta' && parsed.usage) {
                // message_delta carries the running total for output_tokens.
                outputTokens = parsed.usage.output_tokens ?? outputTokens
              }
            } catch {}
          }
        }
      } finally {
        controller.close()
        // Fire-and-forget; do not await, do not block the response.
        logUsage({
          user_id: userId || null,
          session_id: sessionId || null,
          model: MODEL,
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          program_id: programId || null,
          message_index: messageIndex,
        })
      }
    }
  })

  return new Response(readable, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  })
}
