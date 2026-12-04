import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CallNotes — Live Meeting Transcription & Instant Notes",
  description:
    "Record microphone or shared browser tab audio, stream live diarized transcripts under 2s lag, and share structured notes the moment the call ends.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen antialiased selection:bg-indigo-500/20 selection:text-indigo-600 dark:selection:text-indigo-300">
        {children}
      </body>
    </html>
  );
}
