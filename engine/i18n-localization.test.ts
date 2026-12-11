import { describe, expect, test } from "bun:test";
import { translateText } from "../src/lib/i18n";

describe("UI translations", () => {
  test("keeps Thai text in Thai mode", () => {
    expect(translateText("th", "เริ่มแชตใหม่")).toBe("เริ่มแชตใหม่");
  });

  test("translates common chat navigation labels", () => {
    expect(translateText("en", "เพื่อน")).toBe("Friends");
    expect(translateText("en", "รายการโปรด")).toBe("Favorites");
  });

  test("interpolates values after translation", () => {
    expect(translateText("en", "แสดงกลุ่มเก่า ({{count}})", { count: 12 })).toBe("Show archived groups (12)");
  });

  test("preserves user-provided text without a translation entry", () => {
    const userText = "ชื่อเพื่อนที่ผู้ใช้ตั้งเอง";
    expect(translateText("en", userText)).toBe(userText);
  });

  test("translates ChatDeck branding labels in English and Traditional Chinese", () => {
    expect(translateText("en", "เกี่ยวกับ ChatDeck")).toBe("About ChatDeck");
    expect(translateText("zh-TW", "เกี่ยวกับ ChatDeck")).toBe("關於 ChatDeck");
    expect(translateText("en", "ChatDeck {{version}} เป็นเวอร์ชันล่าสุด", { version: "0.1.5" })).toBe("ChatDeck 0.1.5 is up to date");
    expect(translateText("zh-TW", "ChatDeck {{version}} เป็นเวอร์ชันล่าสุด", { version: "0.1.5" })).toBe("ChatDeck 0.1.5 已是最新版本");
  });
});
