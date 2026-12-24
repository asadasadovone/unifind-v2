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

// Uses the public anon key. RLS blocks SELECT on ai_usage; the data comes
// from the security-definer function admin_usage_stats, which verifies the
// shared token against the admin_config table before returning anything.
function anonClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false } })
}

function totalsFromRpc(row) {
  const input = Number(row?.input_tokens || 0)
  const output = Number(row?.output_tokens || 0)
  const topUsers = Array.isArray(row?.top_users) ? row.top_users : []
  return {
    signups:         Number(row?.signups || 0),
    chattingUsers:   Number(row?.chatting_users || 0),
    totalMessages:   Number(row?.total_messages || 0),
    medianPerChat:   Number(row?.median_messages_per_chat || 0),
    totalInput:      input,
    totalOutput:     output,
    costUsd:         (input / 1_000_000) * COST.input_per_1m_usd
                   + (output / 1_000_000) * COST.output_per_1m_usd,
    anonMessages:    Number(row?.anon_messages || 0),
    signedInMessages: Number(row?.signed_in_messages || 0),
    topUsers: topUsers.map(u => {
      const i = Number(u?.input_tokens || 0)
      const o = Number(u?.output_tokens || 0)
      return {
        userId: u?.user_id,
        input:  i,
        output: o,
        usd:   (i / 1_000_000) * COST.input_per_1m_usd
             + (o / 1_000_000) * COST.output_per_1m_usd,
      }
    }),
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
  // about this page should be enumerable from the outside. The RPC does a
  // second token check against admin_config, so the env var and the DB
  // token must both match for data to come back.
  if (!expected || provided !== expected) notFound()

  const client = anonClient()
  let s7, s30, err = null
  if (!client) {
    err = 'NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY not set.'
  } else {
    try {
      const [r7, r30] = await Promise.all([
        client.rpc('admin_usage_stats', { p_token: provided, p_days: 7 }),
        client.rpc('admin_usage_stats', { p_token: provided, p_days: 30 }),
      ])
      if (r7.error) throw r7.error
      if (r30.error) throw r30.error
      s7 = totalsFromRpc(r7.data)
      s30 = totalsFromRpc(r30.data)
    } catch (e) {
      // 'forbidden' means the DB-side token in admin_config does not match
      // what the env var contains — surface it so the operator can fix it.
      err = e?.message || String(e)
    }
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
