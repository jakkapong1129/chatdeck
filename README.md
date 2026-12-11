<p align="center">
  <img src="branding/icons/128x128@2x.png" width="120" alt="ChatDeck Icon" />
</p>

<h1 align="center">ChatDeck</h1>

**ChatDeck** คือแอปพลิเคชันเดสก์ท็อปแบบ Cross-Platform (**Linux, Windows และ macOS**) ที่รวม **LINE** และ **Facebook Messenger** ไว้ในหน้าต่างแอปเดียวกัน **โดยแยกพื้นที่ทำงาน (Workspace) ออกจากกัน 100%** ไม่ปะปนรายชื่อแชทหรือเซสชันข้อมูล

---

## จุดเด่นของ ChatDeck

* **1 หน้าต่าง แยก 2 โลกชัดเจน (Workspace Switcher Rail):**
  * **แท็บ LINE (`Ctrl/Cmd + 1`):** Native React UI + `LINEJS` Worker + ฐานข้อมูล Local SQLite รองรับ QR Login, ส่งไฟล์, ลากวางไฟล์, สติกเกอร์ และวางรูปภาพจาก Clipboard โดยไม่ต้องใช้ Wine หรือ Chrome Extension
  * **แท็บ Messenger (`Ctrl/Cmd + 2`):** Isolated Chromium Webview (`persist:chatdeck-messenger`) เปิดหน้า `facebook.com/messages` ของแท้ในเซสชันแยกขาด พร้อมซ่อนแถบรกๆ/โฆษณา รองรับการโทรเสียง/วิดีโอคอล และปลอดภัยไม่เสี่ยงโดน Meta บล็อกบัญชี
  * **โหมด Split View (`Ctrl/Cmd + \`):** เปิด **LINE ครึ่งซ้าย** คู่กับ **Messenger ครึ่งขวา** พร้อมกันในหน้าต่างเดียวสำหรับจอใหญ่
* **จัดการไฟล์ไร้รอยต่อ:** ดาวน์โหลดไฟล์จากทั้ง LINE และ Messenger ลงโฟลเดอร์ `Downloads` ของเครื่องโดยตรง พร้อมปุ่มลัดเปิดโฟลเดอร์ `Downloads` (`Ctrl/Cmd + Shift + D`) บนแถบซ้ายมือ
* **ความปลอดภัยระดับ OS Keychain:** เข้ารหัสกุญแจเซสชันในเครื่องผ่าน `electron.safeStorage` (เชื่อมกับ **Linux `libsecret`/KWallet**, **Windows DPAPI** และ **macOS Keychain**)

---

## คำสั่งสำหรับรันพัฒนาและ Build ติดตั้ง

```bash
# 1. ติดตั้ง Dependencies
npm install

# 2. รันโหมดใช้งาน/พัฒนาทันที (Build Engine + UI แล้วเปิดแอป ChatDeck)
npm run dev

# 3. รันชุดทดสอบ Unit Tests และ Smoke Test ตรวจสอบ Multi-View
npm run test:deck
npm run electron:smoke

# 4. สร้างไฟล์ติดตั้งสำหรับ OS ที่รันอยู่ปัจจุบัน
npm run build

# หรือระบุสร้างตาม OS เป้าหมาย:
npm run build:linux   # ได้ไฟล์ .AppImage, .deb, .rpm ในโฟลเดอร์ release-electron/
npm run build:win     # ได้ไฟล์ Setup .exe และ Portable .exe ในโฟลเดอร์ release-electron/
npm run build:mac     # ได้ไฟล์ .dmg และ .zip ในโฟลเดอร์ release-electron/
```

> **สำหรับการ Build ข้ามทั้ง 3 OS พร้อมกัน:** สามารถ Push ขึ้น GitHub แล้วสั่งรัน Workflow `.github/workflows/build-multi-os.yml` เพื่อให้ GitHub Actions คอมไพล์ไฟล์ติดตั้งทั้ง Linux, Windows และ macOS ออกมาให้ดาวน์โหลดพร้อมกันได้เลย

---

## ข้อควรระวังและสัญญาอนุญาต (Disclaimer & License)

* **ChatDeck** เป็นซอฟต์แวร์อิสระ ไม่ได้เป็นผลิตภัณฑ์ทางการของ **LY Corporation (LINE)** หรือ **Meta Platforms, Inc.**
* ฝั่ง LINE Workspace เชื่อมต่อผ่านโปรโตคอล Unofficial (`@evex/linejs`) แนะนำให้ล็อกอินด้วย QR Code เพียงครั้งเดียวและใช้เซสชันเดิมต่อ (หลีกเลี่ยงการล้างข้อมูลเพื่อล็อกอินเข้า-ออกซ้ำๆ ถี่ๆ)
* โค้ดส่วน LINE Engine และ React Chat UI ต่อยอดมาจากโปรเจกต์ [Liney](https://github.com/Cytech-Team/Liney) ภายใต้สัญญาอนุญาต [The Liney License 1.0 (`TLL-1.0`)](./LICENSE) รายละเอียดการดัดแปลงระบุไว้ใน [NOTICE.md](./NOTICE.md)
