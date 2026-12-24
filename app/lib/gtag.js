// Google Ads conversion tracking. The call is wrapped so missing gtag
// (ad blockers, SSR, offline) can never throw.

export const GOOGLE_ADS_ID =
  process.env.NEXT_PUBLIC_GOOGLE_ADS_ID || 'AW-18653228208'

export const GOOGLE_ADS_SIGNUP_LABEL =
  process.env.NEXT_PUBLIC_GOOGLE_ADS_SIGNUP_LABEL ||
  'AW-18653228208/OcYRCMrKqdMdELDZxr5F'

const DEDUP_PREFIX = 'uniask_signup_conv_'

function hasGtag() {
  return typeof window !== 'undefined' && typeof window.gtag === 'function'
}

export function trackSignupConversion(userId) {
  if (!hasGtag()) return
  // Per-user dedup so email + Google + confirmation-return paths never fire
  // the same signup twice, even across reloads.
  if (userId && typeof window !== 'undefined') {
    try {
      const key = DEDUP_PREFIX + userId
      if (window.localStorage.getItem(key)) return
      window.localStorage.setItem(key, '1')
    } catch {
      // Private mode or disabled storage — proceed without dedup.
    }
  }
  try {
    window.gtag('event', 'conversion', {
      send_to: GOOGLE_ADS_SIGNUP_LABEL,
      value: 1.0,
      currency: 'EUR',
    })
  } catch {
    // Never let analytics break signup.
  }
}
