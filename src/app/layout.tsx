import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Display face for page H1s and the single largest headline number on
// each screen only — body/UI copy stays Geist Sans.
const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "Vanrekha — Pench Tiger Intelligence",
    template: "%s — Vanrekha · Pench Tiger Intelligence",
  },
  description:
    "Vanrekha — AI-powered wildlife monitoring & movement intelligence for Pench Tiger Reserve: camera-trap image analysis, individual tiger identification, movement tracking, and anomaly alerts.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Vanrekha",
    statusBarStyle: "black-translucent",
  },
};

/** viewport export — themeColor lives here in Next 14+, not in metadata. */
export const viewport: Viewport = {
  themeColor: "#f7f5ef",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} ${spaceGrotesk.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-forest text-ink">
        {children}
      </body>
    </html>
  );
}
