import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Shell } from "@/components/Shell";
import { WalletProvider } from "@/lib/wallet";
import "./globals.css";

// next/font downloads these at build time and serves them with the site, so the browser makes no
// request to Google. That keeps the exported site free of runtime fetches, as DeWEB requires.
const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const mono = JetBrains_Mono({ variable: "--font-jbmono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Stipend: give your AI agent a budget, not your keys",
  description:
    "An agent spending vault on X Layer. A TapeOut circuit decides whether each spend is allowed, held for you, or denied.",
};

export const viewport: Viewport = {
  themeColor: "#0E1512",
  colorScheme: "dark",
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body>
        <WalletProvider>
          <Shell>{children}</Shell>
        </WalletProvider>
      </body>
    </html>
  );
}
