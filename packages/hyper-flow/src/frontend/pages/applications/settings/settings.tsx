import { Cpu, Globe, History, Layers, Settings2, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";

import { AddErrorDialog } from "./add-error-dialog";
import { AppearanceSettings } from "./appearance";
import { ModuleHeader, ModulePage } from "@/components/module/module";
import { SettingsBody, SettingsCard, SettingsGroup, SettingsRow, SettingsValue } from "@/components/module/settings";
import { Pill } from "@/components/module/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import type { SimulatedError } from "@/store/applications/apps.store";
import { useApplications } from "@/store/applications/apps.store";

/** The body of an error as it is sent, on one line */
const previewBody = (body: unknown) => (typeof body === "object" ? JSON.stringify(body) : String(body));

/** The settings of one app: what its client reported, how much Network keeps, and the errors it can simulate. */
export const ApplicationSettings = () => {
  const historyId = useId();
  const { application, client } = useDevtools();
  const settings = useApplications((state) => state.applications[application.name].settings);
  const setSettings = useApplications((state) => state.setSettings);
  const setSimulatedErrors = useApplications((state) => state.setSimulatedErrors);
  // The field may be empty or invalid while the user types, the stored limit must always stay a positive integer.
  const [historyLimitDraft, setHistoryLimitDraft] = useState<string | null>(null);

  const handleHistoryLimitChange = (value: string) => {
    setHistoryLimitDraft(value);
    const limit = Number(value);
    if (value.trim() && Number.isInteger(limit) && limit >= 1) {
      setSettings(application.name, { maxRequestsHistorySize: limit });
    }
  };

  const handleAddError = ({ initialName, ...data }: SimulatedError & { initialName?: string }) => {
    const newSimulatedErrors: Record<string, SimulatedError> = { ...settings.simulatedErrors };
    if (initialName) {
      delete newSimulatedErrors[initialName];
    }
    newSimulatedErrors[data.name] = data;

    setSimulatedErrors(application.name, newSimulatedErrors);
  };

  // The default error has no remove button. A removal can be undone from the notification.
  const handleRemoveError = (errorName: string) => {
    const previous = settings.simulatedErrors;
    const newSimulatedErrors = { ...previous };
    delete newSimulatedErrors[errorName];

    setSimulatedErrors(application.name, newSimulatedErrors);
    toast(`Removed ${errorName}`, {
      action: { label: "Undo", onClick: () => setSimulatedErrors(application.name, previous) },
    });
  };

  const errors = Object.entries(settings.simulatedErrors);

  return (
    <ModulePage testId="app-settings-page">
      <ModuleHeader icon={Settings2} title="Settings" />
      <SettingsBody>
        <AppearanceSettings name={application.name} />

        <SettingsGroup title="Client" description="What the devtools plugin reported about the client of this app.">
          <SettingsCard>
            <SettingsRow icon={Globe} label="Base URL" description="Every request's endpoint is added to it">
              {client.options.url ? (
                <SettingsValue mono>{client.options.url}</SettingsValue>
              ) : (
                <SettingsValue muted>Not configured</SettingsValue>
              )}
            </SettingsRow>
            <SettingsRow icon={Layers} label="Environment" description="Set with the environment option of the plugin">
              {application.environment ? (
                <Pill>{application.environment}</Pill>
              ) : (
                <SettingsValue muted>Not set</SettingsValue>
              )}
            </SettingsRow>
            <SettingsRow icon={Cpu} label="Adapter" description="What sends the requests">
              <SettingsValue mono>{client.adapter.name}</SettingsValue>
            </SettingsRow>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup title="Network" description="How much of this app's traffic the Network page keeps.">
          <SettingsCard>
            <SettingsRow
              icon={History}
              label="History limit"
              htmlFor={historyId}
              description="Requests kept in the list, the oldest go first. Kept in memory only."
            >
              <Input
                id={historyId}
                type="number"
                value={historyLimitDraft ?? settings.maxRequestsHistorySize}
                onChange={(e) => handleHistoryLimitChange(e.target.value)}
                onBlur={() => setHistoryLimitDraft(null)}
                className="w-[112px] text-right font-mono text-[12.5px]"
                min="1"
                max="100000"
              />
              <span className="text-[12px] text-zinc-500">requests</span>
            </SettingsRow>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup
          title="Simulated errors"
          description="Responses you can put into any cache entry from the Cache page, to see how the app handles a failure."
          action={<AddErrorDialog onAddError={handleAddError} />}
        >
          <SettingsCard>
            {errors.map(([name, error]) => (
              <div key={name} className="group flex min-h-[56px] items-center gap-3.5 px-4 py-2.5">
                <Pill tone="err" className="min-w-[44px] justify-center font-mono">
                  {String(error.status)}
                </Pill>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-mono text-[12.5px] text-zinc-100">{name}</span>
                    {name === "Default" && <Pill outline>System</Pill>}
                  </span>
                  <span className="truncate font-mono text-[11.5px] text-zinc-500" title={previewBody(error.body)}>
                    {previewBody(error.body)}
                  </span>
                </div>
                {name !== "Default" && (
                  <div className="flex flex-none items-center gap-1">
                    <AddErrorDialog onAddError={handleAddError} initialError={error} isEdit />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveError(name)}
                      className="hover:bg-red-500/10 hover:text-red-300"
                    >
                      <Trash2 />
                      Remove
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </SettingsCard>
        </SettingsGroup>
      </SettingsBody>
    </ModulePage>
  );
};
