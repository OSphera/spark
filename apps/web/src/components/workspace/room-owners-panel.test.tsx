import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RoomPerson } from "@ember/protocol";
import type { RoomOwners } from "@ember/protocol/room-owners";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomOwnersPanel } from "./room-owners-panel";

afterEach(() => vi.restoreAllMocks());

const people: RoomPerson[] = [
  { id: "ada", name: "Ada", member: true },
  { id: "grace", name: "Grace", member: true },
  { id: "linus", name: "Linus", member: true },
];

/** Answers the panel's load with `loaded`, and each save with what it was sent, keeping what each save sent. */
function serve(loaded: RoomOwners, save: (owners: string[]) => Response = (owners) => Response.json({ ...loaded, owners })) {
  const sent: unknown[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    if (init?.method !== "PUT") return Response.json(loaded);
    const body = JSON.parse(String(init.body)) as { owners: string[] };
    sent.push(body);
    return save(body.owners);
  });
  return sent;
}

describe("A room's co-owners on its settings page (OSphera/spark#26)", () => {
  it("gives whoever can change the room a switch for each person but the creator and themselves, saved at once", async () => {
    const sent = serve({ creatorId: "ada", owners: [], canChange: true, nameable: ["grace", "linus"] });
    render(<RoomOwnersPanel roomId="room" people={people} meId="grace" onFailed={vi.fn()} />);

    expect(await screen.findByText("Creator")).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Make Ada a co-steward" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Make Grace a co-steward" })).not.toBeInTheDocument();
    const linus = screen.getByRole("switch", { name: "Make Linus a co-steward" });
    expect(linus).not.toBeChecked();

    await userEvent.click(linus);
    await vi.waitFor(() => expect(sent).toEqual([{ owners: ["linus"] }]));
    await vi.waitFor(() => expect(screen.getByRole("switch", { name: "Make Linus a co-steward" })).toBeChecked());
  });

  it("shows anyone else who owns the room, with no switches", async () => {
    serve({ creatorId: "ada", owners: ["grace"], canChange: false });
    render(<RoomOwnersPanel roomId="room" people={people} meId="linus" onFailed={vi.fn()} />);

    expect(await screen.findByText("Grace")).toBeInTheDocument();
    expect(screen.getByText("Co-steward")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("says why it couldn't save, and puts the switch back", async () => {
    serve({ creatorId: "ada", owners: [], canChange: true, nameable: ["grace"] }, () => Response.json({ error: "Nope" }, { status: 500 }));
    const onFailed = vi.fn();
    render(<RoomOwnersPanel roomId="room" people={people} meId="ada" onFailed={onFailed} />);

    await userEvent.click(await screen.findByRole("switch", { name: "Make Grace a co-steward" }));
    await vi.waitFor(() => expect(onFailed).toHaveBeenCalled());
    await vi.waitFor(() => expect(screen.getByRole("switch", { name: "Make Grace a co-steward" })).not.toBeChecked());
  });
});
