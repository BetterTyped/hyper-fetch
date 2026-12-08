import { Link } from "@tanstack/react-router";
import { BookOpen, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";

import { CodeBlock } from "./code-block";
import { CONNECTING_GUIDE_URL, openExternal } from "./pulse.utils";
import logo from "@/assets/images/logo.svg";
import { StatusGlyph } from "@/components/module/status";
import { useSettings } from "@/store/general/settings.store";

/** The port the plugin connects to when no `url` is given. */
const PLUGIN_DEFAULT_PORT = 2137;

const installCommand = "npm install -D @hyper-fetch/plugin-devtools @hyper-fetch/sockets";

/** The quick start of the plugin's README, with the `url` option when HyperFlow listens on another port. */
const getSetupSnippet = (port: number) => {
  const options =
    port === PLUGIN_DEFAULT_PORT ? `{ appName: "Web App" }` : `{ appName: "Web App", url: "ws://localhost:${port}" }`;
  return [
    "// A build-time flag drops the plugin and its chunk from production builds",
    `if (process.env.NODE_ENV === "development") {`,
    `  void import("@hyper-fetch/plugin-devtools").then(({ DevtoolsPlugin }) => {`,
    `    client.addPlugin(DevtoolsPlugin(${options}));`,
    "  });",
    "}",
  ].join("\n");
};

const Step = ({
  number,
  title,
  description,
  children,
}: {
  number: number;
  title: string;
  description: string;
  children: ReactNode;
}) => {
  return (
    <li className="grid grid-cols-[28px_minmax(0,1fr)] gap-3.5 rounded-xl border border-white/[0.055] bg-[#1b1b1d] px-[18px] py-4">
      <span
        aria-hidden
        className="grid size-6 place-items-center rounded-[7px] bg-white/5 font-mono text-[11px] font-semibold text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)]"
      >
        {number}
      </span>
      <div className="min-w-0">
        <h4 className="text-[13px] font-semibold text-zinc-100">{title}</h4>
        <p className="mt-0.5 text-xs text-zinc-500">{description}</p>
        {children}
      </div>
    </li>
  );
};

const actionClass =
  "inline-flex h-[30px] items-center gap-[7px] rounded-lg bg-white/[0.045] px-[11px] text-xs font-medium text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)] outline-none transition-colors hover:bg-white/[0.07] hover:text-zinc-100 focus-visible:shadow-[inset_0_0_0_1px_rgba(251,198,70,.5)]";

/** What the dashboard shows before any app connected: three steps to connect the first one. */
export const Onboarding = () => {
  const port = useSettings((state) => state.settings.serverPort);
  const crashed = useSettings((state) => state.serverStatus === "crashed");

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col items-center px-5 pb-10 pt-12">
      <div aria-hidden className="relative mb-[22px] grid size-[120px] place-items-center">
        {[0, 1, 2].map((ring) => (
          <i
            key={ring}
            className="absolute inset-[30px] animate-ping rounded-full shadow-[inset_0_0_0_1px_rgba(251,198,70,.35)]"
            style={{ animationDuration: "3s", animationDelay: `${ring}s` }}
          />
        ))}
        <span className="relative z-10 grid size-[58px] place-items-center rounded-2xl bg-[#232326] shadow-[inset_0_0_0_1px_rgba(255,255,255,.07),0_10px_30px_-8px_rgba(251,198,70,.25)]">
          <img src={logo} alt="" className="size-10" />
        </span>
      </div>

      <h2 className="text-xl font-semibold tracking-[-0.02em] text-zinc-100">Waiting for your first app</h2>
      <p className="mt-2 max-w-[460px] text-center text-[13.5px] text-zinc-400">
        HyperFlow listens on port {port}. Add the devtools plugin to your client and run the app. It shows up here as
        soon as it connects.
      </p>

      <ol className="mt-7 flex w-full flex-col gap-2.5 text-left">
        <Step number={1} title="Install the plugin" description="A dev dependency. It never ships to production.">
          <CodeBlock code={installCommand} label="Copy the install command" prompt />
        </Step>
        <Step
          number={2}
          title="Add it to your client"
          description="Give the app a name. That name is what you see here."
        >
          <CodeBlock code={getSetupSnippet(port)} label="Copy the setup code" />
        </Step>
        <Step number={3} title="Run your app" description="Start it as you normally do.">
          <div className="mt-2.5 flex items-center gap-[9px] text-xs text-zinc-400">
            {crashed ? (
              <>
                <StatusGlyph status={{ tone: "err", label: "Server stopped" }} />
                <span>
                  The server on <span className="font-mono text-zinc-100">ws://localhost:{port}</span> stopped. Restart
                  it in settings.
                </span>
              </>
            ) : (
              <>
                <StatusGlyph status={{ tone: "warn", kind: "live", label: "Listening" }} />
                <span>
                  Listening on <span className="font-mono text-zinc-100">ws://localhost:{port}</span>
                </span>
              </>
            )}
          </div>
        </Step>
      </ol>

      <div className="mt-5 flex gap-2">
        <button type="button" className={actionClass} onClick={() => openExternal(CONNECTING_GUIDE_URL)}>
          <BookOpen className="size-3.5" />
          Read the guide
        </button>
        <Link to="/settings" className={actionClass}>
          <SlidersHorizontal className="size-3.5" />
          Change port
        </Link>
      </div>
    </div>
  );
};
