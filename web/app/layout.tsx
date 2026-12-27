import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const description = "Ask your documents and check every answer: answers come only from the files, with sources.";

export const metadata: Metadata = {
  // Preview cards need full addresses
  metadataBase: new URL("https://docproof-ai.vercel.app"),
  title: "DocProof",
  description,
  openGraph: { title: "DocProof", description, url: "/", siteName: "DocProof", type: "website" },
  twitter: { card: "summary_large_image", title: "DocProof", description },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      {/* Extensions such as Grammarly add attributes to body before React loads */}
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
