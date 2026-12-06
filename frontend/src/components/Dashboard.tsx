import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowUpRight,
  Activity,
  Bell,
  ChevronDown,
  Clapperboard,
  Clock3,
  FolderOpen,
  LayoutGrid,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Video
} from "lucide-react";
import { Button } from "./ui/button";
import type { MockProject } from "../data/mock";
import { useAuthStore } from "../store/auth";
import { useNavigate } from "react-router-dom";

type DashboardProps = {
  projects: MockProject[];
  isLoading: boolean;
  onCreateProject: () => void;
  onOpenProject: (project: MockProject) => void;
  onOpenMetrics: () => void;
  onTryDemo: () => void;
  onToast: (message: string) => void;
};

export function Dashboard({
  projects,
  isLoading,
  onCreateProject,
  onOpenProject,
  onOpenMetrics,
  onTryDemo,
  onToast
}: DashboardProps) {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const navigate = useNavigate();
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [search, setSearch] = useState("");
  const [activeNav, setActiveNav] = useState("Your projects");
  const filteredProjects = useMemo(
    () =>
      projects.filter((project) =>
        project.name.toLowerCase().includes(search.toLowerCase())
      ),
    [projects, search]
  );

  return (
    <div className="dashboard-shell">
      <aside className="dashboard-sidebar">
        <button
          className="brand-lockup"
          type="button"
          onClick={() => setActiveNav("Your projects")}
          aria-label="ReelCraft home"
        >
          <span className="brand-mark">
            <Clapperboard size={18} strokeWidth={2.2} />
          </span>
          <span>reelcraft</span>
          <span className="brand-beta">STUDIO</span>
        </button>

        <div className="workspace-switcher">
          <span className="workspace-avatar">S</span>
          <span className="workspace-copy">
            <strong>Studio workspace</strong>
            <small>Free plan</small>
          </span>
          <ChevronDown size={15} className="muted-icon" />
        </div>

        <div className="sidebar-section-label">WORKSPACE</div>
        <nav className="dashboard-nav" aria-label="Main navigation">
          {[
            { label: "Your projects", icon: LayoutGrid },
            { label: "Media library", icon: FolderOpen },
            { label: "Metrics", icon: Activity }
          ].map(({ label, icon: Icon }) => (
            <button
              className={`nav-item ${activeNav === label ? "is-active" : ""}`}
              key={label}
              type="button"
              onClick={() => {
                setActiveNav(label);
                if (label === "Media library") {
                  onToast("Your media library is ready to explore.");
                }
                if (label === "Metrics") onOpenMetrics();
              }}
            >
              <Icon size={17} />
              <span>{label}</span>
              {label === "Your projects" && (
                <span className="nav-count">{projects.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-section-label sidebar-section-spaced">TOOLS</div>
        <button
          className="nav-item"
          type="button"
          onClick={() => onToast("AI tools are ready when you are.")}
        >
          <Sparkles size={17} />
          <span>AI tools</span>
          <span className="new-pill">NEW</span>
        </button>

        <div className="sidebar-bottom">
          <div className="upgrade-card">
            <div className="upgrade-glow" />
            <div className="upgrade-icon"><Sparkles size={15} /></div>
            <strong>Make more with ReelCraft</strong>
            <span>Unlock longer exports and more AI credits.</span>
            <button type="button" onClick={() => onToast("Plan options are coming soon.")}>
              Explore plans <ArrowUpRight size={13} />
            </button>
          </div>
          <button
            className="nav-item settings-link"
            type="button"
            onClick={() => onToast("Workspace settings are coming soon.")}
          >
            <Settings2 size={17} />
            <span>Settings</span>
          </button>
          <div className="profile-row">
            <span className="profile-avatar">AP</span>
            <span className="profile-copy">
              <strong>Alex Parker</strong>
              <small>Personal workspace</small>
            </span>
            <MoreHorizontal size={17} className="muted-icon" />
          </div>
        </div>
      </aside>

      <main className="dashboard-main">
        <header className="dashboard-topbar">
          <div className="breadcrumb">
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{activeNav}</strong>
          </div>
          <div className="dashboard-top-actions">
            <label className="search-box">
              <Search size={16} />
              <input
                aria-label="Search projects"
                placeholder="Search projects"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <kbd>⌘ K</kbd>
            </label>
            <button
              className="icon-button metrics-quick-link"
              type="button"
              aria-label="Open job metrics"
              title="Job metrics"
              onClick={onOpenMetrics}
            >
              <Activity size={16} />
            </button>
            <button
              className="icon-button notification-button"
              type="button"
              aria-label="Notifications"
              onClick={() => onToast("You're all caught up.")}
            >
              <Bell size={17} />
              <span />
            </button>
            <div className="relative">
              <button type="button" className="profile-avatar top-avatar" aria-haspopup="menu" aria-expanded={showProfileMenu} onClick={() => setShowProfileMenu((open) => !open)}>
                {user?.name?.slice(0, 2).toUpperCase() || "CF"}
              </button>
              {showProfileMenu && (
                <div role="menu" className="absolute right-0 top-12 z-50 w-44 rounded-xl border border-white/10 bg-[#12121A] p-1.5 shadow-2xl">
                  <button role="menuitem" type="button" className="block w-full rounded-lg px-3 py-2 text-left text-sm text-white/75 hover:bg-white/[0.06]" onClick={() => setShowProfileMenu(false)}>Profile</button>
                  <button role="menuitem" type="button" className="block w-full rounded-lg px-3 py-2 text-left text-sm text-red-300 hover:bg-white/[0.06]" onClick={() => { void logout().then(() => navigate("/login")); }}>Logout</button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="dashboard-content">
          <motion.section
            className="hero-card"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
          >
            <div className="hero-copy">
              <div className="eyebrow"><Sparkles size={13} /> YOUR CREATIVE SPACE</div>
              <h1>
                Hi{user?.name ? `, ${user.name.split(" ")[0]}` : ""}.
                <br />
                <span>What's your next cut?</span>
              </h1>
              <p>
                Upload your footage and describe the edit. ReelCraft builds the AI edit on a real timeline you can change, undo and export.
              </p>
              <Button
                className="hero-cta"
                onClick={onCreateProject}
              >
                <Plus size={16} />
                New project
                <span className="button-shortcut">N</span>
              </Button>
              <div className="hero-footnote">
                <span className="online-dot" />
                Everything you need, right where you left it.
              </div>
              <button className="demo-project-link" type="button" onClick={onTryDemo}>
                Explore the interactive demo <ArrowUpRight size={12} />
              </button>
            </div>
            <div className="hero-art" aria-hidden="true">
              <div className="hero-art-orbit orbit-one" />
              <div className="hero-art-orbit orbit-two" />
              <div className="hero-preview-card">
                <img
                  src="https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=900&q=85"
                  alt=""
                />
                <div className="hero-preview-shade" />
                <div className="hero-preview-tag">
                  <span><Video size={12} /> EDITING</span>
                  <strong>Coastal mornings</strong>
                </div>
                <div className="hero-preview-play">▶</div>
              </div>
              <div className="floating-pill ai-pill">
                <span className="ai-pill-icon"><Sparkles size={13} /></span>
                AI, meet your next idea
              </div>
              <div className="floating-pill duration-pill">
                <Clock3 size={13} /> 02:48
              </div>
              <div className="hero-waveform">
                {Array.from({ length: 32 }, (_, index) => (
                  <i key={index} style={{ height: `${18 + ((index * 29) % 46)}%` }} />
                ))}
              </div>
            </div>
            <div className="hero-noise" />
          </motion.section>

          <section className="projects-section">
            <div className="section-heading">
              <div>
                <div className="section-kicker">YOUR WORKSPACE</div>
                <h2>Recent projects <span>{projects.length}</span></h2>
              </div>
              <div className="project-controls">
                <div className="sort-control">
                  <span>Last edited</span>
                  <ChevronDown size={14} />
                </div>
                <Button
                  variant="outline"
                  className="new-project-secondary"
                  onClick={onCreateProject}
                >
                  <Plus size={15} />
                  New project
                </Button>
              </div>
            </div>

            {isLoading ? (
              <div className="project-grid" aria-label="Loading projects">
                {Array.from({ length: 4 }, (_, index) => (
                  <div className="project-skeleton" key={index}>
                    <div className="skeleton skeleton-cover" />
                    <div className="skeleton-row">
                      <div className="skeleton skeleton-title" />
                      <div className="skeleton skeleton-menu" />
                    </div>
                    <div className="skeleton skeleton-meta" />
                  </div>
                ))}
              </div>
            ) : filteredProjects.length > 0 ? (
              <div className="project-grid">
                {filteredProjects.map((project, index) => (
                  <motion.article
                    className="project-card"
                    key={project.id}
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: index * 0.06, duration: 0.3 }}
                  >
                    <button
                      type="button"
                      className="project-cover-button"
                      onClick={() => onOpenProject(project)}
                      aria-label={`Open ${project.name}`}
                    >
                      <div className={`project-cover cover-${project.accent}`}>
                        <img src={project.cover} alt="" loading="lazy" />
                        <div className="cover-gradient" />
                        <span className="cover-duration">{project.duration}</span>
                        <span className="cover-open"><ArrowUpRight size={16} /></span>
                        <span className="cover-play">▶</span>
                      </div>
                    </button>
                    <div className="project-card-info">
                      <div className="project-card-title">
                        <button
                          type="button"
                          className="project-name"
                          onClick={() => onOpenProject(project)}
                        >
                          {project.name}
                        </button>
                        <button
                          className="card-menu"
                          type="button"
                          aria-label={`More options for ${project.name}`}
                          onClick={() => onToast("Project options are coming soon.")}
                        >
                          <MoreHorizontal size={17} />
                        </button>
                      </div>
                      <div className="project-card-meta">
                        <span><Clock3 size={12} /> {project.updated}</span>
                        <span className="meta-divider" />
                        <span>{project.clips} clips</span>
                      </div>
                    </div>
                  </motion.article>
                ))}
              </div>
            ) : (
              <div className="empty-search">
                <FolderOpen size={22} />
                <strong>{search ? "No projects found" : "Your first story starts here"}</strong>
                <span>{search ? "Try a different search or start a new project." : "Upload your first video and try: Make a 5-minute highlight video."}</span>
                {!search && (
                  <div className="empty-project-actions">
                    <Button onClick={onCreateProject}><Plus size={14} /> Create a project</Button>
                    <Button variant="outline" onClick={onTryDemo}><Sparkles size={14} /> Try the demo</Button>
                  </div>
                )}
              </div>
            )}
          </section>

          <footer className="dashboard-footer">
            <span>Made for stories worth telling.</span>
            <span className="footer-links">
              <button type="button" onClick={() => onToast("Help center coming soon.")}>Help center</button>
              <span>·</span>
              <button type="button" onClick={() => onToast("Keyboard shortcuts coming soon.")}>Shortcuts</button>
            </span>
          </footer>
        </div>
      </main>
    </div>
  );
}
