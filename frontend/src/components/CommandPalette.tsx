import { useEffect, useMemo, useState } from "react";
import { Search, Undo2, Redo2, Plus, Sparkles, Keyboard } from "lucide-react";
import { Modal } from "./ui/design-system";

export function CommandPalette({ open, onClose, onAction }: {
  open: boolean;
  onClose: () => void;
  onAction: (action: "new" | "undo" | "redo" | "ai" | "shortcuts") => void;
}) {
  const [query, setQuery] = useState("");
  const commands = useMemo(() => [
    { id: "new" as const, label: "New project", icon: Plus },
    { id: "undo" as const, label: "Undo", icon: Undo2 },
    { id: "redo" as const, label: "Redo", icon: Redo2 },
    { id: "ai" as const, label: "Open AI edit", icon: Sparkles },
    { id: "shortcuts" as const, label: "Keyboard shortcuts", icon: Keyboard }
  ], []);
  const filtered = commands.filter((command) => command.label.toLowerCase().includes(query.toLowerCase()));
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);
  return (
    <Modal open={open} title="Command palette" onClose={onClose}>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} autoFocus className="auth-input pl-10" placeholder="Search ReelCraft actions..." aria-label="Search commands" />
      </div>
      <div className="mt-3 space-y-1">
        {filtered.map((command) => {
          const Icon = command.icon;
          return (
            <button key={command.id} type="button" onClick={() => { onAction(command.id); onClose(); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-white/75 transition hover:bg-white/[0.06]">
              <Icon className="h-4 w-4 text-violet-300" />{command.label}
            </button>
          );
        })}
        {filtered.length === 0 && <p className="py-6 text-center text-sm text-white/45">No matching actions</p>}
      </div>
    </Modal>
  );
}
