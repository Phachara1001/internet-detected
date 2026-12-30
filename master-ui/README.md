# Master & Judge UI (`/master-ui`)

เว็บแดชบอร์ดสำหรับผู้จัดและกรรมการ พัฒนาด้วย **Vue 3 + Vite + Tailwind CSS + Lucide Icons + Socket.io Client**

## ฟีเจอร์หลัก
- **First-Time Setup & Roster Lock (`SetupWizard.vue`):** เลือก Network Adapter สำหรับ Competition Network, ผูก Local DNS, ตั้งชื่อเครื่อง (`custom_name`) จาก Auto-Discovery Staging และกดล็อกรายชื่อเริ่มการแข่งขัน
- **Judge Dashboard Grid (`DashboardGrid.vue`, `MachineCard.vue`):** แสดงเฉพาะเครื่อง `REGISTERED`, แยกสถานะ `ONLINE` / `DROPPED` (นับเวลาหายไป + Warning Toast) / `DISCONNECTED` (กะพริบสีแดง + เสียงแจ้งเตือนจนกว่ากรรมการจะกด Acknowledge)
- **Unregistered Panel (`UnregisteredPanel.vue`):** แถบแยกเครื่องนอกระบบที่เข้ามาหลัง Roster Lock พร้อมปุ่ม `Approve`, `Ignore`, `Block`
- **Machine Inspector Modal (`MachineInspectorModal.vue`):**
  - Live Screen (เปิด/ปิด 1–2 FPS) & Active Window Timeline
  - Traffic Inspector (แสดง Domain ที่แปลงจาก Local DNS + Filter กรองขนาด เช่น `> 500 KB`)
  - Git Activity Log (แยกสี Local vs Remote + Full CLI)
  - DNS / URLs Log และ Connection & Alerts Log
- **Global DNS Modal (`GlobalDnsModal.vue`):** ดูสถานะ Local DNS Server และ Query แบบ Real-time ทั้งวง LAN

## คำสั่ง

```powershell
# พัฒนา (dev server พร้อม proxy ไป localhost:3000)
npm run dev

# Build เป็น Static ไปที่ master-ui/dist เพื่อให้ master-server เสิร์ฟ
npm run build
```
