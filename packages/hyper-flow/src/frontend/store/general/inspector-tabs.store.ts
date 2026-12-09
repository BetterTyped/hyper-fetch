import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

type InspectorTabsStore = {
  /** The tab last picked in each kind of inspector, e.g. `network` or `sockets-message` */
  tabs: Record<string, string>;
  remember: (scope: string, tab: string) => void;
};

/**
 * Like the devtools of a browser, an inspector opens the next row on the tab you used last, so you can step through
 * rows reading the same part of each. HyperFlow keeps the choice between restarts.
 */
export const useInspectorTabs = create<InspectorTabsStore>()(
  persist(
    (set) => ({
      tabs: {},
      remember: (scope, tab) => set((state) => ({ tabs: { ...state.tabs, [scope]: tab } })),
    }),
    {
      name: "inspector-tabs",
      storage: createJSONStorage(() => ({
        getItem: (key) => window.electron.store.get(key),
        setItem: (key, value) => window.electron.store.set(key, value),
        removeItem: (key) => window.electron.store.delete(key),
      })),
    },
  ),
);
