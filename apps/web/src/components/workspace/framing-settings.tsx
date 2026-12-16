import { useEffect, useState, type FormEvent } from "react";
import { FIELD_INPUT, Field } from "@/components/field";
import { Input } from "@/components/ui/input";
import { useMounted } from "@/hooks/use-mounted";
import { changeFramingSite, fetchFramingSite, isSignedOut } from "@/lib/api";
import { cn } from "@/lib/utils";

// The one other site that may show this workspace inside a page of its own, under Custom domain in Domain
// settings. It's empty until an administrator names one, and Save with it empty takes it away.

const BUTTON = "inline-flex min-h-11 max-w-full items-center justify-center rounded-[9px] border bg-background px-3.5 py-2.5 font-medium wrap-anywhere disabled:opacity-50";
const NOTE = "text-[0.8em] text-muted-foreground max-md:text-[12px]";

interface Props {
  /** Called once a change is saved. */
  onSaved: () => void;
  /** Says why reading it or saving failed, as the workspace's alerts do. */
  onFailed: (error: unknown) => void;
}

/** The address typed, as its origin alone where it's a site's, or as typed, for the server to refuse. */
function siteTyped(text: string): string | null {
  const typed = text.trim();
  if (typed === "") return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`).origin;
  } catch {
    return typed;
  }
}

export function FramingSettings({ onSaved, onFailed }: Props) {
  // Null until it's read.
  const [site, setSite] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const mounted = useMounted();

  useEffect(() => {
    let stopped = false;
    fetchFramingSite().then(
      (site) => !stopped && setSite(site ?? ""),
      (error: unknown) => (!stopped || isSignedOut(error)) && onFailed(error),
    );
    return () => void (stopped = true);
  }, [onFailed]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (site === null || saving) return;
    setSaving(true);
    changeFramingSite(siteTyped(site)).then(
      (saved) => {
        if (!mounted.current) return;
        setSaving(false);
        setSite(saved ?? "");
        onSaved();
      },
      (error: unknown) => {
        if (!mounted.current && !isSignedOut(error)) return;
        setSaving(false);
        onFailed(error);
      },
    );
  };

  return (
    <section aria-labelledby="framing-heading" className="flex flex-col gap-3 text-start">
      <h3 id="framing-heading" className="text-base font-semibold">
        Show this chat inside another site
      </h3>
      <p id="framing-note" className={NOTE}>
        One site, such as your community's, can open your rooms in the middle of its own pages. Its address should share its ending with this one, or people may have to
        sign in each time. Leave it empty and no site can.
      </p>
      <form onSubmit={save} className="flex flex-col items-start gap-3">
        <Field id="framing_site" label="Site address">
          <Input
            id="framing_site"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://community.example.com"
            aria-describedby="framing-note"
            value={site ?? ""}
            onChange={(event) => setSite(event.target.value)}
            disabled={site === null}
            className={cn("w-[min(100%,28rem)]", FIELD_INPUT)}
          />
        </Field>
        <button type="submit" disabled={site === null || saving} className={BUTTON}>
          Save
        </button>
      </form>
    </section>
  );
}
