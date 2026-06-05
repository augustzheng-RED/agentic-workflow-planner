import type { ProjectWithSessions, SessionRecord } from "@/lib/types";

type SessionRailProps = {
  projects: ProjectWithSessions[];
  unassignedSessions: SessionRecord[];
  activeSessionId: string | null;
  activeProjectId: string | null;
  onCreateNew: (projectId?: string | null) => void;
  onCreateProjectFromWorkspace: () => void;
  onResume: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
  onDeleteProject: (projectId: string) => void;
};

export function SessionRail({
  projects,
  unassignedSessions,
  activeSessionId,
  activeProjectId,
  onCreateNew,
  onCreateProjectFromWorkspace,
  onResume,
  onDelete,
  onDeleteProject
}: SessionRailProps) {
  return (
    <aside className="session-rail" aria-label="Projects and sessions">
      <div className="rail-shell">
        <div className="rail-brand">
          <strong>Agentic Workflow</strong>
          <span>Project-scoped memory</span>
        </div>

        <section className="rail-section">
          <div className="rail-section-head">
            <h2>Projects</h2>
            <button className="rail-inline-action" type="button" onClick={onCreateProjectFromWorkspace}>
              New project
            </button>
          </div>
          <div className="project-list">
            {projects.length === 0 ? <p className="rail-empty">No projects yet.</p> : null}
            {projects.map((project) => {
              const isActiveProject = project.id === activeProjectId;
              return (
                <section
                  key={project.id}
                  className={`project-group ${isActiveProject ? "project-group-active" : ""}`}
                >
                  <div className="project-group-header">
                    <div className="project-group-title">
                      <strong>{project.name}</strong>
                    </div>
                    <div className="project-group-actions">
                      <button
                        className="rail-inline-action"
                        type="button"
                        onClick={() => onCreateNew(project.id)}
                      >
                        New chat
                      </button>
                      <button
                        className="project-group-delete"
                        type="button"
                        aria-label={`Delete project ${project.name}`}
                        onClick={() => onDeleteProject(project.id)}
                      >
                        x
                      </button>
                    </div>
                  </div>
                  <div className="session-list">
                    {project.sessions.length === 0 ? (
                      <p className="project-empty-state">No chats yet.</p>
                    ) : (
                      project.sessions.map((session) => (
                        <SessionChip
                          key={session.id}
                          session={session}
                          isActive={session.id === activeSessionId}
                          onResume={onResume}
                          onDelete={onDelete}
                        />
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </section>

        <section className="rail-section rail-subsection">
          <div className="rail-section-head">
            <h2>Chats</h2>
            <button className="rail-inline-action" type="button" onClick={() => onCreateNew(null)}>
              New
            </button>
          </div>
          <div className="session-list">
            {unassignedSessions.length === 0 ? (
              <p className="rail-empty">No unassigned chats.</p>
            ) : (
              unassignedSessions.map((session) => (
                <SessionChip
                  key={session.id}
                  session={session}
                  isActive={session.id === activeSessionId}
                  onResume={onResume}
                  onDelete={onDelete}
                />
              ))
            )}
          </div>
        </section>
      </div>
    </aside>
  );
}

function SessionChip({
  session,
  isActive,
  onResume,
  onDelete
}: {
  session: SessionRecord;
  isActive: boolean;
  onResume: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
}) {
  return (
    <div className={`session-chip ${isActive ? "session-chip-active" : ""}`}>
      <button className="session-chip-main" type="button" onClick={() => onResume(session.id)}>
        <strong>{session.title ?? "Untitled session"}</strong>
      </button>
      <button
        className="icon-danger session-chip-delete"
        type="button"
        aria-label={`Delete ${session.title ?? "session"}`}
        onClick={() => onDelete(session.id)}
      >
        x
      </button>
    </div>
  );
}
