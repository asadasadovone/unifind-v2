import { notFound } from 'next/navigation'
import { createClient } from '@supabase/supabase-js'

// Edit these to re-price the report. Figures here are USD per 1M tokens for
// the model used by the chat route (Claude Sonnet 4.6).
const COST = {
  input_per_1m_usd: 3.0,
  output_per_1m_usd: 15.0,
}

export const dynamic = 'force-dynamic'
export const revalidate = 0

// This page needs to read ai_usage with RLS bypassed. The anon key cannot
// select (by design in the migration); the SUPABASE_SERVICE_ROLE_KEY env var
// is what makes it work.
function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false } })
}

async function windowStats(client, sinceIso) {
  const { data: usage, error: usageErr } = await client
    .from('ai_usage')
    .select('user_id, session_id, input_tokens, output_tokens')
    .gte('created_at', sinceIso)
  if (usageErr) throw usageErr

  const totalInput = usage.reduce((n, r) => n + (r.input_tokens || 0), 0)
  const totalOutput = usage.reduce((n, r) => n + (r.output_tokens || 0), 0)
  const costUsd =
    (totalInput / 1_000_000) * COST.input_per_1m_usd +
    (totalOutput / 1_000_000) * COST.output_per_1m_usd

  const chattingUsers = new Set(usage.filter(r => r.user_id).map(r => r.user_id))

  // Median messages per chat. A "chat" is grouped by (user_id or session_id).
  const chatCounts = new Map()
  for (const r of usage) {
    const key = r.user_id || r.session_id || '_'
    chatCounts.set(key, (chatCounts.get(key) || 0) + 1)
  }
  const counts = [...chatCounts.values()].sort((a, b) => a - b)
  const median = counts.length === 0 ? 0
    : counts.length % 2 === 1 ? counts[(counts.length - 1) / 2]
    : (counts[counts.length / 2 - 1] + counts[counts.length / 2]) / 2

  const anonMessages = usage.filter(r => !r.user_id).length
  const signedInMessages = usage.filter(r => r.user_id).length

  // Top 10 users by combined token spend.
  const perUser = new Map()
  for (const r of usage) {
    if (!r.user_id) continue
    const cur = perUser.get(r.user_id) || { input: 0, output: 0 }
    cur.input += r.input_tokens || 0
    cur.output += r.output_tokens || 0
    perUser.set(r.user_id, cur)
  }
  const topUsers = [...perUser.entries()]
    .map(([userId, t]) => {
      const usd =
        (t.input / 1_000_000) * COST.input_per_1m_usd +
        (t.output / 1_000_000) * COST.output_per_1m_usd
      return { userId, input: t.input, output: t.output, usd }
    })
    .sort((a, b) => b.usd - a.usd)
    .slice(0, 10)

  // Signups within the window: count user_ids whose first ai_usage row is
  // in this window AND who did not appear earlier. Without a profiles table
  // we approximate via earliest-seen, which matches the "signed-in users
  // active this window" intent for stats purposes.
  const { data: earliestRows, error: earliestErr } = await client
    .from('ai_usage')
    .select('user_id, created_at')
    .not('user_id', 'is', null)
    .order('created_at', { ascending: true })
  if (earliestErr) throw earliestErr
  const firstSeen = new Map()
  for (const r of earliestRows) {
    if (!firstSeen.has(r.user_id)) firstSeen.set(r.user_id, r.created_at)
  }
  const sinceMs = Date.parse(sinceIso)
  const signups = [...firstSeen.values()].filter(t => Date.parse(t) >= sinceMs).length

  return {
    signups,
    chattingUsers: chattingUsers.size,
    totalMessages: usage.length,
    medianPerChat: median,
    totalInput,
    totalOutput,
    costUsd,
    topUsers,
    anonMessages,
    signedInMessages,
  }
}

function fmtInt(n) { return (n ?? 0).toLocaleString('en-US') }
function fmtUsd(n) { return `$${(n ?? 0).toFixed(2)}` }

const td = { border: '1px solid #e5e5e5', padding: '6px 10px', textAlign: 'left' }
const th = { ...td, background: '#f5f5f5', fontWeight: 600 }

function Row({ label, a, b }) {
  return (
    <tr>
      <td style={td}>{label}</td>
      <td style={{ ...td, textAlign: 'right' }}>{a}</td>
      <td style={{ ...td, textAlign: 'right' }}>{b}</td>
    </tr>
  )
}

