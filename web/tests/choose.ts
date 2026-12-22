import { expect, type Locator } from "@playwright/test";

// Exercise the same trigger, floating menu and option dispatch as a pointer user.
export async function chooseOption(control: Locator, value: string) {
  await control.click();
  const list = control.page().getByRole("listbox");
  await expect(list).toBeVisible();
  await list.locator(`[role="option"][data-value="${value}"]`).click();
  await expect(list).toHaveCount(0);
}
