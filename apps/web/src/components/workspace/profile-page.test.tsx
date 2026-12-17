import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AVATAR_PATH,
  AVATAR_TOO_LARGE,
  CURRENT_PASSWORD_WRONG,
  MAX_AVATAR_SIZE,
  type Account,
  type DirectoryUser,
  type Platform,
  type Profile,
  type ProfileAnswer,
  type ProfileChanges,
  type SidebarRoom,
} from "@ember/protocol";
import { PASSWORD_WITH_SSO, SSO_CONNECT_OUTCOMES, SSO_CONNECT_PATH } from "@ember/protocol/sso";
import type { HuddleSounds, HuddleSoundsChanged } from "@ember/protocol/huddles";
import { FlashProvider } from "@/components/flash";
import { Sheet } from "@/components/ui/sheet";
import { AccountContext } from "@/hooks/use-account";
import { BlockingContext } from "@/hooks/use-blocking";
import { PeopleContext, type People } from "@/hooks/use-directory";
import { PushContext } from "@/hooks/use-push";
import { navigate } from "@/hooks/use-route";
import { openPage } from "@/lib/page";
import { CHROME_MAC, SAFARI_MAC } from "@/test-platforms";
import { pauseEndLabel } from "@/lib/notifications-pause";
import { PUSH_ON } from "@/test-push";
import { AVATAR_CHANGED, ProfilePage } from "./profile-page";

vi.mock("@/lib/page", () => ({ openPage: vi.fn() }));
vi.mock("@/lib/previews", () => ({ avatarVariantOf: vi.fn(async () => new Blob(["variant"], { type: "image/webp" })) }));

const ada = { id: "u1", name: "Ada Lovelace", administrator: false };
/** Ada's avatar as the profile loads it: her initials, until she uploads one. */
const INITIALS = "/users/t0k3n/avatar?v=1";
const profile: Profile = { name: "Ada Lovelace", username: null, emailAddress: "ada@example.com", bio: "Wrote the first program", avatarUrl: INITIALS, avatar: false, password: true, assistant: null, apps: [], outsideAi: null };
const account: Account = { name: "Analytical Engines", tagline: "", hideTranslationButtons: true, customStyles: "", restrictRoomCreation: false, restrictChannelMentions: false, restrictEveryoneMention: false, warnBeforeNotifying: true, logo: null, customDomain: null, joinLink: true, openSignUp: false, ssoJoin: false, emailDomainSignUp: false, emailDomains: [], navigationIcons: {}, huddles: false, huddleCameras: true, huddleScreens: true, huddleVideo: "hd" };
/** The sign-in links loading and saving the profile give. */
const [LOADED_LINK, SAVED_LINK] = ["u1.mgk3x2a9.loaded", "u1.mgk3x2b0.saved"];

interface Answers {
  /** What loading the profile answers, rather than `profile`. */
  loaded?: () => Response | Promise<Response>;
  /** What saving it answers, rather than the profile with the changes sent. */
  saved?: () => Response | Promise<Response>;
  /** What saving an avatar answers, rather than the profile with an avatar. */
  uploaded?: () => Response | Promise<Response>;
}

/** Ada's avatar once she has uploaded one. */
const UPLOADED = "/users/t0k3n/avatar?v=2";

/** Answers the page's requests as the server does, or as `answers` says. */
function serve({
  loaded = () => Response.json({ profile, transferId: LOADED_LINK } satisfies ProfileAnswer),
  saved,
  uploaded = () => Response.json({ profile: { ...profile, avatarUrl: UPLOADED, avatar: true }, transferId: SAVED_LINK } satisfies ProfileAnswer),
}: Answers = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = `${init?.method ?? "GET"} ${String(input)}`;
    switch (request) {
      case "GET /api/users/me/profile":
        return loaded();
      case "PATCH /api/users/me/profile": {
        const { password: _, currentPassword: _current, pushSubscriptionEndpoint: _endpoint, ...changes } = JSON.parse(String(init?.body)) as ProfileChanges;
        return saved ? saved() : Response.json({ profile: { ...profile, ...changes }, transferId: SAVED_LINK } satisfies ProfileAnswer);
      }
      case `PUT ${AVATAR_PATH}`:
        return uploaded();
      case `DELETE ${AVATAR_PATH}`:
        return Response.json({ profile: { ...profile, avatarUrl: "/users/t0k3n/avatar?v=3" }, transferId: SAVED_LINK } satisfies ProfileAnswer);
      default:
        throw new Error(`Unexpected request for ${request}`);
    }
  });
}

/**
 * The profile, with Ada's rooms as the sidebar's list has them, or none while it loads, on `platform`,
 * and with the huddle sounds she hears as the list has them, or none while huddles are off.
 */
