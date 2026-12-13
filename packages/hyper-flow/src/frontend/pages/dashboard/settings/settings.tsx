import { Activity, BookOpen, Check, Copy, Link2, Loader2, Plug, RotateCcw, Settings2, Wifi } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ChangePortDialog, getServerUrl } from "./change-port-dialog";
import { ModuleHeader, ModulePage } from "@/components/module/module";
import { SettingsBody, SettingsCard, SettingsGroup, SettingsRow, SettingsValue } from "@/components/module/settings";
import { Pill } from "@/components/module/status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useClipboard } from "@/hooks/use-clipboard";
import { useSettings } from "@/store/general/settings.store";

const setupSnippet = `import { DevtoolsPlugin } from "@hyper-fetch/plugin-devtools";

client.addPlugin(DevtoolsPlugin({ appName: "My app" }));`;

/** A copy button that confirms with a check for a moment */
const CopyButton = ({ text, label }: { text: string; label: string }) => {
  const [copied, setCopied] = useState(false);
  const { copy } = useClipboard({
    onSuccess: () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    },
    onError: () => toast.error("Could not copy to clipboard"),
  });
  return (
    <Button variant="ghost" size="icon" aria-label={copied ? "Copied" : label} onClick={() => copy(text)}>
      {copied ? <Check className="size-3.5 text-green-400" /> : <Copy className="size-3.5" />}
    </Button>
  );
};

/** The settings of HyperFlow itself: the server apps connect to, and how to connect one. */
export const Settings = () => {
  const [isPortDialogOpen, setIsPortDialogOpen] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const { serverStatus, settings, setSettings } = useSettings();
  const running = serverStatus === "running";
  const url = getServerUrl(settings.serverPort);

  const restart = () => {
    setRestarting(true);
    window.electron.server.restart({ port: settings.serverPort }).then(({ success, message }) => {
      if (success) {
        toast.success(message);
      } else {
        toast.error(message);
      }
      setRestarting(false);
    });
  };

  const setAllowNetworkConnections = (allow: boolean) => {
    setSettings({ allowNetworkConnections: allow });
    window.electron.server
      .restart({ port: settings.serverPort, allowNetworkConnections: allow })
      .then(({ success, message }) => {
        if (success) {
          toast.success(allow ? "Other devices can connect now" : "Only this computer can connect now");
        } else {
          setSettings({ allowNetworkConnections: !allow });
          toast.error(message);
        }
      });
  };

  return (
    <ModulePage testId="settings-page">
      <ModuleHeader
        icon={Settings2}
        title="Settings"
        aside={
          <Pill tone={running ? "ok" : "err"} dot className="mr-2">
            {running ? "Server running" : "Server down"}
          </Pill>
        }
      />
      <SettingsBody>
        <SettingsGroup
          title="Server"
          description="HyperFlow runs a small local server. The devtools plugin in each of your apps sends its events there."
        >
          {!running && (
            <Alert variant="destructive">
              <Activity />
              <AlertTitle>Server crashed</AlertTitle>
              <AlertDescription>
                <span>Apps cannot reach HyperFlow until it runs again. Restart it, or pick another port.</span>
                <Button variant="secondary" size="sm" onClick={restart} disabled={restarting} aria-busy={restarting}>
                  {restarting ? <Loader2 className="animate-spin" /> : <RotateCcw />}
                  Restart server
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <SettingsCard>
            <SettingsRow
              icon={Activity}
              label="Status"
              description={running ? "Listening for apps" : "Not listening, apps cannot connect"}
            >
              <Pill tone={running ? "ok" : "err"} dot>
                {running ? "Running" : "Crashed"}
              </Pill>
            </SettingsRow>
            <SettingsRow
              icon={Link2}
              label="Address"
              description="The url option of the devtools plugin, needed only when the port is not 2137"
            >
              <SettingsValue mono>{url}</SettingsValue>
              <CopyButton text={url} label="Copy address" />
            </SettingsRow>
            <SettingsRow
              icon={Wifi}
              label="Allow other devices"
              description="Let apps on a phone, in Docker or on another computer connect. Off: only this computer can."
            >
              <Checkbox
                aria-label="Allow other devices"
                checked={!!settings.allowNetworkConnections}
                onCheckedChange={(checked) => setAllowNetworkConnections(checked === true)}
              />
            </SettingsRow>
            <SettingsRow icon={Plug} label="Port" description="Change it when another program already uses it">
              <SettingsValue mono>{settings.serverPort}</SettingsValue>
              <Button variant="secondary" size="sm" onClick={() => setIsPortDialogOpen(true)}>
                Change port
              </Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup
          title="Connect an app"
          description="Add the devtools plugin to the client of your app. The app shows up on the home screen as soon as it connects."
          action={
            <Button variant="secondary" size="sm" asChild>
              <a href="https://hyperfetch.bettertyped.com/docs/hyper-flow" target="_blank" rel="noopener noreferrer">
                <BookOpen />
                Read the guide
              </a>
            </Button>
          }
        >
          <div className="relative rounded-xl bg-black/30 py-3.5 pr-12 pl-4 shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)]">
            <pre className="overflow-x-auto font-mono text-[12px] leading-[1.7] text-zinc-300">
              <code>{setupSnippet}</code>
            </pre>
            <div className="absolute top-2.5 right-2.5">
              <CopyButton text={setupSnippet} label="Copy setup" />
            </div>
          </div>
        </SettingsGroup>
      </SettingsBody>

      <ChangePortDialog open={isPortDialogOpen} onOpenChange={setIsPortDialogOpen} />
    </ModulePage>
  );
};
