import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Copy, Loader2, Plug } from "lucide-react";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { useClipboard } from "@/hooks/use-clipboard";
import { useSettings } from "@/store/general/settings.store";

const portSchema = z.object({
  port: z.number().int().min(1, "Port must be at least 1").max(65_535, "Port cannot exceed 65535"),
});

type PortFormData = z.infer<typeof portSchema>;

/** The address apps connect to, what the plugin's `url` option takes */
export const getServerUrl = (port: number) => `ws://localhost:${port}`;

const prefix = "ws://localhost:";

/**
 * Restarts the server on another port. It shows the plugin's `url` for the new port as it is typed, because apps only
 * find HyperFlow again once their plugin points there too.
 */
export const ChangePortDialog = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) => {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <ChangePortForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
};

/**
 * The content mounts with every opening, so it always starts from the port in use and a canceled or rejected draft
 * never shows up again.
 */
const ChangePortForm = ({ onClose }: { onClose: () => void }) => {
  const formId = useId();
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const { settings, setServerPort } = useSettings();
  const { copy } = useClipboard({
    onSuccess: () => setCopied(true),
    onError: () => toast.error("Could not copy to clipboard"),
  });

  const form = useForm<PortFormData>({
    resolver: zodResolver(portSchema),
    defaultValues: { port: settings.serverPort },
  });

  const handleSubmit = (data: PortFormData) => {
    if (loading) {
      return;
    }
    setLoading(true);
    window.electron.server.restart({ port: data.port }).then(({ success, message }) => {
      if (success) {
        onClose();
        setServerPort(data.port);
        toast.success(message);
      } else {
        toast.error(message);
      }
      setLoading(false);
    });
  };

  const port = form.watch("port");
  const validPort = Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : settings.serverPort;
  const snippet = `DevtoolsPlugin({
  appName: "My app",
  url: "${getServerUrl(validPort)}",
})`;

  return (
    <>
      <DialogHeader icon={Plug}>
        <DialogTitle>Change port</DialogTitle>
        <DialogDescription>
          HyperFlow restarts its server on the new port. Apps reach it through the url of their devtools plugin.
        </DialogDescription>
      </DialogHeader>
      <Form {...form}>
        <DialogBody>
          <form id={formId} noValidate onSubmit={form.handleSubmit(handleSubmit)} className="grid gap-5">
            <FormField
              control={form.control}
              name="port"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Port</FormLabel>
                  <div className="relative">
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono text-[12.5px] text-zinc-500"
                    >
                      {prefix}
                    </span>
                    <FormControl>
                      <Input
                        type="number"
                        min="1"
                        max="65535"
                        className="pl-[calc(12px+15ch)] font-mono text-[12.5px]"
                        {...field}
                        onChange={(e) => field.onChange(parseInt(e.target.value, 10) || 0)}
                      />
                    </FormControl>
                  </div>
                  <FormDescription>{`From 1 to 65535. It is ${settings.serverPort} now.`}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
          <section aria-label="Plugin setup" className="grid min-w-0 gap-2">
            <p className="text-[12px] font-medium text-zinc-300">Then point your apps at it</p>
            <div className="relative min-w-0 rounded-[9px] bg-black/30 py-2.5 pr-10 pl-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)]">
              <code className="block overflow-x-auto font-mono text-[11.5px] leading-5 whitespace-pre text-zinc-300">
                {snippet}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={copied ? "Copied" : "Copy snippet"}
                onClick={() => copy(snippet)}
                className="absolute top-1.5 right-1.5"
              >
                {copied ? <Check className="size-3.5 text-green-400" /> : <Copy className="size-3.5" />}
              </Button>
            </div>
          </section>
        </DialogBody>
      </Form>
      <DialogFooter note="The server restarts on save">
        <Button variant="secondary" type="button" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" form={formId} aria-busy={loading}>
          {loading && <Loader2 className="animate-spin" />}
          Save changes
        </Button>
      </DialogFooter>
    </>
  );
};
