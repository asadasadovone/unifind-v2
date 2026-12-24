import Script from 'next/script'
import './globals.css'
import { GOOGLE_ADS_ID } from './lib/gtag'
import AnalyticsProvider from './components/AnalyticsProvider'

export const metadata = {
  title: 'UniAsk — Find Your University',
  description: 'Ask AI about any university program — admissions, scholarships, requirements, life abroad. Compare 12,400+ programs worldwide.',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link
          href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600;700;800&family=Instrument+Serif:ital@0;1&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <Script
          src={`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ADS_ID}`}
          strategy="afterInteractive"
        />
        <Script id="google-ads-init" strategy="afterInteractive">
          {`
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            window.gtag = gtag;
            gtag('js', new Date());
            gtag('config', '${GOOGLE_ADS_ID}');
          `}
        </Script>
        <AnalyticsProvider />
        {children}
      </body>
    </html>
  )
}
