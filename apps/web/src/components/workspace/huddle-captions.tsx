import { useNameOf } from "@/hooks/use-directory";
import { useCaptions } from "@/hooks/use-huddle";
import type { JoinedHuddle } from "@/lib/huddle-store";

/** A line of the captions: ink on the page's own color reversed, so it reads over a camera's picture as over a tile. */
const LINE = "max-w-[min(100%,44rem)] rounded-lg bg-foreground/90 px-3 py-1.5 text-[15px] leading-snug text-background shadow-sm";

/**
 * The captions of a huddle, over the base of the people in it: what each person whose tab captions
 * them is saying, by their name, as their own computer heard it, for a few seconds after they've said
 * it. A phrase's text changes while it's said, the speech model reading more of it each time, so the
 * lines aren't said aloud to a screen reader, whose person hears the voices themselves. While the
 * tab's own captions are on their way it says how much of the speech model has come. A click goes
 * through it, to the people under.
 */
export function HuddleCaptions({ huddle }: { huddle: JoinedHuddle }) {
  const { captions, loading } = useCaptions();
  const nameOf = useNameOf();
  const shown = captions.flatMap((caption) => {
    const user = huddle.people.find(({ user }) => user.id === caption.userId)?.user;
    return user ? [{ ...caption, name: user.id === huddle.you?.id ? "You" : nameOf(user) }] : [];
  });
  const starting = huddle.captioning === "starting";
  if (shown.length === 0 && !starting) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 flex flex-col items-center gap-1 px-4 max-md:bottom-2 max-md:px-2">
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