function Section({ title, s7, s30 }) {
  return (
    <>
      <h2 style={{ fontSize: 18, marginTop: 28, marginBottom: 8 }}>{title}</h2>
      <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
        <thead>
          <tr>
            <th style={th}>Metric</th>
            <th style={{ ...th, textAlign: 'right' }}>Last 7d</th>
            <th style={{ ...th, textAlign: 'right' }}>Last 30d</th>
          </tr>
        </thead>
        <tbody>
          <Row label="Signups"                       a={fmtInt(s7.signups)}         b={fmtInt(s30.signups)} />
          <Row label="Users who sent ≥1 message"     a={fmtInt(s7.chattingUsers)}   b={fmtInt(s30.chattingUsers)} />
          <Row label="Total chat messages"           a={fmtInt(s7.totalMessages)}   b={fmtInt(s30.totalMessages)} />
          <Row label="Median messages per chat"      a={fmtInt(s7.medianPerChat)}   b={fmtInt(s30.medianPerChat)} />
          <Row label="Input tokens"                  a={fmtInt(s7.totalInput)}      b={fmtInt(s30.totalInput)} />
          <Row label="Output tokens"                 a={fmtInt(s7.totalOutput)}     b={fmtInt(s30.totalOutput)} />
          <Row label="Estimated cost (USD)"          a={fmtUsd(s7.costUsd)}         b={fmtUsd(s30.costUsd)} />
          <Row label="Messages — anonymous"          a={fmtInt(s7.anonMessages)}    b={fmtInt(s30.anonMessages)} />
          <Row label="Messages — signed in"          a={fmtInt(s7.signedInMessages)} b={fmtInt(s30.signedInMessages)} />
        </tbody>
      </table>
    </>
  )
}

function TopUsers({ title, rows }) {
  return (
    <>
      <h2 style={{ fontSize: 18, marginTop: 28, marginBottom: 8 }}>{title}</h2>
      {rows.length === 0 ? (
        <p style={{ fontSize: 14, color: '#666' }}>No signed-in usage in this window.</p>
      ) : (
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
          <thead>
            <tr>
              <th style={th}>#</th>
              <th style={th}>User ID</th>
              <th style={{ ...th, textAlign: 'right' }}>Input tokens</th>
              <th style={{ ...th, textAlign: 'right' }}>Output tokens</th>
              <th style={{ ...th, textAlign: 'right' }}>Estimated USD</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.userId}>
                <td style={td}>{i + 1}</td>
                <td style={{ ...td, fontFamily: 'monospace', fontSize: 12 }}>{r.userId}</td>
                <td style={{ ...td, textAlign: 'right' }}>{fmtInt(r.input)}</td>
                <td style={{ ...td, textAlign: 'right' }}>{fmtInt(r.output)}</td>
                <td style={{ ...td, textAlign: 'right' }}>{fmtUsd(r.usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

export default async function AdminStatsPage({ searchParams }) {
  const expected = process.env.ADMIN_STATS_TOKEN
  const provided = typeof searchParams?.token === 'string' ? searchParams.token : ''
  // Both a missing env var and a wrong token yield the same 404 — nothing
  // about this page should be enumerable from the outside.
  if (!expected || provided !== expected) notFound()

  const client = adminClient()
  if (!client) {
    return (
      <main style={{ maxWidth: 900, margin: '40px auto', padding: '0 20px', fontFamily: 'Geist, sans-serif' }}>
        <h1 style={{ fontSize: 22 }}>Stats</h1>
        <p style={{ color: '#b00020' }}>
          SUPABASE_SERVICE_ROLE_KEY is not set in the environment, so this page
          cannot read ai_usage (RLS blocks the anon key by design). Add the
          service role key in Vercel and reload.
        </p>
      </main>
    )
  }

  const now = Date.now()
  const iso7 = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString()
  const iso30 = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString()

  let s7, s30, err = null
  try {
    ;[s7, s30] = await Promise.all([windowStats(client, iso7), windowStats(client, iso30)])
  } catch (e) {
    err = e?.message || String(e)
  }

  return (
    <main style={{ maxWidth: 900, margin: '40px auto', padding: '0 20px', fontFamily: 'Geist, sans-serif', color: '#111' }}>
      <h1 style={{ fontSize: 22, marginBottom: 4 }}>UniAsk — Admin stats</h1>
      <p style={{ fontSize: 12, color: '#666', marginBottom: 20 }}>
        Rates: input ${COST.input_per_1m_usd.toFixed(2)} / 1M, output ${COST.output_per_1m_usd.toFixed(2)} / 1M.
        Edit at top of app/admin/stats/page.js.
      </p>
      {err ? (
        <p style={{ color: '#b00020' }}>Failed to load: {err}</p>
      ) : (
        <>
          <Section title="Activity" s7={s7} s30={s30} />
          <TopUsers title="Top 10 users by token spend (last 30d)" rows={s30.topUsers} />
        </>
      )}
    </main>
  )
}
