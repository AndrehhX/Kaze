import { expect, test } from "@playwright/test";

test("espera Play antes de descargar el HLS", async ({ page }) => {
  let mediaRequests = 0;
  await page.route("https://test-streams.mux.dev/**", async (route) => {
    mediaRequests++;
    await route.continue();
  });

  await page.goto("/watch/open-cinema/1", { waitUntil: "domcontentloaded" });
  const play = page.getByRole("button", { name: "Reproducir episodio" });
  await expect(play).toBeVisible();
  await expect(play).toHaveText("Reproducir");
  expect(mediaRequests).toBe(0);

  await play.click();
  await expect.poll(() => mediaRequests).toBeGreaterThan(0);
  const video = page.locator("video");
  await expect(video).toBeAttached();
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), {
    timeout: 30_000,
  }).toBeGreaterThan(0);

  await page.getByRole("region", { name: /Video player/ }).press("Shift+N");
  await expect(page).toHaveURL(/\/watch\/open-cinema\/2$/);
  await expect(page.getByRole("region", { name: /Tears of Steel/ })).toBeVisible();
});
