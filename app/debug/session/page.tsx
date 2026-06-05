import { redirect } from "next/navigation";

type PageProps = {
  searchParams?: Promise<{
    sessionId?: string;
    projectId?: string;
  }>;
};

export default async function LegacyDebugSessionPage({ searchParams }: PageProps) {
  const params = searchParams ? await searchParams : {};
  const query = new URLSearchParams();

  if (params.sessionId) {
    query.set("sessionId", params.sessionId);
  }

  if (params.projectId) {
    query.set("projectId", params.projectId);
  }

  const nextPath = query.size > 0 ? `/dashboard?${query.toString()}` : "/dashboard";
  redirect(nextPath);
}
