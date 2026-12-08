import { AppWindow, MoreHorizontal, Trash2 } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog, ConfirmSubject } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useApplications } from "@/store/applications/apps.store";
import { useConnectionStore } from "@/store/applications/connection.store";

/** The actions of an app: for now removing it, with a confirmation. */
export const AppMenu = ({ name, className }: { name: string; className?: string }) => {
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

  const handleRemove = () => {
    useConnectionStore.getState().removeConnection(name);
    useApplications.getState().removeApplication(name);
    setIsDeleteDialogOpen(false);
  };

  return (
    // Events from the menu and the dialog bubble through their portals, so they stop here instead of opening the app
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div onClick={(event) => event.stopPropagation()} className={cn("flex-none", className)}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Application actions"
            className="grid size-7 place-items-center rounded-[7px] text-zinc-500 outline-none transition-colors hover:bg-white/[0.055] hover:text-zinc-100 focus-visible:shadow-[inset_0_0_0_1px_rgba(251,198,70,.5)] data-[state=open]:bg-white/[0.055] data-[state=open]:text-zinc-100"
          >
            <MoreHorizontal className="size-[15px]" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem variant="destructive" onSelect={() => setIsDeleteDialogOpen(true)}>
            <Trash2 />
            Remove application
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        open={isDeleteDialogOpen}
        onOpenChange={setIsDeleteDialogOpen}
        icon={Trash2}
        destructive
        title="Remove application"
        description="Its saved settings are deleted. The app shows up again the next time it connects."
        confirmLabel="Remove"
        onConfirm={handleRemove}
      >
        <ConfirmSubject icon={AppWindow}>{name}</ConfirmSubject>
      </ConfirmDialog>
    </div>
  );
};