function showPage(shown = account, rooms: SidebarRoom[] | null = null, platform: Platform = CHROME_MAC, huddleSounds: HuddleSounds | null = null) {
  const [onSignOut, onFailed, answered, soundsAnswered, onPaused] = [vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn()];
  const onDeleteAccount = vi.fn(async () => {});
  const setBlocked = vi.fn(async () => true);
  const page = (listed: SidebarRoom[] | null, people: People = new Map(), blocked: string[] = []) => (
    <AccountContext value={shown}>
      <PeopleContext value={people}>
        <BlockingContext value={{ blocked: new Set(blocked), setBlocked }}>
          <PushContext value={{ ...PUSH_ON, platform }}>
            <FlashProvider workspace>
              <Sheet>
                <ProfilePage
                  me={ada}
                  rooms={listed}
                  askForRoom={() => answered}
                  huddleSounds={huddleSounds}
                  askForHuddleSounds={() => soundsAnswered}
                  playGifs={null}
                  askForPlayGifs={() => () => {}}
                  askForPause={() => onPaused}
                  onSignOut={onSignOut}
                  onDeleteAccount={onDeleteAccount}
                  onFailed={onFailed}
                />
              </Sheet>
            </FlashProvider>
          </PushContext>
        </BlockingContext>
      </PeopleContext>
    </AccountContext>
  );
  const { rerender, unmount } = render(page(rooms));
  return {
    onSignOut,
    onDeleteAccount,
    onFailed,
    answered,
    soundsAnswered,
    user: userEvent.setup(),
    unmount,
    showRooms: (listed: SidebarRoom[]) => rerender(page(listed)),
    showPeople: (people: People) => rerender(page(rooms, people)),
    /** Has the sidebar list the people `blocked` names as blocked, with the people directory listing `people`. */
    showBlocked: (blocked: string[], people: People) => rerender(page(rooms, people, blocked)),
  };
}

const field = (label: string) => screen.getByLabelText(label);
/** Where this browser's push subscription takes its pushes, when it has one. */
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/desk";
/** The page once your profile has loaded into it. */
const loaded = () => waitFor(() => expect(field("Name")).toBeEnabled());
const saveButton = () => screen.getByRole("button", { name: "Save changes" });
/** What each save sent, in order. */
const saved = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === "PATCH")
    .map(([, init]) => JSON.parse(String(init?.body)) as ProfileChanges);

beforeEach(() => {
  history.replaceState(null, "", "/users/me/profile");
  serve();
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
  history.replaceState(null, "", "/");
});

