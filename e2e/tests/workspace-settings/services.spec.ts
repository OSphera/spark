import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import { signInAsAdministrator, useOwnAddress } from "../../fixtures";
import { join } from "./fixtures";

// Spark: the community's services, which an administrator lists in Custom styles and the rail's
// Services button lists for every member.

/** The rail's Services button. */
const servicesOf = (page: Page) => page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Services", exact: true });

test.describe("Services", () => {
  test("the administrator adds a ready and a coming-soon service, which a member opens from Services below Activity, then takes them away", async ({ page, browser, baseURL }) => {
    await useOwnAddress(page);
    await page.goto("/account/edit");
    await signInAsAdministrator(page);
    await page.getByRole("link", { name: "Membership" }).click();
    const member = await join(browser, baseURL!, await page.getByRole("textbox", { name: "Share to invite more people" }).inputValue(), "Grace Hopper");

    await page.getByRole("navigation", { name: "Community settings" }).getByRole("link", { name: "Custom styles" }).click();
    const section = page.getByRole("region", { name: "Services" });
    await expect(section).toContainText("Every signed-in member can see this list");
    const add = section.getByRole("button", { name: "Add a service" });
    const save = section.getByRole("button", { name: "Save changes" });
    const removes = section.getByRole("button", { name: /^Remove / });
    await expect(add).toBeEnabled();
    // A server kept from an earlier run may have some still.
    while ((await removes.count()) > 0) await removes.first().click();
    await save.click();
    await expect(page.getByRole("alert")).toHaveText("Changes saved.");
    await expect(servicesOf(member)).toHaveCount(0);

    await add.click();
    await section.getByLabel("Name", { exact: true }).nth(0).fill("Calendar");
    await section.getByLabel("Address", { exact: true }).nth(0).fill("https://calendar.example.com");
    await add.click();
    await section.getByLabel("Name", { exact: true }).nth(1).fill("Wiki");
    await section.getByLabel("Status", { exact: true }).nth(1).selectOption("soon");
    await save.click();
    await expect(page.getByRole("alert")).toHaveText("Changes saved.");

    // The member's open page loads them within a few seconds, and Services sits right below Activity.
    const services = servicesOf(member);
    await expect(services).toBeVisible({ timeout: 15_000 });
    const rail = member.getByRole("navigation", { name: "Workspace" });
    const names = await rail.locator("a, button").evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? item.textContent));
    expect(names[names.indexOf("Activity") + 1]).toBe("Services");

    // The mouse resting on it opens it, and the click keeps it open.
    await services.click();
    const menu = member.getByRole("dialog", { name: "Services" });
    const calendar = menu.getByRole("link", { name: "Calendar" });
    await expect(calendar).toHaveAttribute("href", "https://calendar.example.com/");
    await expect(calendar).toHaveAttribute("target", "_blank");
    await expect(calendar).toHaveAttribute("rel", "noopener noreferrer");
    const wiki = menu.getByRole("link", { name: "Wiki, coming soon" });
    await expect(wiki).toHaveAttribute("aria-disabled", "true");
    await expect(wiki).not.toHaveAttribute("href");
    await expect(menu.getByRole("link", { name: "Help build these" })).toHaveCount(0);
    await member.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(services).toBeFocused();

    // Taken away, the member's rail is as it was.
    while ((await removes.count()) > 0) await removes.first().click();
    await save.click();
    await expect(page.getByRole("alert")).toHaveText("Changes saved.");
    await expect(services).toHaveCount(0, { timeout: 15_000 });
  });
});
