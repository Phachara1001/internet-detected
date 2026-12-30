# ContestAgent (`/agent`)

โปรแกรม Agent ขนาดเล็กพัฒนาด้วย **Go (Golang)** สำหรับติดตั้งบนเครื่องแข่ง (รันได้ทั้งแบบ Interactive CLI และ Windows Background Service สิทธิ์ Administrator/SYSTEM)

## ความสามารถหลัก
- **Auto-Discovery:** ค้นหา `ContestMaster` ในวง LAN อัตโนมัติผ่าน UDP Broadcast (`CONTEST_MASTER_DISCOVER` พอร์ต `3001`) หรือกำหนดตรงผ่าน `agent-config.json` / flag `-master`
- **Identity:** ดึง `mac_address`, `machine_uuid` (Windows `MachineGuid`), `hostname`, `ip_address`
- **Heartbeat & Graceful Disconnect:** ส่ง Heartbeat พร้อม Active Window Title และส่ง `disconnect_event` ก่อนปิด Service
- **Offline Buffer:** เก็บเหตุการณ์ (`traffic`, `git_activity`, `network_alert`, `disconnect_event`) ลงไฟล์ JSONL ชั่วคราวเมื่อเน็ตหลุด แล้ว Sync ส่งขึ้น Master อัตโนมัติเมื่อกลับมาออนไลน์
- **Network Whitelist Enforcement:** ตรวจสอบ Network Adapter และ Default Gateway ทุก 5 วินาที หากพบ Adapter ใหม่ (USB Tethering, Hotspot, Wi-Fi สลับวง) หรือ Gateway เปลี่ยน จะส่ง `network_alert` (`CRITICAL`) หรือ `disconnect_event` (`LAN_UNPLUGGED` / `WIFI_DISABLED`) ทันที
- **Git CLI Activity Monitor:** ตรวจจับ `git.exe`, `git-remote-https.exe`, `git-remote-http.exe`, `ssh.exe`, `scp.exe` พร้อม Full Command-line Arguments และ Repo URL แยก Local/Remote
- **Per-Process Traffic Monitor:** ตรวจจับการเชื่อมต่อ TCP4 ขาออกพร้อมชื่อ Process และปริมาณ Download/Upload (ใช้ Windows `iphlpapi.dll` Per-Connection EStats เมื่อมีสิทธิ์ Administrator และ fallback เป็น `gopsutil` IOCounters delta เมื่อไม่มีสิทธิ์)
- **Screen Capture & Live View:** แคปหน้าจอ JPEG บีบอัดทุก 6 วินาที และเร่งเป็น 1–2 FPS อัตโนมัติเมื่อกรรมการเปิดโหมด Live View

## CLI Flags
```text
-master ws://<MASTER_IP>:3000/ws/agent   กำหนด URL ของ Master โดยตรง (ข้าม UDP discovery)
-config agent-config.json                เส้นทางไฟล์ตั้งค่า JSON
-buffer offline_buffer.jsonl             เส้นทางไฟล์ Offline Buffer
-discovery-port 3001                     UDP port สำหรับ auto-discovery
-no-screenshot                           ปิดการแคปภาพหน้าจอ (สำหรับทดสอบแบบ headless)
```

## การทดสอบ (Phase 3)
```powershell
cd agent
go test -v ./...
```
