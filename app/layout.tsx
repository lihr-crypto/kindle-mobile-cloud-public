import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "日常工作台",
  description: "免账号的手机工作台，日历天气、待办与 AI 额度。",
  icons: {
    icon: [{ url: "/icon.svg?v=20261020", type: "image/svg+xml" }],
    shortcut: [{ url: "/icon.svg?v=20261020", type: "image/svg+xml" }],
    apple: [
      {
        url: "/icon-180.png?v=20261020",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
