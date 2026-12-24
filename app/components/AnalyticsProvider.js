'use client'

import { useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { initAnalytics, identifyUser, resetUser } from '../lib/analytics'

// Boots PostHog once per browser session and keeps its identity in step
// with Supabase auth. Nothing renders — it exists only for the effects.
export default function AnalyticsProvider() {
  useEffect(() => {
    initAnalytics()

    // Identify any user already signed in when the tab opens.
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user?.id) identifyUser(session.user.id)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session?.user?.id) identifyUser(session.user.id)
      if (event === 'SIGNED_OUT') resetUser()
    })

    return () => subscription.unsubscribe()
  }, [])

  return null
}
