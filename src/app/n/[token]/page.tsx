import type { Metadata } from "next";
import Link from "next/link";
import { SharedNotesClient } from "@/components/SharedNotesClient";
import { getFullMeetingBundle, getMeetingByShareToken } from "@/db/repository";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const meeting = await getMeetingByShareToken(token);
  if (!meeting) {
    return {
      title: "Shared Notes Unavailable — CallNotes",
      robots: { index: false, follow: false },
    };
  }
  const bundle = await getFullMeetingBundle(meeting.id);
  const title = bundle?.notes?.title || meeting.title || "Meeting Notes";
  const description =
    bundle?.notes?.summary?.[0] ||
    `Read-only meeting summary, decisions, action items, and transcript from ${meeting.hostName}.`;

  return {
    title: `${title} — CallNotes`,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      title: `${title} — CallNotes`,
      description,
      type: "article",
    },
  };
}

export default async function SharedNotesPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const meeting = await getMeetingByShareToken(token);

  if (!meeting) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] p-6">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Shared link not found or revoked
          </h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            This CallNotes link may have expired or been revoked by the meeting host.
          </p>
          <Link
            href="/"
            className="mt-5 inline-block rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Go to CallNotes
          </Link>
        </div>
      </main>
    );
  }

  const bundle = await getFullMeetingBundle(meeting.id);
  if (!bundle) {
    return null;
  }

  return (
    <SharedNotesClient
      bundle={{
        meeting: bundle.meeting,
        notes: bundle.notes,
        actionItems: bundle.actionItems,
        highlights: bundle.highlights,
        segments: bundle.segments,
      }}
    />
  );
}
