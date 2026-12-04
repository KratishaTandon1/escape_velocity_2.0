import { CallNotesWorkspace } from "@/components/CallNotesWorkspace";

export default async function MeetingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <CallNotesWorkspace initialMeetingId={id} />;
}
