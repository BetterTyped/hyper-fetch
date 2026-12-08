import { PortConfiguration } from "./port-configuration";

export const Settings = () => {
  return (
    <div id="settings" className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 flex-none items-center gap-3 border-b border-white/[0.055] pl-[18px] pr-4">
        <h1 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">Settings</h1>
        <span className="text-xs text-zinc-500">The server your apps connect to</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[880px] px-5 pb-6 pt-[18px]">
          <PortConfiguration />
        </div>
      </div>
    </div>
  );
};
