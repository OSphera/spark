import { useEffect, useState } from "react";
import type { RoomId, RoomPerson, UserId } from "@ember/protocol";
import type { RoomOwners } from "@ember/protocol/room-owners";
import { Switch } from "@/components/ui/switch";
import { useMounted } from "@/hooks/use-mounted";
import { changeRoomOwners, fetchRoomOwners, isSignedOut } from "@/lib/api";

/** What the panel says co-owners can do. Shown as "co-stewards" (Pete, 2026-12-11); code and the API keep "owner". */
export const CO_OWNERS_NOTE = "Co-stewards can change this room as its creator can: its name, access, members and co-stewards. They can also delete it.";

const NOTE = "text-[0.8em] text-muted-foreground max-md:text-[12px]";
const ROW = "flex items-center gap-x-[1.5ch] border-t pt-4";

interface Props {
  roomId: RoomId;
  /** The people the room's settings list, whose names the panel shows. */
  people: RoomPerson[];
  /** Who's looking, who has no switch of their own: someone else takes them off, so nobody locks themselves out by a slip. */
  meId: UserId;
  /** Says why the panel couldn't load or save, as the workspace's alerts do. */
  onFailed: (error: unknown) => void;
}

/**
 * A room's co-owners on its settings page (OSphera/spark#26). Whoever can change the room has a switch for
 * each person in it but its creator, saved at once; anyone else reads who owns it. Spark's own, kept out of
 * Ember's room form so that taking Ember's changes to it stays easy.
 */
export function RoomOwnersPanel({ roomId, people, meId, onFailed }: Props) {
  const mounted = useMounted();
  const [owners, setOwners] = useState<RoomOwners | null>(null);
  // Who the switches are saving, while that's saved.
  const [saving, setSaving] = useState<ReadonlySet<UserId> | null>(null);

  useEffect(() => {
    let stopped = false;
    fetchRoomOwners(roomId).then(
      (owners) => !stopped && setOwners(owners),
      (error: unknown) => {
        if (!stopped || isSignedOut(error)) onFailed(error);
      },
    );
    return () => void (stopped = true);
  }, [roomId, onFailed]);

  if (!owners) return null;
  const nameOf = (id: UserId) => people.find((person) => person.id === id)?.name ?? "Someone";
  const current = saving ?? new Set(owners.owners);

  const flip = async (id: UserId, on: boolean) => {
    if (saving) return;
    const next = new Set(current);
    if (on) next.add(id);
    else next.delete(id);
    setSaving(next);
    try {
      const answered = await changeRoomOwners(roomId, [...next]);
      if (mounted.current) setOwners(answered);
    } catch (error) {
      if (mounted.current || isSignedOut(error)) onFailed(error);
    }
    if (mounted.current) setSaving(null);
  };

  return (
    <section aria-labelledby="co-owners-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="co-owners-heading" className="text-base font-semibold">
          Co-stewards
        </h2>
        <p className={NOTE}>{CO_OWNERS_NOTE}</p>
      </div>
      {owners.creatorId && (
        <div className={ROW}>
          <div className="min-w-0 flex-1 truncate">{nameOf(owners.creatorId)}</div>
          <span className={NOTE}>Creator</span>
        </div>
      )}
      {owners.canChange && owners.nameable
        ? owners.nameable.map((id) => (
            <div key={id} className={ROW}>
              <div id={`co-owner-${id}`} className="min-w-0 flex-1 truncate">
                {nameOf(id)}
              </div>
              {id === meId ? (
                <span className={NOTE}>{current.has(id) ? "Co-steward" : null}</span>
              ) : (
                <Switch
                  checked={current.has(id)}
                  disabled={saving !== null}
                  onCheckedChange={(on) => void flip(id, on)}
                  aria-label={`Make ${nameOf(id)} a co-steward`}
                />
              )}
            </div>
          ))
        : owners.owners.map((id) => (
            <div key={id} className={ROW}>
              <div className="min-w-0 flex-1 truncate">{nameOf(id)}</div>
              <span className={NOTE}>Co-steward</span>
            </div>
          ))}
    </section>
  );
}
