// Thin PostHog wrapper. Every call is guarded so a missing or blocked
// posthog-js (ad blockers, SSR, offline) can never throw and bring the UI
// down. Nothing in this module ever sends user email, name, or chat text.

import posthog from 'posthog-js'

let initialized = false

export function initAnalytics() {
  if (typeof window === 'undefined' || initialized) return
  const key = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST
  if (!key) return
  try {
    posthog.init(key, {
      api_host: host || 'https://us.i.posthog.com',
      // Session recording is explicitly on; masking covers text so free-form
      // chat input and form fields are not captured verbatim.
      session_recording: {
        maskAllInputs: true,
        maskTextSelector: '*',
      },
      capture_pageview: true,
      autocapture: true,
      persistence: 'localStorage+cookie',
    })
    initialized = true
  } catch {
    // Keep going — analytics must never break the app.
  }
}

export function identifyUser(userId) {
  if (!initialized || !userId) return
  try { posthog.identify(userId) } catch {}
}

export function resetUser() {
  if (!initialized) return
  try { posthog.reset() } catch {}
}

function capture(event, props) {
  if (!initialized) return
  try { posthog.capture(event, props || {}) } catch {}
}

// Event helpers — the names and property shapes live here so the rest of
// the codebase cannot accidentally send an email or a message body.

export function trackSearchPerformed({ field, country, level, tuitionMax }) {
  capture('search_performed', {
    field: field || null,
    country: country || null,
    level: level || null,
    tuition_max: Number.isFinite(tuitionMax) ? tuitionMax : null,
  })
}

export function trackChatOpened({ programId }) {
  capture('chat_opened', { program_id: programId || null })
}

export function trackChatMessageSent({ messageIndex }) {
  capture('chat_message_sent', { message_index: messageIndex })
}

export function trackSignupStarted({ method }) {
  capture('signup_started', { method })
}

export function trackSignupCompleted({ method }) {
  capture('signup_completed', { method })
}

export function trackProgramSaved({ programId }) {
  capture('program_saved', { program_id: programId || null })
}

// Stable per-browser anonymous id for the usage table, so visits before
// sign-in can be stitched together. Lives in localStorage and never leaves
// this browser except as `session_id` on the usage row.
const SID_KEY = 'uniask_anon_sid'

export function getAnonSessionId() {
  if (typeof window === 'undefined') return null
  try {
    let v = window.localStorage.getItem(SID_KEY)
    if (!v) {
      v = (crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36))
      window.localStorage.setItem(SID_KEY, v)
    }
    return v
  } catch {
    return null
  }
}
