import { useState } from "react";
import type { RoomId } from "@ember/protocol";
import { Xmark } from "@/components/icons/iconoir";
import { useNameOf } from "@/hooks/use-directory";
import { useCaptions } from "@/hooks/use-huddle";
import { isCaptioning } from "@/lib/huddle-captions";
import { askHuddleForCaptions, captionHuddle, declineHuddleCaptions, type JoinedHuddle } from "@/lib/huddle-store";

/** A line of the captions: ink on the page's own color reversed, so it reads over a camera's picture as over a tile. */
const LINE = "max-w-[min(100%,44rem)] rounded-lg bg-foreground/90 px-3 py-1.5 text-[15px] leading-snug text-background shadow-sm";

/** A button in a line of the captions, which takes a click where the rest lets it through. */
const BUTTON = "pointer-events-auto cursor-pointer rounded-md px-2 py-0.5 font-semibold underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-background";

/**
 * The captions of a huddle, over the base of the people in it: what each person whose tab captions
 * them is saying, by their name, as their own computer heard it, for a few seconds after they've said
 * it. A phrase's text changes while it's said, the speech model reading more of it each time, so the
 * lines aren't said aloud to a screen reader, whose person hears the voices themselves. While the
 * tab's own captions are on their way it says how much of the speech model has come. While its
 * person is captioned and someone else isn't, it offers to ask everyone to be, once in a huddle, or
 * until they close the offer. And once someone else has asked, it offers its person captions of their
 * own. A click goes through all but those buttons, to the people under.
 */
export function HuddleCaptions({ huddle }: { huddle: JoinedHuddle }) {
  const { captions, loading } = useCaptions();
  const nameOf = useNameOf();
  const shown = captions.flatMap((caption) => {
    const user = huddle.people.find(({ user }) => user.id === caption.userId)?.user;
    return user ? [{ ...caption, name: user.id === huddle.you?.id ? "You" : nameOf(user) }] : [];
  });
  const starting = huddle.captioning === "starting";
  // The huddle its person asked in, or closed the offer to ask in: another huddle offers it again.
  const [asked, setAsked] = useState<RoomId | null>(null);
  const others = huddle.people.filter(({ user }) => user.id !== huddle.you?.id);
  const canAsk = isCaptioning(huddle.captioning) && huddle.connected && asked !== huddle.roomId && others.some(({ captioned }) => !captioned);
  const asker = huddle.people.find(({ user }) => user.id === huddle.captionsAsked)?.user;
  if (shown.length === 0 && !starting && !canAsk && !asker) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 flex flex-col items-center gap-1 px-4 max-md:bottom-2 max-md:px-2">
      {asker && (
        <p role="status" className={LINE}>
          {nameOf(asker)} asks everyone to turn on captions, so the huddle’s thread has what you say.{" "}
          <button type="button" className={BUTTON} onClick={() => captionHuddle(true)}>
            Caption what I say
          </button>
          <button type="button" className={BUTTON} onClick={declineHuddleCaptions}>
            Not now
          </button>
        </p>
      )}
      {canAsk && (
        <p className={LINE}>
          <button
            type="button"
            className={BUTTON}
            onClick={() => {
              askHuddleForCaptions();
              setAsked(huddle.roomId);
            }}
          >
            Ask everyone to turn on captions
          </button>
          <button type="button" title="Close" aria-label="Don’t ask everyone to turn on captions" className={BUTTON} onClick={() => setAsked(huddle.roomId)}>
            <Xmark className="inline-block size-3.5 align-[-0.15em]" />
          </button>
        </p>
      )}
      {shown.length > 0 && (
        <ul aria-label="Captions" className="flex max-w-full flex-col items-center gap-1">
          {shown.map(({ userId, line, name, text, final }) => (
            <li key={`${userId} ${line}`} className={LINE}>
              <span className="font-semibold">{name}: </span>
              <span className={final ? undefined : "opacity-80"}>{text}</span>
            </li>
          ))}
        </ul>
      )}
      {starting && (
        <p role="status" className={LINE}>
          {loading !== null && loading > 0 ? `Getting your captions ready… ${Math.round(loading * 100)}%` : "Getting your captions ready…"}
        </p>
      )}
    </div>
  );
}
