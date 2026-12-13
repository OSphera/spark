import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_SERVICES, NO_SERVICES, SERVICE_ADDRESS_REFUSED, SERVICES_SEEN_BY_EVERYONE, type CommunityServices } from "@ember/protocol/services";
import { FlashProvider } from "@/components/flash";
import { ServicesSettings } from "./services-settings";
import { CHANGES_SAVED } from "./settings-page";

const KEPT: CommunityServices = {
  services: [{ label: "Calendar", href: "https://calendar.example.com/", status: "ready", icon: null }],
  invitation: null,
};

/** Answers as the Worker does for an administrator, keeping what's saved, or as `answers` says. */
function serve({ loaded = () => Response.json(KEPT), saved }: { loaded?: () => Response; saved?: (body: unknown) => Response } = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = `${init?.method ?? "GET"} ${String(input)}`;
    if (request === "GET /api/account/services") return loaded();
    if (request === "PUT /api/account/services") {
      const body = JSON.parse(String(init?.body)) as CommunityServices;
      return saved ? saved(body) : Response.json(body);
    }
    throw new Error(`Unexpected request for ${request}`);
  });
}

const renderSettings = (onFailed = vi.fn()) => {
  render(
    <FlashProvider workspace>
      <ServicesSettings onFailed={onFailed} />
    </FlashProvider>,
  );
  return onFailed;
};

const sentBodies = (fetch: ReturnType<typeof serve>) => fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([, init]) => JSON.parse(String(init?.body)) as unknown);

afterEach(() => vi.restoreAllMocks());

describe("Services settings", () => {
  it("say plainly that every signed-in member sees the list, and show the services kept", async () => {
    serve();
    renderSettings();
    expect(screen.getByRole("region", { name: "Services" })).toHaveTextContent(SERVICES_SEEN_BY_EVERYONE);
    expect(await screen.findByDisplayValue("Calendar")).toBeInTheDocument();
    expect(screen.getByDisplayValue("https://calendar.example.com/")).toBeInTheDocument();
  });

  it("add a ready and a coming-soon service, in the order chosen, with the invitation, saving them together", async () => {
    const user = userEvent.setup();
    const fetch = serve({ loaded: () => Response.json(NO_SERVICES) });
    const onFailed = renderSettings();
    const add = await screen.findByRole("button", { name: "Add a service" });
    await waitFor(() => expect(add).toBeEnabled());

    await user.click(add);
    await user.type(screen.getAllByLabelText("Name")[0]!, "Calendar");
    await user.type(screen.getAllByLabelText("Address")[0]!, "https://calendar.example.com");
    await user.click(add);
    await user.type(screen.getAllByLabelText("Name")[1]!, "Wiki");
    await user.selectOptions(screen.getAllByLabelText("Status")[1]!, "soon");
    await user.click(screen.getByRole("button", { name: "Move Wiki up" }));
    await user.type(screen.getByLabelText("Invitation address (optional)"), "https://example.com/help");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await screen.findByText(CHANGES_SAVED);
    expect(sentBodies(fetch)).toEqual([
      {
        services: [
          { label: "Wiki", href: null, status: "soon", icon: null },
          { label: "Calendar", href: "https://calendar.example.com/", status: "ready", icon: null },
        ],
        invitation: "https://example.com/help",
      },
    ]);
    expect(onFailed).not.toHaveBeenCalled();
  });

  it("removes a service", async () => {
    const user = userEvent.setup();
    const fetch = serve();
    renderSettings();
    await user.click(await screen.findByRole("button", { name: "Remove Calendar" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText(CHANGES_SAVED);
    expect(sentBodies(fetch)).toEqual([NO_SERVICES]);
  });

  it("refuse an address that isn't https before sending it", async () => {
    const user = userEvent.setup();
    const fetch = serve();
    renderSettings();
    const address = await screen.findByDisplayValue("https://calendar.example.com/");
    await user.clear(address);
    await user.type(address, "http://calendar.example.com");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByRole("alert")).toHaveTextContent(SERVICE_ADDRESS_REFUSED);
    expect(sentBodies(fetch)).toEqual([]);
  });

  it("say why the Worker refused a list", async () => {
    const user = userEvent.setup();
    serve({ saved: () => Response.json({ error: "Nope" }, { status: 422 }) });
    const onFailed = renderSettings();
    await screen.findByDisplayValue("Calendar");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nope");
    expect(onFailed).not.toHaveBeenCalled();
  });

  it(`take at most ${MAX_SERVICES}`, async () => {
    serve({ loaded: () => Response.json({ services: Array.from({ length: MAX_SERVICES }, (_, n) => ({ label: `S${n}`, href: null, status: "soon", icon: null })), invitation: null }) });
    renderSettings();
    await screen.findByDisplayValue("S11");
    expect(screen.getByRole("button", { name: "Add a service" })).toBeDisabled();
    expect(within(screen.getByRole("region", { name: "Services" })).getByText(`${MAX_SERVICES} of ${MAX_SERVICES}`)).toBeInTheDocument();
  });

  it("draw nothing for anyone but an administrator", async () => {
    serve({ loaded: () => Response.json({ error: "Only administrators can change the community's services" }, { status: 403 }) });
    const onFailed = renderSettings();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Services" })).not.toBeInTheDocument());
    expect(onFailed).not.toHaveBeenCalled();
  });
});
