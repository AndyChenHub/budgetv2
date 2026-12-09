import { expect, test } from "@playwright/test";
import { BudgetAppPage } from "./pages/BudgetAppPage";

test.describe("Custom category colours and icons E2E", () => {
  test("creates a new category with a chosen colour and icon, restyles a default category, and customises Uncategorised without rename/delete", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.gotoSettings();

    await page.getByRole("button", { name: /^categories/i }).click();
    await expect(page.getByLabel("New category name")).toBeVisible();

    // Open inline style picker for new category and verify swatches + extra icons appear.
    await page
      .getByRole("button", { name: "Choose new category colour and icon" })
      .click();
    const emeraldSwatch = page.getByRole("radio", { name: "Emerald colour" });
    const petsIcon = page.getByRole("radio", { name: "Pets icon" });
    await expect(emeraldSwatch).toBeVisible();
    await expect(petsIcon).toBeVisible();
    await emeraldSwatch.click();
    await petsIcon.click();

    await page.getByLabel("New category name").fill("Pets");
    await page.getByRole("button", { name: "Add category" }).click();
    await expect(page.getByText("Added Pets.")).toBeVisible();

    // Reopen Pets style editor and confirm Emerald + Pets persisted.
    await page
      .getByRole("button", { name: "Customise Pets colour and icon" })
      .click();
    await expect(
      page.getByRole("radio", { name: "Emerald colour" }),
    ).toBeChecked();
    await expect(page.getByRole("radio", { name: "Pets icon" })).toBeChecked();
    await page.getByRole("button", { name: "Cancel category edit" }).click();

    // Restyle built-in Groceries category (colour + icon only, keeping name).
    await page
      .getByRole("button", { name: "Customise Groceries colour and icon" })
      .click();
    await page.getByRole("radio", { name: "Violet colour" }).click();
    await page.getByRole("radio", { name: "Trolley icon" }).click();
    await page.getByRole("button", { name: "Save category changes" }).click();
    await expect(page.getByText("Updated Groceries style.")).toBeVisible();

    await page
      .getByRole("button", { name: "Customise Groceries colour and icon" })
      .click();
    await expect(
      page.getByRole("radio", { name: "Violet colour" }),
    ).toBeChecked();
    await expect(
      page.getByRole("radio", { name: "Trolley icon" }),
    ).toBeChecked();
    await page.getByRole("button", { name: "Cancel category edit" }).click();

    // Customise protected Uncategorised style (must remain non-renameable & non-deletable).
    await expect(
      page.getByRole("button", { name: "Delete Uncategorised" }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Edit Uncategorised colour and icon" })
      .click();
    await expect(page.getByLabel("Rename Uncategorised")).toHaveCount(0);
    await page.getByRole("radio", { name: "Brown colour" }).click();
    await page.getByRole("radio", { name: "Bills icon" }).click();
    await page.getByRole("button", { name: "Save category changes" }).click();
    await expect(page.getByText("Updated Uncategorised style.")).toBeVisible();

    await page
      .getByRole("button", { name: "Edit Uncategorised colour and icon" })
      .click();
    await expect(
      page.getByRole("radio", { name: "Brown colour" }),
    ).toBeChecked();
    await expect(page.getByRole("radio", { name: "Bills icon" })).toBeChecked();

    app.assertNoRuntimeErrors();
  });
});
