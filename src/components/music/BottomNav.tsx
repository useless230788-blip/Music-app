import React from "react";
import { Compass, Search, TrendingUp, Library } from "lucide-react";
import { ActiveTab } from "@/lib/music/types";
import { usePlayer } from "@/context/player-context";

interface BottomNavProps {
  activeTab: ActiveTab;
  onChange: (tab: ActiveTab) => void;
}

const TABS: { id: ActiveTab; label: string; icon: typeof Compass }[] = [
  { id: "home", label: "Home", icon: Compass },
  { id: "search", label: "Search", icon: Search },
  { id: "charts", label: "Charts", icon: TrendingUp },
  { id: "library", label: "Library", icon: Library },
];

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onChange }) => {
  const { likedSongs, showPopupPlayer } = usePlayer();
  if (showPopupPlayer) return null;

  const current: ActiveTab =
    activeTab === "album" || activeTab === "playlist" || activeTab === "artist"
      ? "home"
      : activeTab;

  return (
    <nav
      id="portrait-bottom-nav"
      className="md:hidden fixed bottom-0 left-0 right-0 z-50 border-t border-border bg-surface/95 backdrop-blur-xl"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="grid grid-cols-4 h-16">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = current === tab.id;
          return (
            <button
              key={tab.id}
              id={`bottom-nav-${tab.id}`}
              onClick={() => onChange(tab.id)}
              className={`flex flex-col items-center justify-center gap-1 min-h-16 ${
                active ? "text-accent" : "text-muted"
              }`}
            >
              <span className="relative">
                <Icon className="w-5 h-5" strokeWidth={active ? 2.2 : 1.7} />
                {tab.id === "library" && likedSongs.length > 0 && (
                  <span className="absolute -top-1.5 -right-2 min-w-4 h-4 px-1 rounded-full bg-accent text-accent-fg text-[9px] font-bold tabular leading-4">
                    {likedSongs.length > 99 ? "99+" : likedSongs.length}
                  </span>
                )}
              </span>
              <span className="text-[10px] font-semibold tracking-wide">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
