# LAN Coding Contest Monitor

ระบบควบคุมและตรวจสอบความโปร่งใสในการแข่งขันเขียนโค้ดภายในวง LAN (ใช้งานบน Windows) แยก Build ออกเป็น **2 โปรแกรม (.exe)** อย่างชัดเจน:

1. **`dist/ContestMaster.exe`** (รันบนเครื่องผู้จัด): รวม Central Server (`master-server`) + Native SQLite (`better-sqlite3`) + Local DNS Logger + Web Dashboard (`master-ui/dist`) ไว้ในไฟล์เดียว เปิดโปรแกรมแล้วเด้งหน้า Dashboard อัตโนมัติ (กรรมการเครื่องอื่นเข้าดูพร้อมกันได้ที่ `http://<MASTER_IP>:3000`)
2. **`dist/ContestAgent.exe`** (ฝังบนเครื่องแข่ง): โปรแกรม Go ขนาดเล็ก รันเงียบ ๆ เป็น Background Service (หรือ `InteractiveTask` เพื่อแคปหน้าจอเต็มรูปแบบ)

## โครงสร้าง Monorepo

```text
/
├── master-server/   # Node.js + Express + Socket.io + WebSocket (/ws/agent) + SQLite + Local DNS
├── master-ui/       # Vue 3 + Vite + Tailwind CSS + Lucide Icons
├── agent/           # Go (ContestAgent.exe)
├── scripts/         # Build scripts & Windows Service installer/uninstaller
├── dist/            # ไฟล์ .exe และสคริปต์พร้อมใช้งานจริง
└── package.json
```

## คำสั่ง Build & ทดสอบ

```powershell
# Build ทั้ง ContestMaster.exe และ ContestAgent.exe ไปที่ dist/
npm run build:all

# Build แยกทีละตัว
npm run build:master
npm run build:agent

# รันชุดทดสอบ
npm run test:master
node master-server/tests/phase2-ui-serving.test.js
node master-server/tests/phase4-exe-e2e.test.js
```

## การติดตั้งใช้งานจริง
ดูรายละเอียดครบถ้วนได้ที่ [DEPLOY-README.txt](file:///d:/Kmutnb/ฝึกสอน/เทอม%202/แข่ง/scripts/DEPLOY-README.txt) และ [scripts/README.md](file:///d:/Kmutnb/ฝึกสอน/เทอม%202/แข่ง/scripts/README.md)
