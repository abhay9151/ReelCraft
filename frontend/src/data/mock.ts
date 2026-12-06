export type MockProject = {
  id: string;
  name: string;
  updated: string;
  duration: string;
  clips: number;
  cover: string;
  accent: "violet" | "cyan" | "rose" | "amber";
};

export const mockProjects: MockProject[] = [
  {
    id: "coastline",
    name: "Coastal mornings",
    updated: "Edited 2 hours ago",
    duration: "02:48",
    clips: 12,
    cover: "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1200&q=85",
    accent: "cyan"
  },
  {
    id: "kyoto",
    name: "A week in Kyoto",
    updated: "Edited yesterday",
    duration: "06:12",
    clips: 28,
    cover: "https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?auto=format&fit=crop&w=1200&q=85",
    accent: "rose"
  },
  {
    id: "studio",
    name: "The maker's table",
    updated: "Edited Nov 28",
    duration: "01:36",
    clips: 8,
    cover: "https://images.unsplash.com/photo-1494438639946-1ebd1d20bf85?auto=format&fit=crop&w=1200&q=85",
    accent: "amber"
  },
  {
    id: "after-hours",
    name: "City after hours",
    updated: "Edited Nov 24",
    duration: "03:04",
    clips: 19,
    cover: "https://images.unsplash.com/photo-1519608487953-e999c86e7455?auto=format&fit=crop&w=1200&q=85",
    accent: "violet"
  }
];