describe("Edit your profile", () => {
  it("reads Your profile, titled with your name, with Go Back and Log out in the top bar", () => {
    showPage();
    expect(document.title).toBe("Ada Lovelace");
    expect(screen.getByRole("heading", { level: 1, name: "Your profile" })).toBeInTheDocument();
    expect(screen.getByText("Manage how you appear to the people in your workspace.")).toBeInTheDocument();
    const topBar = screen.getByRole("navigation", { name: "Page" });
    expect(topBar).toContainElement(screen.getByRole("link", { name: "Go Back" }));
    expect(topBar).toContainElement(screen.getByRole("button", { name: "Log out" }));
  });

  it("is busy until your profile loads, then shows it to change, with nothing focused", async () => {
    showPage();
    const panel = screen.getByRole("heading", { level: 1 }).closest("section")!;
    expect(panel).toHaveAttribute("aria-busy", "true");
    for (const label of ["Name", "Email address", "New password", "Bio"]) expect(field(label)).toBeDisabled();
    expect(saveButton()).toBeDisabled();

    await loaded();
    expect(panel).toHaveAttribute("aria-busy", "false");
    expect(field("Name")).toHaveValue("Ada Lovelace");
    expect(field("Email address")).toHaveValue("ada@example.com");
    expect(field("New password")).toHaveValue("");
    expect(field("Bio")).toHaveValue("Wrote the first program");
    expect(saveButton()).toBeEnabled();
    expect(document.body).toHaveFocus();
  });

  it("shows no email address or bio as blank fields", async () => {
    serve({ loaded: () => Response.json({ profile: { ...profile, name: "Grace Hopper", emailAddress: null, bio: null } }) });
    showPage();
    await loaded();
    expect(field("Email address")).toHaveValue("");
    expect(field("Bio")).toHaveValue("");
  });

  it("asks for each field", () => {
    showPage();
    const name = field("Name");
    expect(name).toHaveAttribute("autocomplete", "name");
    expect(name).toHaveAttribute("placeholder", "Enter your name");
    expect(name).toBeRequired();
    expect(name).toHaveAttribute("data-1p-ignore");

    const email = field("Email address");
    expect(email).toHaveAttribute("type", "email");
    expect(email).toHaveAttribute("autocomplete", "username");
    expect(email).toHaveAttribute("placeholder", "Enter your email address");
    expect(email).not.toBeRequired();

    const password = field("New password");
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("autocomplete", "new-password");
    expect(password).toHaveAttribute("placeholder", "Change password");
    // At least as long as first run's.
    expect(password).toHaveAttribute("minlength", "8");
    expect(password).toHaveAttribute("maxlength", "72");
    expect(password).toHaveAccessibleDescription("Leave blank to keep your current password.");

    const bio = field("Bio");
    expect(bio.tagName).toBe("TEXTAREA");
    expect(bio).toHaveAttribute("rows", "3");
    expect(bio).toHaveAttribute("placeholder", "A few words about yourself…");
    expect(bio).toHaveAttribute("maxlength", "200");
  });

  it("saves what you changed with the notice ✓, and empties the new password", async () => {
    const { onFailed, user } = showPage();
    await loaded();
    await user.clear(field("Name"));
    await user.type(field("Name"), "Ada King");
    await user.clear(field("Bio"));
    await user.type(field("New password"), "difference engine");
    await user.click(saveButton());

    // The flash's check alone, read as "Changes saved".
    expect(await screen.findByRole("alert")).toHaveTextContent("Changes saved");
    expect(saved()).toEqual([{ name: "Ada King", password: "difference engine", bio: "" }]);
    expect(field("Name")).toHaveValue("Ada King");
    expect(field("Bio")).toHaveValue("");
    expect(field("New password")).toHaveValue("");
    expect(onFailed).not.toHaveBeenCalled();
  });

  it("saves your username as Ember keeps one, in lowercase without spaces or an @, which you can leave blank", async () => {
    serve({ loaded: () => Response.json({ profile: { ...profile, username: "ada" }, transferId: LOADED_LINK } satisfies ProfileAnswer) });
    const { user } = showPage();
    await loaded();
    const username = field("Username");
    expect(username).toHaveValue("ada");
    expect(username).not.toBeRequired();
    expect(username).toHaveAttribute("maxlength", "21");
    expect(username).toHaveAccessibleDescription("People find you by typing @ and your username.");
    await user.clear(username);
    await user.type(username, "@Ada Lovelace");
    expect(username).toHaveValue("adalovelace");
    await user.click(saveButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Changes saved");
    expect(saved()).toEqual([{ username: "adalovelace" }]);
    expect(username).toHaveValue("adalovelace");
  });

  it("sends only what you changed, then shows what's saved, so it doesn't undo another tab's save", async () => {
    // Another tab saved a new name after this page loaded.
    serve({ saved: () => Response.json({ profile: { ...profile, name: "Ada King", bio: "Countess of Lovelace" } }) });
    const { user } = showPage();
    await loaded();
    await user.clear(field("Bio"));
    await user.type(field("Bio"), "Countess of Lovelace");
    await user.click(saveButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Changes saved");
    expect(saved()).toEqual([{ bio: "Countess of Lovelace" }]);
    expect(field("Name")).toHaveValue("Ada King");
    // Nor does saving again put back the name the page loaded.
    await user.click(saveButton());
    await waitFor(() => expect(saved()).toEqual([{ bio: "Countess of Lovelace" }, {}]));
  });

  it("can't save again until the last save is answered, keeping a password typed meanwhile", async () => {
    let answer = (_: Response) => {};
    serve({ saved: () => new Promise((resolve) => (answer = resolve)) });
    const { user } = showPage();
    await loaded();
    await user.type(field("New password"), "difference engine");
    await user.type(field("Current password"), "analytical engine");
    await user.click(saveButton());
    expect(saveButton()).toBeDisabled();
    await user.type(field("New password"), "s");
    await user.type(field("Current password"), "s");
    await user.keyboard("{Enter}");
    expect(saved()).toHaveLength(1);

    await act(async () => answer(Response.json({ profile })));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(field("New password")).toHaveValue("difference engines");
    expect(field("Current password")).toHaveValue("analytical engines");
  });

  it("says why a save failed, keeping what's typed", async () => {
    serve({ saved: () => Response.json({ error: CURRENT_PASSWORD_WRONG }, { status: 422 }) });
    const { onFailed, user } = showPage();
    await loaded();
    await user.clear(field("Email address"));
    await user.type(field("Email address"), "grace@example.com");
    await user.type(field("New password"), "difference engine");
    await user.type(field("Current password"), "analytical");
    await user.click(saveButton());

    await waitFor(() => expect(onFailed).toHaveBeenCalledWith(expect.objectContaining({ status: 422, message: CURRENT_PASSWORD_WRONG })));
    expect(field("Email address")).toHaveValue("grace@example.com");
    expect(field("New password")).toHaveValue("difference engine");
    expect(field("Current password")).toHaveValue("analytical");
    expect(saveButton()).toBeEnabled();
  });

  it("says why someone single sign-on signs in can't set a first password, keeping what's typed", async () => {
    serve({
      loaded: () => Response.json({ profile: { ...profile, password: false }, transferId: LOADED_LINK } satisfies ProfileAnswer),
      saved: () => Response.json({ error: PASSWORD_WITH_SSO }, { status: 422 }),
    });
    const { onFailed, user } = showPage();
    await loaded();
    await user.type(field("New password"), "difference engine");
    await user.click(saveButton());

    await waitFor(() => expect(onFailed).toHaveBeenCalledWith(expect.objectContaining({ status: 422, message: PASSWORD_WITH_SSO })));
    expect(field("New password")).toHaveValue("difference engine");
    expect(saveButton()).toBeEnabled();
  });

  it("asks for your current password while you have one, sending it with your changes and emptying it once they're saved", async () => {
    const { user } = showPage();
    await loaded();
    const current = field("Current password");
    expect(current).toHaveAttribute("type", "password");
    expect(current).toHaveAttribute("autocomplete", "current-password");
    expect(current).toHaveAttribute("placeholder", "Enter your password");
    expect(current).toHaveAttribute("maxlength", "72");
    expect(current).toHaveAccessibleDescription("Needed to change your email address or password.");
    expect(field("New password").compareDocumentPosition(current)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(current.compareDocumentPosition(field("Bio"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await user.clear(field("Email address"));
    await user.type(field("Email address"), "countess@example.com");
    await user.type(current, "analytical engine");
    await user.click(saveButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Changes saved");
    expect(saved()).toEqual([{ emailAddress: "countess@example.com", currentPassword: "analytical engine" }]);
    expect(current).toHaveValue("");
  });

  it("asks for no current password while you have none, until a save gives you one", async () => {
    const without = { ...profile, emailAddress: null, password: false };
    serve({
      loaded: () => Response.json({ profile: without, transferId: LOADED_LINK } satisfies ProfileAnswer),
      saved: () => Response.json({ profile: { ...without, password: true }, transferId: SAVED_LINK } satisfies ProfileAnswer),
    });
    const { user } = showPage();
    await loaded();
    expect(screen.queryByLabelText("Current password")).toBeNull();
    expect(field("New password")).toHaveAccessibleDescription("Leave blank to keep signing in without a password.");

    await user.type(field("New password"), "difference engine");
    await user.click(saveButton());
    expect(await screen.findByLabelText("Current password")).toHaveValue("");
    expect(saved()).toEqual([{ password: "difference engine" }]);
    expect(field("New password")).toHaveAccessibleDescription("Leave blank to keep your current password.");
  });

  it("names this browser's push subscription with a new password, which forgets your other browsers'", async () => {
    const registration = { pushManager: { getSubscription: async () => ({ endpoint: ENDPOINT }) } };
    Object.defineProperty(navigator, "serviceWorker", { value: { getRegistration: async () => registration }, configurable: true });
    const { user } = showPage();
    await loaded();
    await user.type(field("Bio"), "!");
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.type(field("New password"), "difference engine");
    await user.type(field("Current password"), "analytical engine");
    await user.click(saveButton());

    await waitFor(() => expect(saved()).toHaveLength(2));
    // Only the new password needed it.
    expect(saved()).toEqual([
      { bio: "Wrote the first program!" },
      { password: "difference engine", currentPassword: "analytical engine", pushSubscriptionEndpoint: ENDPOINT },
    ]);
  });

  it("says why your profile didn't load", async () => {
    serve({ loaded: () => Response.json({ error: "Something went wrong" }, { status: 500 }) });
    const { onFailed } = showPage();
    await waitFor(() => expect(onFailed).toHaveBeenCalledWith(expect.objectContaining({ status: 500 })));
    expect(saveButton()).toBeDisabled();
  });

  it("goes back to the page it was opened from, or home", () => {
    showPage();
    expect(screen.getByRole("link", { name: "Go Back" })).toHaveAttribute("href", "/");
    act(() => navigate("/rooms/general"));
    act(() => navigate("/users/me/profile"));
    expect(screen.getByRole("link", { name: "Go Back" })).toHaveAttribute("href", "/rooms/general");
  });
});

describe("Sign out", () => {
  it("logs out from the top bar", async () => {
    const { onSignOut, user } = showPage();
    await user.click(screen.getByRole("button", { name: "Log out" }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});

describe("Translation buttons", () => {
  it("has a translation button by each field once an administrator shows them", async () => {
    showPage({ ...account, hideTranslationButtons: false });
    expect(screen.getAllByText("Translate")).toHaveLength(4);
    // And your current password's, which sign-in's translates, once your profile says you have one.
    await loaded();
    expect(screen.getAllByText("Translate")).toHaveLength(5);
  });

  it("has none while they're hidden", () => {
    showPage();
    expect(screen.queryByText("Translate")).not.toBeInTheDocument();
  });
});

describe("Private sign-in link", () => {
  const signInLink = () => screen.queryByRole("textbox", { name: "Use this link to login automatically on another device" });

  it("ends with a sign-in link for you once your profile loads", async () => {
    showPage();
    expect(signInLink()).toBeNull();
    await loaded();
    expect(signInLink()).toHaveValue(`http://localhost:3000/session/transfers#token=${LOADED_LINK}`);
    expect(saveButton().compareDocumentPosition(signInLink()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("shows a new one each time it saves", async () => {
    const { user } = showPage();
    await loaded();
    await user.type(field("Bio"), "!");
    await user.click(saveButton());
    await waitFor(() => expect(signInLink()).toHaveValue(`http://localhost:3000/session/transfers#token=${SAVED_LINK}`));
  });
});

describe("Delete my account", () => {
  const deleteButton = () => screen.queryByRole("button", { name: "Delete my account" });

  it("ends with Delete my account once your profile loads, after your sign-in link", async () => {
    showPage();
    expect(deleteButton()).toBeNull();
    await loaded();
    const link = screen.getByRole("textbox", { name: "Use this link to login automatically on another device" });
    expect(link.compareDocumentPosition(deleteButton()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("asks for your password while you have one, and deletes your account with it", async () => {
    const { onDeleteAccount, user } = showPage();
    await loaded();
    await user.click(deleteButton()!);
    await user.type(screen.getByLabelText("Your password"), "analytical engine");
    await user.click(deleteButton()!);
    expect(onDeleteAccount).toHaveBeenCalledExactlyOnceWith({ currentPassword: "analytical engine" });
  });

  it("asks someone without one to type their name", async () => {
    serve({ loaded: () => Response.json({ profile: { ...profile, password: false }, transferId: LOADED_LINK } satisfies ProfileAnswer) });
    const { onDeleteAccount, user } = showPage();
    await loaded();
    await user.click(deleteButton()!);
    await user.type(screen.getByLabelText("Type your name, Ada Lovelace, to delete your account"), "Ada Lovelace");
    await user.click(deleteButton()!);
    expect(onDeleteAccount).toHaveBeenCalledExactlyOnceWith({ name: "Ada Lovelace" });
  });

  it("asks for the name you saved last, as the server has it, before the workspace's socket brings it", async () => {
    const without = { ...profile, password: false };
    serve({
      loaded: () => Response.json({ profile: without, transferId: LOADED_LINK } satisfies ProfileAnswer),
      saved: () => Response.json({ profile: { ...without, name: "Ada King" }, transferId: SAVED_LINK } satisfies ProfileAnswer),
    });
    const { user } = showPage();
    await loaded();
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Ada King");
    await user.click(saveButton());
    await user.click(await screen.findByRole("button", { name: "Delete my account" }));
    expect(await screen.findByLabelText("Type your name, Ada King, to delete your account")).toBeInTheDocument();
  });

  it("keeps asking for the name saved last when a photo's answer comes after it, with the name from before", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:moon");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const without = { ...profile, password: false };
    let answerUpload = (_: Response) => {};
    serve({
      loaded: () => Response.json({ profile: without, transferId: LOADED_LINK } satisfies ProfileAnswer),
      saved: () => Response.json({ profile: { ...without, name: "Ada King" }, transferId: SAVED_LINK } satisfies ProfileAnswer),
      uploaded: () => new Promise((resolve) => (answerUpload = resolve)),
    });
    const { user } = showPage();
    await loaded();
    await user.upload(screen.getByLabelText("Upload avatar", { exact: false }), new File(["moon"], "moon.jpg", { type: "image/jpeg" }));
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Ada King");
    await user.click(saveButton());
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Ada King"));
    await waitFor(() => expect(saveButton()).toBeEnabled());

    await act(async () => answerUpload(Response.json({ profile: { ...without, avatarUrl: UPLOADED, avatar: true }, transferId: SAVED_LINK } satisfies ProfileAnswer)));
    await user.click(screen.getByRole("button", { name: "Delete my account" }));
    expect(await screen.findByLabelText("Type your name, Ada King, to delete your account")).toBeInTheDocument();
  });
});

describe("Blocked people on your profile", () => {
  it("lists whom you've blocked after Conversation notifications, before Delete my account, once you've blocked anyone", async () => {
    serve();
    const room: SidebarRoom = { id: "design", name: "Design", kind: "open", icon: null, unread: false, involvement: "mentions" };
    const { showBlocked } = showPage(account, [room]);
    await loaded();
    expect(screen.queryByRole("region", { name: "Blocked people" })).toBeNull();

    const grace: DirectoryUser = { id: "u2", name: "Grace Hopper", bio: null, role: "member", status: "active", avatarUrl: "/users/u2/avatar" };
    showBlocked([grace.id], new Map([[grace.id, grace]]));
    const blocked = screen.getByRole("region", { name: "Blocked people" });
    expect(within(blocked).getByRole("button", { name: "Unblock Grace Hopper" })).toBeVisible();
    const sections = [screen.getByRole("heading", { name: "Conversation notifications" }), blocked, screen.getByRole("region", { name: "Delete my account" })];
    expect(sections[0]!.compareDocumentPosition(sections[1]!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(sections[1]!.compareDocumentPosition(sections[2]!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe("Levels on your profile", () => {
  const design: SidebarRoom = { id: "design", name: "Design", kind: "open", icon: null, unread: false, involvement: "mentions" };
  const notifications = () => screen.queryByRole("list", { name: "Conversation notifications" });

  it("lists your level in each of your rooms between the form and your sign-in link, once your rooms have loaded", async () => {
    const { showRooms } = showPage();
    await loaded();
    expect(notifications()).toBeNull();

    showRooms([design]);
    expect(notifications()).toHaveTextContent("Design");
    const signInLink = screen.getByRole("textbox", { name: "Use this link to login automatically on another device" });
    expect(saveButton().compareDocumentPosition(notifications()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(notifications()!.compareDocumentPosition(signInLink)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("says why a bell couldn't save a level", async () => {
    vi.mocked(fetch).mockImplementation(async (input, init) =>
      String(input) === "/api/rooms/design/involvement"
        ? Response.json({ error: "Something went wrong" }, { status: 500 })
        : Response.json({ profile, transferId: LOADED_LINK } satisfies ProfileAnswer),
    );
    const { answered, onFailed, user } = showPage(account, [design]);
    await loaded();
    await user.click(screen.getByRole("checkbox", { name: "Notifying about @ mentions" }));
    expect(onFailed).toHaveBeenCalledOnce();
    expect(answered).not.toHaveBeenCalled();
  });
});

describe("Huddle sounds on your profile", () => {
  const design: SidebarRoom = { id: "design", name: "Design", kind: "open", icon: null, unread: false, involvement: "mentions" };
  const NO_CHIMES: HuddleSounds = { music: true, chimes: false, ring: true };
  const section = () => screen.queryByRole("region", { name: "Huddle sounds" });
  const switched = () => within(section()!).getAllByRole("switch").map((each) => each.getAttribute("aria-checked") === "true");

  it("has a switch for each of a huddle's sounds while huddles are on, between the form and your rooms' levels, each as the sidebar's list has it", async () => {
    showPage(account, [design], CHROME_MAC, NO_CHIMES);
    await loaded();
    expect(switched()).toEqual([true, false, true]);
    expect(saveButton().compareDocumentPosition(section()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(section()!.compareDocumentPosition(screen.getByRole("list", { name: "Conversation notifications" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("has none while huddles are off, or the list hasn't said which you hear", async () => {
    showPage(account, [design]);
    await loaded();
    expect(section()).toBeNull();
    expect(screen.getByRole("list", { name: "Conversation notifications" })).toBeVisible();
  });

  it("hands the sounds a switch saves to the sidebar's list, and says why one couldn't save", async () => {
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input) !== "/api/users/me/huddle-sounds") return Response.json({ profile, transferId: LOADED_LINK } satisfies ProfileAnswer);
      return init?.body === JSON.stringify({ chimes: true }) ? Response.json({ sounds: { ...NO_CHIMES, chimes: true } } satisfies HuddleSoundsChanged) : Response.json({ error: "Something went wrong" }, { status: 500 });
    });
    const { soundsAnswered, onFailed, user } = showPage(account, [design], CHROME_MAC, NO_CHIMES);
    await loaded();
    await user.click(within(section()!).getByRole("switch", { name: "Play a sound when someone joins or leaves" }));
    expect(soundsAnswered).toHaveBeenCalledExactlyOnceWith({ music: true, chimes: true, ring: true });
    expect(onFailed).not.toHaveBeenCalled();

    await user.click(within(section()!).getByRole("switch", { name: "Ring when someone invites you to a huddle" }));
    expect(onFailed).toHaveBeenCalledOnce();
    expect(soundsAnswered).toHaveBeenCalledOnce();
  });
});

describe("Pause notifications on your profile", () => {
  const section = () => screen.getByRole("region", { name: "Pause notifications" });
  /** Ada as the people directory lists her, paused until `pausedUntil` if it's given. */
  const listed = (pausedUntil?: string): DirectoryUser => ({ ...ada, bio: null, role: "member", status: "active", avatarUrl: "/users/u1/avatar", ...(pausedUntil && { pausedUntil }) });
  /** When the pause each call asked for ends. */
  const endsAsked = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([input]) => String(input) === "/api/users/me/notifications-pause")
      .map(([, init]) => (JSON.parse(String(init?.body)) as { until: string | null }).until);

  beforeEach(() => {
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input) !== "/api/users/me/notifications-pause") return Response.json({ profile, transferId: LOADED_LINK } satisfies ProfileAnswer);
      const { until } = JSON.parse(String(init?.body)) as { until: string | null };
      return Response.json({ user: listed(until ?? undefined) });
    });
  });

  it("offers the rail's choices before Huddle sounds, handing you as the directory lists you once one's saved", async () => {
    const { user } = showPage(account, [], CHROME_MAC, { music: true, chimes: true, ring: true });
    await loaded();
    expect(within(section()).getAllByRole("button").map((button) => button.textContent)).toEqual(["30 minutes", "1 hour", "2 hours", "Until tomorrow"]);
    expect(section().compareDocumentPosition(screen.getByRole("region", { name: "Huddle sounds" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    const asked = Date.now();
    await user.click(within(section()).getByRole("button", { name: "30 minutes" }));
    await waitFor(() => expect(endsAsked()).toHaveLength(1));
    const [end] = endsAsked();
    expect(Date.parse(end!) - asked).toBeGreaterThanOrEqual(30 * 60_000);
    expect(Date.parse(end!) - Date.now()).toBeLessThanOrEqual(30 * 60_000);
  });

  it("says until when they're paused, with Resume notifications first", async () => {
    const until = new Date(Date.now() + 60 * 60_000).toISOString();
    const { showPeople, user } = showPage();
    await loaded();
    showPeople(new Map([[ada.id, listed(until)]]));
    expect(section()).toHaveTextContent(`Paused until ${pauseEndLabel(new Date(until))}.`);
    expect(within(section()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Resume notifications", "30 minutes", "1 hour", "2 hours", "Until tomorrow"]);

    await user.click(within(section()).getByRole("button", { name: "Resume notifications" }));
    await waitFor(() => expect(endsAsked()).toEqual([null]));
  });
});

describe("Ways to sign in on your profile", () => {
  it("has no Memberful or Single sign-on section, and offers a first password to someone without one", async () => {
    serve({ loaded: () => Response.json({ profile: { ...profile, password: false }, transferId: LOADED_LINK } satisfies ProfileAnswer) });
    showPage();
    await waitFor(() => expect(screen.getByLabelText("New password")).toBeEnabled());
    expect(screen.queryByRole("region", { name: "Memberful" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Single sign-on" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Memberful|single sign-on/i)).not.toBeInTheDocument();
    expect(screen.getByText("Leave blank to keep signing in without a password.")).toBeInTheDocument();
  });
});

describe("Spark without AI on your profile (OSphera/spark#4)", () => {
  it("shows no answer levels, apps or AI apps, even when the profile names them", async () => {
    const assistant = { levels: { thinking: "low", length: "medium" }, most: { thinking: "medium", length: "long" }, model: null, defaultModel: "@cf/zai-org/glm-4.7-flash", models: [] };
    const apps = [{ id: "0mgk3x2a9b4c70", name: "Linear", signedInAt: null, ended: false, wantsMore: false }];
    serve({ loaded: () => Response.json({ profile: { ...profile, assistant, apps, outsideAi: [] }, transferId: LOADED_LINK } as ProfileAnswer) });
    showPage();
    await loaded();
    for (const name of ["Ember AI", "Apps", "AI apps"]) expect(screen.queryByRole("heading", { level: 2, name })).not.toBeInTheDocument();
  });
});

describe("Install as an app", () => {
  const install = () => screen.queryByText("Install Spark as a web app.")?.closest("details");

  it("says how to install Ember under the page's heading, closed, to a browser that gets install steps", async () => {
    showPage(account, null, SAFARI_MAC);
    await loaded();
    expect(install()).not.toHaveAttribute("open");
    expect(screen.getByRole("heading", { level: 1, name: "Your profile" }).compareDocumentPosition(install()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(install()!.compareDocumentPosition(field("Name"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("says nothing of it to Chrome", async () => {
    showPage(account, null, CHROME_MAC);
    await loaded();
    expect(install()).toBeUndefined();
  });
});

describe("Upload an avatar", () => {
  const avatar = () => screen.getByRole("img", { name: "Your avatar" });
  const picker = () => screen.getByLabelText("Upload avatar", { exact: false });
  const removeButton = () => screen.queryByRole("button", { name: "Remove avatar" });
  /** What each avatar saved sent, in order. */
  const uploads = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === "PUT")
      .map(([, init]) => init?.body as FormData);
  const moon = () => new File(["moon"], "moon.jpg", { type: "image/jpeg" });

  beforeEach(() => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:moon");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  it("shows your avatar above the form, to change with a photo", async () => {
    showPage();
    expect(picker()).toBeDisabled();
    await loaded();
    expect(avatar()).toHaveAttribute("src", INITIALS);
    expect(picker()).toBeEnabled();
    expect(picker()).toHaveAttribute("type", "file");
    expect(picker()).toHaveAttribute("accept", "image/*");
    expect(picker()).toHaveAccessibleDescription("Choose a profile photo");
    expect(picker().compareDocumentPosition(field("Name"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Nothing to remove while your initials show.
    expect(removeButton()).toBeNull();
  });

  it("saves a photo as soon as it's picked, showing it meanwhile, with its variant and a notice", async () => {
    let answer = (_: Response) => {};
    serve({ uploaded: () => new Promise((resolve) => (answer = resolve)) });
    const { onFailed, user } = showPage();
    await loaded();
    const photo = moon();
    await user.upload(picker(), photo);

    await waitFor(() => expect(uploads()).toHaveLength(1));
    expect(avatar()).toHaveAttribute("src", "blob:moon");
    expect(picker()).toBeDisabled();
    const [sent] = uploads();
    expect(sent!.get("avatar")).toMatchObject({ name: "moon.jpg", type: "image/jpeg" });
    expect(sent!.get("variant")).toMatchObject({ type: "image/webp" });

    await act(async () => answer(Response.json({ profile: { ...profile, avatarUrl: UPLOADED, avatar: true }, transferId: SAVED_LINK })));
    expect(await screen.findByRole("alert")).toHaveTextContent(AVATAR_CHANGED);
    expect(avatar()).toHaveAttribute("src", UPLOADED);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:moon");
    expect(picker()).toBeEnabled();
    expect(removeButton()).toBeInTheDocument();
    // A new sign-in link.
    expect(screen.getByRole("textbox", { name: "Use this link to login automatically on another device" })).toHaveValue(
      `http://localhost:3000/session/transfers#token=${SAVED_LINK}`,
    );
    expect(onFailed).not.toHaveBeenCalled();
  });

  it("removes your avatar with Remove avatar, saying nothing", async () => {
    serve({ loaded: () => Response.json({ profile: { ...profile, avatarUrl: UPLOADED, avatar: true }, transferId: LOADED_LINK }) });
    const { user } = showPage();
    await loaded();
    await user.click(removeButton()!);

    await waitFor(() => expect(removeButton()).toBeNull());
    expect(avatar()).toHaveAttribute("src", "/users/t0k3n/avatar?v=3");
    expect(fetch).toHaveBeenCalledWith(AVATAR_PATH, expect.objectContaining({ method: "DELETE" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a photo saved meanwhile when a profile's save is answered after it", async () => {
    let answerSave = (_: Response) => {};
    serve({ saved: () => new Promise((resolve) => (answerSave = resolve)) });
    const { user } = showPage();
    await loaded();
    await user.type(field("Bio"), "!");
    await user.click(saveButton());
    await user.upload(picker(), moon());
    await waitFor(() => expect(avatar()).toHaveAttribute("src", UPLOADED));

    // The save was made before the photo was, so its answer has the avatar from before.
    await act(async () => answerSave(Response.json({ profile: { ...profile, bio: "Wrote the first program!" }, transferId: SAVED_LINK })));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(avatar()).toHaveAttribute("src", UPLOADED);
    expect(removeButton()).toBeInTheDocument();
  });

  it("shows your avatar as another tab changes it, once the people directory hears", async () => {
    const { showPeople } = showPage();
    await loaded();
    const listed = (avatarUrl: string): People => new Map([[ada.id, { id: ada.id, name: ada.name, bio: null, role: "member", status: "active", avatarUrl } satisfies DirectoryUser]]);
    // The directory can list an avatar from before the profile loaded.
    showPeople(listed("/users/t0k3n/avatar?v=0"));
    expect(avatar()).toHaveAttribute("src", INITIALS);
    showPeople(listed(UPLOADED));
    expect(avatar()).toHaveAttribute("src", UPLOADED);
  });

  it("says a photo over 16 MB is too large without sending it", async () => {
    const { user } = showPage();
    await loaded();
    const huge = moon();
    Object.defineProperty(huge, "size", { value: MAX_AVATAR_SIZE + 1 });
    await user.upload(picker(), huge);

    expect(await screen.findByRole("alert")).toHaveTextContent(AVATAR_TOO_LARGE);
    expect(uploads()).toEqual([]);
    expect(avatar()).toHaveAttribute("src", INITIALS);
  });

  it("says why a photo couldn't be saved, showing your avatar as it was", async () => {
    serve({ uploaded: () => Response.json({ error: "Ember isn't set up to store files" }, { status: 503 }) });
    const { onFailed, user } = showPage();
    await loaded();
    await user.upload(picker(), moon());

    await waitFor(() => expect(onFailed).toHaveBeenCalledWith(expect.objectContaining({ status: 503, message: "Ember isn't set up to store files" })));
    expect(avatar()).toHaveAttribute("src", INITIALS);
    expect(picker()).toBeEnabled();
  });
});

describe("Custom CSS", () => {
  it("keeps the passwords typed out of their fields' value attributes, where custom CSS could read them", async () => {
    const { user } = showPage();
    await loaded();
    for (const label of ["New password", "Current password"]) {
      await user.type(field(label), "difference engine");
      expect(field(label)).toHaveValue("difference engine");
      expect(field(label)).not.toHaveAttribute("value");
    }
  });
});

describe("Single sign-on connection", () => {
  it("offers to connect when a provider is set up and opens the authorization URL returned by POST", async () => {
    const open = vi.mocked(openPage);
    open.mockReset();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = `${init?.method ?? "GET"} ${String(input)}`;
      if (request === "GET /api/users/me/profile") {
        return Response.json({ profile: { ...profile, sso: { name: "Commonsfield", connected: false } }, transferId: LOADED_LINK } satisfies ProfileAnswer);
      }
      if (request === `POST ${SSO_CONNECT_PATH}`) {
        return Response.json({ location: "https://id.example.com/authorize?state=abc" });
      }
      throw new Error(`Unexpected request for ${request}`);
    });

    const { user } = showPage();
    await loaded();
    const button = screen.getByRole("button", { name: "Connect Commonsfield" });
    await user.click(button);
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://id.example.com/authorize?state=abc"));
  });

  it("shows connected state without a connect button once linked", async () => {
    serve({ loaded: () => Response.json({ profile: { ...profile, sso: { name: "Commonsfield", connected: true } }, transferId: LOADED_LINK } satisfies ProfileAnswer) });
    showPage();
    await loaded();
    expect(screen.getByText(/Connected to Commonsfield/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Connect Commonsfield/ })).not.toBeInTheDocument();
  });

  it("waits for the profile to confirm connected before flashing the connected notice, and clears sso_connect from the address", async () => {
    history.replaceState(null, "", "/users/me/profile?sso_connect=connected");
    let resolveProfile!: (response: Response) => void;
    serve({ loaded: () => new Promise<Response>((resolve) => (resolveProfile = resolve)) });
    showPage();

    // Before the profile loads, the URL parameter alone must never flash "connected".
    expect(location.search).toBe("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(SSO_CONNECT_OUTCOMES.connected)).not.toBeInTheDocument();

    await act(async () => {
      resolveProfile(Response.json({ profile: { ...profile, sso: { name: "Commonsfield", connected: true } }, transferId: LOADED_LINK } satisfies ProfileAnswer));
    });
    expect(await screen.findByText(SSO_CONNECT_OUTCOMES.connected)).toBeInTheDocument();
    expect(screen.getByText(/Connected to Commonsfield/)).toBeInTheDocument();
  });

  it("never flashes connected when sso_connect=connected or already_connected arrives on an unconnected or non-SSO profile", async () => {
    for (const outcome of ["connected", "already_connected"] as const) {
      for (const sso of [{ name: "Commonsfield", connected: false }, undefined] as const) {
        history.replaceState(null, "", `/users/me/profile?sso_connect=${outcome}`);
        serve({
          loaded: () => Response.json({ profile: { ...profile, ...(sso ? { sso } : {}) }, transferId: LOADED_LINK } satisfies ProfileAnswer),
        });
        const { unmount } = showPage();
        await loaded();
        expect(location.search).toBe("");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.queryByText(SSO_CONNECT_OUTCOMES[outcome])).not.toBeInTheDocument();
        expect(screen.queryByText(/Connected to/)).not.toBeInTheDocument();
        if (sso) expect(screen.getByRole("button", { name: "Connect Commonsfield" })).toBeInTheDocument();
        unmount();
      }
    }
  });

  it("flashes an alert when connecting failed or was already taken and clears the address", async () => {
    history.replaceState(null, "", "/users/me/profile?sso_connect=taken");
    serve();
    showPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(SSO_CONNECT_OUTCOMES.taken);
    expect(location.search).toBe("");
  });
});

