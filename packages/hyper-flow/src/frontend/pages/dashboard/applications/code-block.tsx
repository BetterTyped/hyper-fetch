import { Check, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { useClipboard } from "@/hooks/use-clipboard";

const tokenPattern = /(\/\/.*$)|("[^"]*")|\b(if|void|import)\b|\b(DevtoolsPlugin)\b|\b(\w+)(?=\()/gm;
const tokenClasses = ["text-zinc-600", "text-green-300", "text-purple-400", "text-amber-300", "text-blue-300"];

/** Colors comments, strings, keywords and calls, enough for the short snippets of the setup. */
const highlight = (code: string) => {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of code.matchAll(tokenPattern)) {
    const index = match.index ?? 0;
    parts.push(code.slice(last, index));
    const group = match.slice(1).findIndex((value) => value !== undefined);
    parts.push(
      <span key={index} className={tokenClasses[group]}>
        {match[0]}
      </span>,
    );
    last = index + match[0].length;
  }
  parts.push(code.slice(last));
  return parts;
};

/** A command or snippet with a copy button. `prompt` shows a `$` that is not copied. */
export const CodeBlock = ({ code, label, prompt }: { code: string; label: string; prompt?: boolean }) => {
  const [copied, setCopied] = useState(false);
  const { copy } = useClipboard({
    onSuccess: () => setCopied(true),
    onError: () => toast.error("Could not copy to clipboard"),
  });

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timeout = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timeout);
  }, [copied]);

  return (
    <div className="relative mt-2.5 rounded-[9px] border border-white/[0.055] bg-[#131314]">
      <pre className="overflow-x-auto py-[11px] pl-[13px] pr-11 font-mono text-xs leading-[1.65] text-zinc-300 [font-variant-ligatures:none]">
        {prompt && <span className="select-none text-zinc-600">$ </span>}
        <code>{highlight(code)}</code>
      </pre>
      <button
        type="button"
        aria-label={copied ? "Copied" : label}
        title={label}
        onClick={() => copy(code)}
        className="absolute right-[7px] top-[7px] grid size-7 place-items-center rounded-[7px] text-zinc-500 outline-none transition-colors hover:bg-white/[0.055] hover:text-zinc-100 focus-visible:shadow-[inset_0_0_0_1px_rgba(251,198,70,.5)]"
      >
        {copied ? <Check className="size-3.5 text-green-400" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  );
};
