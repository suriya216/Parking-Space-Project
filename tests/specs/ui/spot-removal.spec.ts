/**
 * Removing a listing that a driver has booked.
 *
 * Owner lists a spot → driver finds it and books it (online or cash) →
 * owner sees the booking → the owner or an admin removes the listing →
 * the driver's app drops the spot, cancels the booking, shows a banner
 * across the top, and can book somewhere else.
 *
 * Owner/admin and driver are separate browser contexts, so the driver's
 * app is live while the removal happens and has to notice on its own.
 */

import type { Page } from "@playwright/test";

import { spotDraft } from "@fixtures/data.fixture";
import { USERS, expect, injectSession, newAccount, test } from "@fixtures/index";
import { AdminDashboardPage } from "@pages/AdminDashboardPage";
import { OwnerDashboardPage } from "@pages/OwnerDashboardPage";
import { TID } from "@shared/testids";

type Payment = "online" | "cash";
type Remover = "owner" | "admin";

const CASES: ReadonlyArray<{ pay: Payment; remover: Remover }> = [
  { pay: "online", remover: "owner" },
  { pay: "cash", remover: "admin" },
];

for (const { pay, remover } of CASES) {
  test(`driver booking (${pay}) is cancelled and announced when the ${remover} removes the spot`, async ({
    page,
    browser,
    api,
    driverHome,
    spotDetail,
    bookings,
  }) => {
    test.setTimeout(180_000);

    /* A second, isolated browser for the owner/admin side. */
    const viewport = page.viewportSize() ?? { width: 1440, height: 900 };
    const staffContext = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
      viewport,
      serviceWorkers: "block",
    });
    const staff: Page = await staffContext.newPage();
    const ownerDash = new OwnerDashboardPage(staff);

    try {
      /* ── Owner dashboard: create the spot and submit it ── */
      const owner = await api.registerOrThrow(newAccount("owner"));
      await injectSession(staff, owner);
      await ownerDash.waitForLoaded();
      await ownerDash.showListings();

      const draft = spotDraft();
      await ownerDash.createSpot(draft);
      await expect(ownerDash.el.listingByName(draft.name)).toBeVisible({ timeout: 20_000 });

      const spot = (await api.spots()).data.spots.find((s) => s.name === draft.name);
      expect(spot, "the new spot is publicly listed").toBeDefined();

      /* ── Driver dashboard: spot is displayed, book it, pay ── */
      const driver = await api.registerOrThrow(newAccount("driver"));
      await page.clock.install();
      await injectSession(page, driver);
      await driverHome.waitForLoaded();

      await driverHome.el.spotCardById(spot!.id).scrollIntoViewIfNeeded();
      await expect(driverHome.el.spotCardById(spot!.id)).toBeVisible();
      await driverHome.el.spotCardById(spot!.id).click();
      await spotDetail.waitForLoaded();
      await expect(spotDetail.el.name).toContainText(draft.name);

      await spotDetail.setHours(2);
      await spotDetail.startBooking();
      if (pay === "online") await spotDetail.payOnline();
      else await spotDetail.payCash();
      await spotDetail.confirmSheet.submit.click();
      await spotDetail.confirmed.screen.waitFor({ state: "visible" });
      const ref = ((await spotDetail.confirmed.reference.textContent()) ?? "").trim();
      expect(ref).not.toBe("");
      await spotDetail.finishConfirmation();

      /* ── Owner dashboard: the booking is there ── */
      const ownerSeen = await api.bookings(owner.token);
      expect(ownerSeen.data.bookings.some((b) => b.ref === ref && b.status === "active")).toBe(true);
      await staff.reload({ waitUntil: "domcontentloaded" });
      await ownerDash.waitForLoaded();
      await expect(ownerDash.el.statByLabel("Bookings")).toContainText("1", { timeout: 20_000 });

      /* ── Owner or admin removes the spot ── */
      if (remover === "owner") {
        await ownerDash.showListings();
        await ownerDash.deleteListingByName(draft.name);
      } else {
        const admin = await api.loginOrThrow(USERS.admin.email, USERS.admin.password);
        await injectSession(staff, admin);
        const adminDash = new AdminDashboardPage(staff);
        await adminDash.waitForLoaded();
        await adminDash.showSpots();
        await adminDash.deleteSpotByName(draft.name);
      }
      expect((await api.spots()).data.spots.some((s) => s.id === spot!.id)).toBe(false);

      /* ── Driver dashboard: removal is noticed on the next refresh ── */
      await page.clock.fastForward(31_000);

      const banner = bookings.el.removedBanner;
      await expect(banner).toBeVisible();
      await expect(banner).toContainText(draft.name);
      await expect(banner).toContainText(ref);
      await expect(driverHome.el.spotCardById(spot!.id)).toHaveCount(0);

      await bookings.openFromTab();
      expect(await bookings.statusOf(ref)).toMatch(/cancel/i);
      await expect(bookings.el.cardByRef(ref).getByTestId(TID.bookingCancel)).toHaveCount(0);

      /* Acknowledged once: it does not come back after a reload. */
      await bookings.el.removedDismiss.click();
      await expect(banner).toHaveCount(0);
      await page.reload({ waitUntil: "domcontentloaded" });
      await driverHome.waitForLoaded();
      await expect(banner).toHaveCount(0);

      /* ── ...and the driver can book a different spot ── */
      await driverHome.openSpotAt(0);
      await spotDetail.waitForLoaded();
      const otherRef = await spotDetail.bookFor(1);
      expect(otherRef).not.toBe(ref);
      await spotDetail.finishConfirmation();
      await bookings.openFromTab();
      expect(await bookings.statusOf(otherRef)).toMatch(/active/i);
    } finally {
      await staffContext.close();
    }
  });
}
