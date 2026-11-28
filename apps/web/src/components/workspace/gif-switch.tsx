import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { useMounted } from "@/hooks/use-mounted";
import { changePlayGifs, isSignedOut } from "@/lib/api";

/** What the switch says it does. */
export const PLAY_GIFS_LABEL = "Play GIFs automatically";

/** What the section says of it. */
export const PLAY_GIFS_NOTE = "Off, a GIF shows its first frame until you open it. Your choice applies everywhere you're signed in.";

const NOTE = "text-[0.8em] text-muted-foreground max-md:text-[12px]";

interface Props {
  /** Whether GIFs play by themselves for you, as the sidebar's list has it. */
  on: boolean;
  /** Called as the switch saves, with what keeps the answer the server gives. */
  askForPlayGifs: () => (on: boolean) => void;
  /** Says why the switch couldn't save, as the workspace's alerts do. */
  onFailed: (error: unknown) => void;
}

/**
 * GIFs on your profile (OSphera/spark#23): one switch, Play GIFs automatically, saved at once with your
 * account, as Huddle sounds' are, so it holds in every browser you're signed in on. Where the browser
 * asks for reduced motion, GIFs keep still whatever it says.
 */
export function GifSwitch({ on, askForPlayGifs, onFailed }: Props) {
  const mounted = useMounted();
  // Where the switch was moved to, while that's saved.
  const [moved, setMoved] = useState<boolean | null>(null);

  const move = async (to: boolean) => {
    if (moved !== null) return;
    setMoved(to);
    const answered = askForPlayGifs();
    try {
      answered(await changePlayGifs(to));
    } catch (error) {
      if (mounted.current || isSignedOut(error)) onFailed(error);
    }
    if (mounted.current) setMoved(null);
  };

  return (
    <section aria-labelledby="gifs-heading" className="flex flex-col gap-4 rounded-[10px] border bg-surface px-[2ch] py-4 max-md:px-3">
      <div>
        <h2 id="gifs-heading" className="text-base font-semibold">
          GIFs
        </h2>
        <p className={NOTE}>{PLAY_GIFS_NOTE}</p>
      </div>
      <div className="flex items-center gap-x-[1.5ch] border-t pt-4">
        <div id="play-gifs" className="min-w-0 flex-1">
          {PLAY_GIFS_LABEL}
        </div>
        <Switch checked={moved ?? on} onCheckedChange={move} aria-labelledby="play-gifs" />
      </div>
    </section>
  );
}
