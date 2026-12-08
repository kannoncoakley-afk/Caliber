import { describe, expect, it } from "vitest";
import { deviceName, INSTALL_SNOOZE_DAYS, installOffer, type BrowserFacts } from "@/lib/install";

const UA = {
  chromeWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  edgeWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
  firefoxWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0",
  chromeMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  firefoxMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0",
  safariMac26: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
  safariMac16: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15",
  safariIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  chromeIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1",
  chromeAndroidPhone: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  chromeAndroidTablet: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
};

const NOW = Date.UTC(2026, 11, 8);
const DAY = 86_400_000;
const facts = (over: Partial<BrowserFacts>): BrowserFacts => ({
  userAgent: UA.chromeWindows, maxTouchPoints: 0, standalone: false, canPrompt: false, snoozedAt: null, now: NOW, ...over,
});

describe("installOffer", () => {
  it("offers one-click install when Chrome or Edge has its dialog ready", () => {
    expect(installOffer(facts({ canPrompt: true }))).toBe("prompt");
    expect(installOffer(facts({ userAgent: UA.edgeWindows, canPrompt: true }))).toBe("prompt");
    expect(installOffer(facts({ userAgent: UA.chromeAndroidPhone, canPrompt: true }))).toBe("prompt");
  });

  it("offers nothing on a computer whose browser has no dialog ready (already installed, or Firefox)", () => {
    for (const userAgent of [UA.chromeWindows, UA.edgeWindows, UA.firefoxWindows, UA.chromeMac, UA.firefoxMac]) {
      expect(installOffer(facts({ userAgent }))).toBeNull();
    }
  });

  it("gives the Home Screen steps on iPhone and iPad, in any browser", () => {
    expect(installOffer(facts({ userAgent: UA.safariIphone, maxTouchPoints: 5 }))).toBe("ios");
    expect(installOffer(facts({ userAgent: UA.chromeIphone, maxTouchPoints: 5 }))).toBe("ios");
    // An iPad asks for desktop sites and says it is a Mac, but it has a touch screen.
    expect(installOffer(facts({ userAgent: UA.safariMac26, maxTouchPoints: 5 }))).toBe("ios");
  });

  it("gives the Add to Dock steps in Safari 17 and later on a Mac only", () => {
    expect(installOffer(facts({ userAgent: UA.safariMac26 }))).toBe("mac");
    expect(installOffer(facts({ userAgent: UA.safariMac16 }))).toBeNull();
    expect(installOffer(facts({ userAgent: UA.chromeMac }))).toBeNull();
    expect(installOffer(facts({ userAgent: UA.firefoxMac }))).toBeNull();
  });

  it("offers nothing inside the installed app", () => {
    expect(installOffer(facts({ standalone: true, canPrompt: true }))).toBeNull();
    expect(installOffer(facts({ standalone: true, userAgent: UA.safariIphone, maxTouchPoints: 5 }))).toBeNull();
  });

  it("stays hidden for 30 days after Not now, then offers again", () => {
    expect(INSTALL_SNOOZE_DAYS).toBe(30);
    expect(installOffer(facts({ canPrompt: true, snoozedAt: NOW - 29 * DAY }))).toBeNull();
    expect(installOffer(facts({ canPrompt: true, snoozedAt: NOW - 31 * DAY }))).toBe("prompt");
    expect(installOffer(facts({ userAgent: UA.safariIphone, maxTouchPoints: 5, snoozedAt: NOW - DAY }))).toBeNull();
  });
});

describe("deviceName", () => {
  it("names the device the way people do", () => {
    expect(deviceName(UA.chromeWindows, 0)).toBe("computer");
    expect(deviceName(UA.safariMac26, 0)).toBe("computer");
    expect(deviceName(UA.safariIphone, 5)).toBe("iPhone");
    expect(deviceName(UA.safariMac26, 5)).toBe("iPad");
    expect(deviceName(UA.chromeAndroidPhone, 5)).toBe("phone");
    expect(deviceName(UA.chromeAndroidTablet, 5)).toBe("tablet");
  });
});
