# Build & Deployment Scripts (`/scripts`)

สคริปต์สำหรับคอมไพล์ **`ContestMaster.exe`** และ **`ContestAgent.exe`** รวมถึงสคริปต์ติดตั้ง/ถอนการติดตั้ง Agent บนเครื่องแข่ง

- [build-all.ps1](file:///d:/Kmutnb/ฝึกสอน/เทอม%202/แข่ง/scripts/build-all.ps1) — Build ทั้งสองโปรแกรมพร้อมคัดลอกสคริปต์ติดตั้งไปที่ `/dist`
- [build-master.js](file:///d:/Kmutnb/ฝึกสอน/เทอม%202/แข่ง/scripts/build-master.js) — Bundle `master-server` + `better_sqlite3.node` + `master-ui/dist` เป็น `dist/ContestMaster.exe` (Node 22 SEA)
- [build-agent.ps1](file:///d:/Kmutnb/ฝึกสอน/เทอม%202/แข่ง/scripts/build-agent.ps1) — Compile Go Agent เป็น `dist/ContestAgent.exe`
- [install-agent-service.ps1](file:///d:/Kmutnb/ฝึกสอน/เทอม%202/แข่ง/scripts/install-agent-service.ps1) — ติดตั้ง Agent บนเครื่องแข่ง (รองรับ `-Mode Service` และ `-Mode InteractiveTask`)
- [uninstall-agent-service.ps1](file:///d:/Kmutnb/ฝึกสอน/เทอม%202/แข่ง/scripts/uninstall-agent-service.ps1) — ถอนการติดตั้ง Agent และลบ Firewall rule
