import { signInAs } from "../../fixtures";
import { expect, Member, test } from "./fixtures";

// Room co-owners (OSphera/spark#26): the room's creator names a member, who can then change the room.

test.describe("Room co-owners", () => {
  test("the creator makes a member a co-owner from the room's settings, who can then change the room", async ({ page, rooms, session, members }) => {
    const ada = await members.signIn("Ada");
    const adaName = ada.session.user.name;
    await ada.page.getByRole("link", { name: "Settings for this room" }).click();
    await expect(ada.page.getByRole("textbox", { name: "Room name" })).toHaveCount(0);
    await expect(ada.page.getByRole("heading", { level: 2, name: "Co-stewards" })).toBeVisible();

    // As the person who made this test's rooms.
    await signInAs(page, session);
    await page.goto(`/rooms/${rooms.general.id}`);
    await new Member(page, session).connected();
    await page.getByRole("link", { name: "Settings for this room" }).click();
    const coOwner = page.getByRole("switch", { name: `Make ${adaName} a co-steward` });
    await expect(coOwner).not.toBeChecked();
    await coOwner.click();
    await expect(coOwner).toBeChecked();

    await ada.page.reload();
    const roomName = ada.page.getByRole("textbox", { name: "Room name" });
    await expect(roomName).toHaveValue("general");
    await roomName.fill("co-led");
    await ada.page.getByRole("button", { name: "Save" }).click();
    await expect(ada.page.getByRole("heading", { level: 1, name: "co-led", exact: true })).toBeVisible();
  });
});
