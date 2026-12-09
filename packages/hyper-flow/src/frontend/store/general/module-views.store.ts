import { create } from "zustand";

/** What the main area of a module shows: its list, or the numbers behind it */
export type ModuleView = "browse" | "stats";

type ModuleViewsStore = {
  /** The view of each module, e.g. `network`, while HyperFlow runs */
  views: Record<string, ModuleView>;
  setView: (module: string, view: ModuleView) => void;
};

/** Keeps a module on Stats when you leave it and come back, so moving between modules keeps your place. */
export const useModuleViews = create<ModuleViewsStore>()((set) => ({
  views: {},
  setView: (module, view) => set((state) => ({ views: { ...state.views, [module]: view } })),
}));

/** The view of one module and a setter for it. */
export const useModuleView = (module: string) => {
  const view = useModuleViews((state) => state.views[module] ?? "browse");
  const setView = (next: ModuleView) => useModuleViews.getState().setView(module, next);
  return [view, setView] as const;
};
