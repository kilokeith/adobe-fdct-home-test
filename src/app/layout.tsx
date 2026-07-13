import type { Metadata } from "next";
import { adobeCleanSans, adobeCleanCond } from "./fonts";
import "./globals.css";
import { AuthGate } from "@/components/AuthGate";

export const metadata: Metadata = {
  title: "Creative Automation — Adobe",
  description: "Generate on-brand social ad variants across ratios and locales",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${adobeCleanSans.variable} ${adobeCleanCond.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col antialiased">
        <AuthGate>{children}</AuthGate>
      </body>
    </html>
  );
}
