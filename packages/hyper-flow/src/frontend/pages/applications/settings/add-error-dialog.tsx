import { zodResolver } from "@hookform/resolvers/zod";
import { parseResponse } from "@hyper-fetch/core";
import { FlaskConical, Pencil, Plus } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import * as z from "zod";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { SimulatedError } from "@/store/applications/apps.store";

const errorFormSchema = z.object({
  name: z.string().min(1, "Error name is required"),
  // An emptied field holds "", which only the string option accepts, so its message is the one shown
  status: z.union([z.number(), z.string().trim().min(1, "Status is required")]),
  body: z.string().min(1, "Error body is required"),
});

type ErrorFormValues = z.infer<typeof errorFormSchema>;

interface AddErrorDialogProps {
  onAddError: (data: SimulatedError & { initialName?: string }) => void;
  initialError?: SimulatedError;
  isEdit?: boolean;
}

const stringifyBody = (body: unknown) => {
  try {
    const data = typeof body === "string" ? JSON.parse(body) : body;
    return JSON.stringify(data, null, 2);
  } catch {
    return body as string;
  }
};

const getFormValues = (error?: SimulatedError): ErrorFormValues => {
  if (!error) {
    return { name: "", status: 400, body: "{}" };
  }
  return { name: error.name, status: error.status, body: stringifyBody(error.body) };
};

/** The codes an API answers with most, one click away */
const statusNames: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

const commonStatuses = Object.keys(statusNames).map(Number);

export const AddErrorDialog = ({ onAddError, initialError, isEdit }: AddErrorDialogProps) => {
  const formId = useId();
  const numericId = useId();
  const [open, setOpen] = useState(false);
  const [isNumericStatus, setIsNumericStatus] = useState(true);

  const form = useForm<ErrorFormValues>({
    resolver: zodResolver(errorFormSchema),
    defaultValues: getFormValues(initialError),
  });

  // Every opening starts from the saved error, so a canceled draft never shows up again
  const handleOpenChange = (isOpen: boolean) => {
    if (isOpen) {
      const values = getFormValues(initialError);
      form.reset(values);
      setIsNumericStatus(typeof values.status === "number");
    }
    setOpen(isOpen);
  };

  const onSubmit = (values: ErrorFormValues) => {
    onAddError({
      initialName: initialError?.name,
      name: values.name,
      status: values.status,
      body: parseResponse(values.body),
    });
    setOpen(false);
  };

  const body = form.watch("body");
  const status = form.watch("status");
  const isJson = useMemo(() => {
    try {
      JSON.parse(body);
      return true;
    } catch {
      return false;
    }
  }, [body]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {isEdit ? (
          <Button size="sm" variant="ghost">
            <Pencil />
            Edit
          </Button>
        ) : (
          <Button size="sm" variant="secondary">
            <Plus />
            New error
          </Button>
        )}
      </DialogTrigger>
      <DialogContent size="lg">
        <DialogHeader icon={isEdit ? Pencil : FlaskConical} tone="brand">
          <DialogTitle>{isEdit ? "Edit simulated error" : "New simulated error"}</DialogTitle>
          <DialogDescription>
            A response you can put into any cache entry, to see how the app handles the failure.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <DialogBody>
            <form id={formId} noValidate onSubmit={form.handleSubmit(onSubmit)} className="grid gap-5">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Name</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g. Unauthorized" autoComplete="off" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="status"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <FormLabel>Status code</FormLabel>
                      <Label htmlFor={numericId} className="cursor-pointer text-[11.5px] font-normal text-zinc-400">
                        <Checkbox
                          id={numericId}
                          checked={isNumericStatus}
                          onCheckedChange={(checked: boolean) => {
                            setIsNumericStatus(checked);
                            // The value keeps its meaning across the switch: "404" becomes 404 and back
                            if (checked) {
                              const numValue = parseInt(String(field.value), 10);
                              field.onChange(Number.isNaN(numValue) ? 400 : numValue);
                            } else {
                              field.onChange(String(field.value));
                            }
                          }}
                        />
                        Numeric
                      </Label>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <FormControl>
                        <Input
                          type={isNumericStatus ? "number" : "text"}
                          placeholder={isNumericStatus ? "400" : "e.g. offline"}
                          className="w-[132px] font-mono"
                          {...(isNumericStatus ? { min: "400", max: "599" } : {})}
                          {...field}
                          onChange={(e) => {
                            const { value } = e.target;
                            field.onChange(isNumericStatus && value !== "" ? parseInt(value, 10) : value);
                          }}
                        />
                      </FormControl>
                      {isNumericStatus && (
                        <div role="group" aria-label="Common status codes" className="flex flex-wrap gap-1">
                          {commonStatuses.map((code) => (
                            <button
                              key={code}
                              type="button"
                              aria-pressed={status === code}
                              title={statusNames[code]}
                              onClick={() => form.setValue("status", code, { shouldValidate: true })}
                              className="h-7 rounded-[6px] px-2 font-mono text-[11.5px] text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,.07)] transition-colors outline-none hover:bg-white/[0.05] hover:text-zinc-100 focus-visible:shadow-[0_0_0_2px_rgba(251,198,70,.55)] aria-pressed:bg-[#fbc646]/[0.1] aria-pressed:text-[#fbc646] aria-pressed:shadow-[inset_0_0_0_1px_rgba(251,198,70,.4)]"
                            >
                              {code}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="body"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <FormLabel>Body</FormLabel>
                      <span className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                        <span
                          aria-hidden
                          className={cn("size-1.5 rounded-full", isJson ? "bg-green-400" : "bg-zinc-500")}
                        />
                        {isJson ? "JSON" : "Sent as text"}
                      </span>
                    </div>
                    <FormControl>
                      <Textarea
                        placeholder='{ "message": "Not allowed" }'
                        spellCheck={false}
                        className="max-h-[280px] min-h-[132px] overflow-y-auto font-mono text-[12px]"
                        onKeyDown={(event) => {
                          if (event.key === "Tab") {
                            event.preventDefault();
                            const { currentTarget } = event;
                            const { selectionStart, selectionEnd, value } = currentTarget;
                            const newValue = `${value.slice(0, selectionStart)}    ${value.slice(selectionEnd)}`;
                            const newCursorPosition = selectionStart + 4;

                            field.onChange(newValue);

                            // The cursor moves back after the new value is rendered
                            requestAnimationFrame(() => {
                              currentTarget.selectionStart = newCursorPosition;
                              currentTarget.selectionEnd = newCursorPosition;
                            });
                          }
                        }}
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>Tab indents. Text that is not JSON is sent as it is.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </form>
          </DialogBody>
        </Form>
        <DialogFooter note="Apply it to an entry on the Cache page">
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="submit" form={formId}>
            {isEdit ? "Save changes" : "Add error"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
