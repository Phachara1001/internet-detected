==========================================================
 LAN Coding Contest Monitor — วิธีใช้งานไฟล์ .exe (Windows)
==========================================================

1) เครื่องผู้จัด / กรรมการ (Master Server)
----------------------------------------------------------
- คัดลอกไฟล์ `ContestMaster.exe` ไปวางไว้ในโฟลเดอร์ที่ต้องการ (ฐานข้อมูล SQLite จะถูกสร้างที่ `./data/contest.db` ข้างไฟล์ .exe)
- แนะนำให้คลิกขวา → Run as Administrator เพื่อให้เปิด Local DNS พอร์ต 53 ได้
- เมื่อเปิดโปรแกรม ระบบจะเด้งหน้า Dashboard อัตโนมัติที่ http://localhost:3000
  (กรรมการเครื่องอื่นในวง LAN เข้าดูพร้อมกันได้ที่ http://<MASTER_IP>:3000)
- ตัวเลือก CLI เสริม:
  - `ContestMaster.exe --app`         เปิดหน้าต่าง Edge App Window (ไม่มีแถบ URL)
  - `ContestMaster.exe --no-browser`  ไม่เปิดเบราว์เซอร์อัตโนมัติ
  - `ContestMaster.exe --port 3000`   เปลี่ยนพอร์ต HTTP
  - `ContestMaster.exe --dns-port 53` เปลี่ยนพอร์ต Local DNS

2) เครื่องเข้าแข่งขัน (ContestAgent)
----------------------------------------------------------
คัดลอกไฟล์ต่อไปนี้ไปไว้ในโฟลเดอร์เดียวกันบนเครื่องแข่ง:
- ContestAgent.exe
- install-agent-service.ps1
- uninstall-agent-service.ps1

เปิด PowerShell (Run as Administrator) แล้วรัน:
- โหมด Windows Service (Auto-Discovery หา Master เองในวง LAN):
  .\install-agent-service.ps1

- โหมดระบุ IP ของ Master โดยตรง:
  .\install-agent-service.ps1 -MasterUrl "ws://192.168.1.10:3000/ws/agent"

- โหมด InteractiveTask (แนะนำหากต้องการให้แคปภาพหน้าจอ & Active Window ได้เต็มรูปแบบบน Windows 10/11):
  .\install-agent-service.ps1 -MasterUrl "ws://192.168.1.10:3000/ws/agent" -Mode InteractiveTask

- ถอนการติดตั้ง Agent หลังจบการแข่งขัน:
  .\uninstall-agent-service.ps1
