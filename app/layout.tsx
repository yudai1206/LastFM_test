import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Last.fm Sandbox",
  description: "Last.fm API verification app for Music Walk Map",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
