import { expect, test } from "@playwright/test";
import { BudgetAppPage } from "./pages/BudgetAppPage";

test.describe("Categories (colours, icons, reorder) & additional income E2E", () => {
  test("creates a styled category, restyles defaults & Uncategorised, rejects reserved Income, and reorders categories reflected on Home", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.gotoSettings();

    await page.getByRole("button", { name: /^categories/i }).click();
    await expect(page.getByLabel("New category name")).toBeVisible();

    // Reserved "Income" category name is rejected clearly.
    await page.getByLabel("New category name").fill("Income");
    await page.getByRole("button", { name: "Add category" }).click();
    await expect(
      page.getByText(/income is reserved for logged income entries/i),
    ).toBeVisible();

    // Open inline style picker and create "Pets" with Pine + Pets icon.
    await page
      .getByRole("button", { name: "Choose new category colour and icon" })
      .click();
    await page.getByRole("radio", { name: "Pine colour" }).click();
    await page.getByRole("radio", { name: "Pets icon" }).click();
    await page.getByLabel("New category name").fill("Pets");
    await page.getByRole("button", { name: "Add category" }).click();
    await expect(page.getByText("Added Pets.")).toBeVisible();

    await page
      .getByRole("button", { name: "Customise Pets colour and icon" })
      .click();
    await expect(
      page.getByRole("radio", { name: "Pine colour" }),
    ).toBeChecked();
    await expect(page.getByRole("radio", { name: "Pets icon" })).toBeChecked();
    await page.getByRole("button", { name: "Cancel category edit" }).click();

    // Restyle built-in Groceries category (Purple + Trolley).
    await page
      .getByRole("button", { name: "Customise Groceries colour and icon" })
      .click();
    await page.getByRole("radio", { name: "Purple colour" }).click();
    await page.getByRole("radio", { name: "Trolley icon" }).click();
    await page.getByRole("button", { name: "Save category changes" }).click();
    await expect(page.getByText("Updated Groceries style.")).toBeVisible();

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

    // Reorder mode: move Groceries above Shopping (position 0 -> Groceries, Uncategorised pinned last).
    await page.getByRole("button", { name: "Reorder categories" }).click();
    await expect(page.getByText("Pinned last")).toBeVisible();
    await page.getByRole("button", { name: "Move Groceries up" }).click();
    await page
      .getByRole("button", { name: "Finish reordering categories" })
      .click();

    // Close Settings modal sheet and navigate to Home; confirm Groceries now sits above Shopping.
    await page.getByRole("button", { name: /^done$/i }).click();
    await page.getByRole("tab", { name: /home|transactions/i }).click();
    const groceriesRow = page.getByRole("button", { name: /^Groceries:/i });
    const shoppingRow = page.getByRole("button", { name: /^Shopping:/i });
    await expect(groceriesRow).toBeVisible();
    await expect(shoppingRow).toBeVisible();
    const gBox = await groceriesRow.boundingBox();
    const sBox = await shoppingRow.boundingBox();
    expect(gBox!.y).toBeLessThan(sBox!.y);

    app.assertNoRuntimeErrors();
  });

  test("logs one-off rental income via Quick Add and opens Income & bills on the Income tab from cashflow strip", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.dismissTriageIfVisible();
    await app.dismissWalletPromptIfVisible();

    await page.getByRole("button", { name: "Add transaction" }).click();
    await page.getByRole("radio", { name: "Income" }).click();
    // Category picker is hidden for Income entries.
    await expect(
      page.getByRole("radiogroup", { name: "Transaction category" }),
    ).toHaveCount(0);

    await page.getByLabel("Amount").fill("650.00");
    await page.getByLabel("Transaction description").fill("Rental income");
    await page.getByRole("button", { name: "Log Income" }).click();

    // Recent transactions shows +$650.00 Rental income; no "Income:" expense category row is created.
    await expect(page.getByText("Rental income").first()).toBeVisible();
    await expect(page.getByText("+$650.00").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Income:/i })).toHaveCount(
      0,
    );

    // Tapping the cashflow strip deep-links directly into Settings → Income & bills on the Income tab.
    await page
      .getByRole("button", {
        name: /manage recurring monthly income and expenses in settings/i,
      })
      .click();
    await expect(
      page.getByRole("button", { name: "Add recurring monthly income" }),
    ).toBeVisible();

    // Opening Add monthly income shows the Rental income quick-fill preset.
    await page
      .getByRole("button", { name: "Add recurring monthly income" })
      .click();
    await page.getByRole("button", { name: "Use Rental income preset" }).click();
    await expect(page.getByLabel("Recurring item name")).toHaveValue(
      "Rental income",
    );

    app.assertNoRuntimeErrors();
  });
});
