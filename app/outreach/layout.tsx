import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./gs.css";
import "./start.css";

const geist = Geist({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-geist" });
const geistMono = Geist_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: { default: "Outreach AI", template: "%s | Outreach AI" },
  description: "Researched leads and drafts in your voice. Nothing is sent without you.",
};

/** Outreach AI, the user view, in the GrowthStory AI design system (website variant). */
export default function OutreachLayout({ children }: LayoutProps<"/outreach">) {
  return <div className={`gs ${geist.variable} ${geistMono.variable}`}>{children}</div>;
}
