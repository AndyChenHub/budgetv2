import { expect, test } from "@playwright/test";
import { BudgetAppPage } from "./pages/BudgetAppPage";

test.describe("Guided setup recurring bills composer E2E", () => {
  test("supports adding repeat same-name bills (ClassPass), clear inline feedback, edit mode without presets, consistent scope order, and preset-only skip", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.gotoSettings();

    await page.getByRole("button", { name: /guided setup/i }).click();
    await expect(
      page.getByRole("heading", { name: /monthly income/i }).or(page.getByText("Monthly income").first()),
    ).toBeVisible();
    await expect(page.getByText("Counts under")).toBeVisible();

    // Advance cleanly from Step 1 (Income) to Step 2 (Fixed monthly bills).
    await page.getByRole("tab", { name: /step 2: bills/i }).click();
    await expect(page.getByText("Fixed monthly bills")).toBeVisible();
    await expect(page.getByText("Who pays")).toBeVisible();

    // Tapping Add bill empty keeps the user on Step 2 and reveals inline guidance + Clear option when filled partially.
    await page.getByRole("button", { name: /add (another )?monthly bill/i }).click();
    await expect(
      page.getByText(/enter a bill name and monthly amount/i),
    ).toBeVisible();
    await expect(page.getByText("Fixed monthly bills")).toBeVisible();

    // Verify Annie appears to the left of Together (consistent with Steps 1 and 3).
    const annieTab = page.getByRole("tab", { name: "Annie" });
    const togetherTab = page.getByRole("tab", { name: "Together" });
    const annieBox = await annieTab.boundingBox();
    const togetherBox = await togetherTab.boundingBox();
    expect(annieBox).not.toBeNull();
    expect(togetherBox).not.toBeNull();
    expect(annieBox!.x).toBeLessThan(togetherBox!.x);

    // Switch scope to Annie and add ClassPass ($89/mo) — stays on Step 2 ready for the next bill.
    await annieTab.click();
    await page.getByLabel("Fixed monthly bill name").fill("ClassPass");
    await page.getByLabel(/fixed monthly bill amount/i).fill("89");
    await page.getByRole("button", { name: /add (another )?monthly bill/i }).click();
    await expect(page.getByText("Saved ClassPass.")).toBeVisible();
    await expect(page.getByText("Fixed monthly bills")).toBeVisible();

    // Add a second identical ClassPass ($89/mo) under the same scope — allowed freely with repeat notice & #1/#2 markers.
    await page.getByLabel("Fixed monthly bill name").fill("ClassPass");
    await page.getByLabel(/fixed monthly bill amount/i).fill("89");
    await page.getByRole("button", { name: /add another monthly bill/i }).click();
    await expect(page.getByText("Saved another ClassPass.")).toBeVisible();
    await expect(page.getByText(/Annie · #1/)).toBeVisible();
    await expect(page.getByText(/Annie · #2/)).toBeVisible();

    // Enter edit mode on ClassPass #1: header appears, quick-fill presets hide, and save updates cleanly.
    await page.getByRole("button", { name: /edit ClassPass.*#1/i }).click();
    await expect(page.getByText("Editing ClassPass")).toBeVisible();
    await expect(page.getByRole("button", { name: "Use Internet preset" })).toHaveCount(0);
    await page.getByLabel(/fixed monthly bill amount/i).fill("95");
    await page.getByRole("button", { name: "Save bill changes" }).click();
    await expect(page.getByText("Updated ClassPass.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Use Internet preset" })).toBeVisible();

    // Partial manual draft shows inline error with one-tap Clear draft button.
    await page.getByLabel("Fixed monthly bill name").fill("Parking");
    await page.getByRole("button", { name: /add another monthly bill/i }).click();
    await expect(page.getByText("Enter a monthly amount for Parking.")).toBeVisible();
    await page.getByRole("button", { name: "Clear bill draft" }).click();
    await expect(page.getByLabel("Fixed monthly bill name")).toHaveValue("");

    // Tapping a quick-fill preset without entering an amount does NOT block moving forward to Budgets.
    await page.getByRole("button", { name: "Use Internet preset" }).click();
    await expect(page.getByLabel("Fixed monthly bill name")).toHaveValue("Internet");
    await page.getByRole("button", { name: "Next: Budgets" }).click();
    await expect(page.getByText("Monthly budgets")).toBeVisible();

    app.assertNoRuntimeErrors();
  });
});
