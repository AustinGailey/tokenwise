import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tokenwise — LLM cost gateway with a per-request savings ledger",
  description:
    "Savings-first AI cost optimization. Visualize your LLM spend and automatically cut it with prompt caching and exact-match response caching.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
