import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Dashboard } from "./components/Dashboard";
import { Editor } from "./components/Editor";
import { MetricsPage } from "./components/MetricsPage";
import { mockProjects, type MockProject } from "./data/mock";
import { apiRequest, createProject as createApiProject, type ProjectSummary } from "./lib/api";
import { CommandPalette } from "./components/CommandPalette";
import { Modal } from "./components/ui/design-system";

type ToastMessage = {
  id: number;
  message: string;
};

export default function App() {
  const [projects, setProjects] = useState(mockProjects);
  const [activeProject, setActiveProject] = useState<MockProject | null>(null);
  const [showMetrics, setShowMetrics] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const notify = useCallback((message: string) => {
    if (toastTimer.current !== undefined) {
      window.clearTimeout(toastTimer.current);
    }
    const id = Date.now();
    setToast({ id, message });
    toastTimer.current = window.setTimeout(() => setToast(null), 3000);
  }, []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandPaletteOpen(true);
      }
      if (event.key === "?") setShortcutsOpen(true);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => setIsLoading(false), 700);
    void apiRequest<ProjectSummary[]>("/projects")
      .then((apiProjects) => {
        if (!active) return;
        setProjects(apiProjects.map((apiProject, index) => {
          const sample = mockProjects[index % mockProjects.length];
          return {
            ...sample,
            id: apiProject._id,
            name: apiProject.name,
            updated: "In ReelCraft",
            clips: 0
          };
        }));
      })
      .catch((error: unknown) => {
        if (active) {
          notify(error instanceof Error
            ? `Showing demo projects: ${error.message}`
            : "Showing demo projects because the API is unavailable.");
        }
      })
      .finally(() => {
        if (active) {
          window.clearTimeout(timer);
          setIsLoading(false);
        }
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (toastTimer.current !== undefined) {
        window.clearTimeout(toastTimer.current);
      }
    };
  }, [notify]);

  async function createProject() {
    try {
      const created = await createApiProject("Untitled project");
      const project: MockProject = {
        id: created._id,
        name: created.name,
        updated: "Just now",
        duration: "00:00",
        clips: 0,
        cover: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1200&q=85",
        accent: "violet"
      };
      setProjects((current) => [project, ...current.filter((item) => /^[a-f\d]{24}$/i.test(item.id))]);
      setShowMetrics(false);
      setActiveProject(project);
    } catch (error) {
      notify(error instanceof Error ? `Could not create project: ${error.message}` : "Could not create project.");
    }
  }

  return (
    <div className="app-shell">
      <AnimatePresence mode="wait" initial={false}>
        {showMetrics && !activeProject ? (
          <motion.div
            key="metrics"
            className="page-frame"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
          >
            <MetricsPage onBack={() => setShowMetrics(false)} />
          </motion.div>
        ) : activeProject ? (
          <motion.div
            key="editor"
            className="page-frame"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
          >
            <Editor
              project={activeProject}
              onBack={() => setActiveProject(null)}
              onOpenProject={(nextProject) => setActiveProject(nextProject)}
              onToast={notify}
            />
          </motion.div>
        ) : (
          <motion.div
            key="dashboard"
            className="page-frame"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
          >
            <Dashboard
              projects={projects}
              isLoading={isLoading}
              onCreateProject={createProject}
              onOpenProject={(project) => {
                setShowMetrics(false);
                setActiveProject(project);
              }}
              onOpenMetrics={() => setShowMetrics(true)}
              onTryDemo={() => {
                const demoProject = mockProjects[0];
                if (demoProject) {
                  setShowMetrics(false);
                  setActiveProject({
                    ...demoProject,
                    id: "demo-project",
                    name: "ReelCraft interactive demo"
                  });
                }
              }}
              onToast={notify}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            className="toast"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.18 }}
          >
            <span className="toast-indicator" />
            {toast.message}
          </motion.div>
        )}
      </AnimatePresence>

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onAction={(action) => {
          if (action === "new") void createProject();
          if (action === "undo") notify("Undo is available inside the editor timeline.");
          if (action === "redo") notify("Redo is available inside the editor timeline.");
          if (action === "ai") notify("Open a project to use the ReelCraft AI editor.");
          if (action === "shortcuts") setShortcutsOpen(true);
        }}
      />
      <Modal open={shortcutsOpen} title="Keyboard shortcuts" onClose={() => setShortcutsOpen(false)}>
        <div className="space-y-2 text-sm text-white/70">
          <p className="flex justify-between"><span>Command palette</span><kbd className="rounded border border-white/10 px-2 py-1 font-mono">Ctrl/⌘ K</kbd></p>
          <p className="flex justify-between"><span>Keyboard shortcuts</span><kbd className="rounded border border-white/10 px-2 py-1 font-mono">?</kbd></p>
          <p className="flex justify-between"><span>Undo</span><kbd className="rounded border border-white/10 px-2 py-1 font-mono">Ctrl/⌘ Z</kbd></p>
          <p className="flex justify-between"><span>Redo</span><kbd className="rounded border border-white/10 px-2 py-1 font-mono">Ctrl/⌘ Shift Z</kbd></p>
        </div>
      </Modal>
    </div>
  );
}
