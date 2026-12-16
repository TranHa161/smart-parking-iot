# Phân công sửa lỗi: Backend, Frontend, Firmware

Ngày chốt: 10/12/2026. Tài liệu gốc: [review-2026-12-09.md](review-2026-12-09.md). Mã như N1, U15, F3 trỏ về file đó.

## Cách dùng tài liệu này

- Mọi quyết định đã được chốt ở đây: API, sự kiện WebSocket, giao thức UART/MQTT, các con số. **Không cần họp thống nhất thêm.** Ai làm phần nào thì đọc mục **0. Hợp đồng chung** và mục của mình, rồi code theo. Muốn nhờ AI thì đưa cho AI cả hai mục đó.
- Việc được chia thành 5 gói: **BE-A, BE-B, FE-A, FE-B, FW**. Mỗi gói sở hữu một nhóm file riêng nên hầu như không sửa trùng file. Mỗi gói làm trên nhánh riêng, ví dụ `fix/be-a-gate-flow`, và mở PR riêng.
- **Không gói nào phải chờ gói nào.** Bên gọi API viết code theo hợp đồng và phải chạy được khi bên kia chưa xong. Quy tắc cụ thể ở mục 0.6.
- Hai file có hai gói cùng sửa nhưng ở phần khác nhau: `booking_service.py` và `schemas.py`, phân chia ghi rõ trong mục của từng gói. `ConfirmationService` của PrimeNG được khai báo trong `providers` của từng component dùng nó, **không** sửa `app.config.ts`, để FE-A và FE-B không đụng nhau.
- Muốn đổi bất kỳ điều gì trong mục 0 thì phải sửa file này trong cùng PR và báo cả nhóm. Đây là trường hợp duy nhất cần trao đổi.

---

## 0. Hợp đồng chung (nguồn sự thật duy nhất)

### 0.1. Quy ước luồng thẻ (không có cảm biến ở cổng)

Cập nhật ngày 13/12/2026 cho đầu đọc duy nhất. Quy tắc dưới đây thay thế các tiêu chí cấp thẻ và mở cổng cũ ở phần phân công.

1. Khi trang Check-in của bảo vệ kết nối `/ws/staff`, quẹt thẻ rảnh hoặc thẻ mới để vào. Nếu có mã QR thì xác thực và dùng đúng chỗ đặt. Nếu không có QR thì dùng vị trí đã chọn hoặc tìm chỗ trống cho khách vãng lai. Thẻ bị khóa, QR sai hoặc hết chỗ đều nhận `DENY`.
2. **Lần 1 (IN)** tạo phiên hoặc dùng phiên `AUTHORIZED` đã cấp thủ công. Lưu `PARKING`, `time_in`, thẻ `IN_USE` và nhật ký `ENTRY` trong cùng transaction. Sau commit gửi `OPEN_GATE`.
3. **Lần 2 (OUT)** quẹt lại cùng UID, kể cả khi đã rời trang Check-in. Lưu `time_out`, chốt phí, ghi `EXIT_REQUESTED` và `VEHICLE_EXITED`, trả thẻ về `ACTIVE` và gửi `OPEN_GATE`. Vị trí có xe theo cảm biến vẫn là `OCCUPIED`. Phiên đã có giờ ra và còn chờ thu tiền mang trạng thái `PAYMENT_PENDING` / `UNPAID`. Xem phí trên web.
4. **Thu tiền** theo mã phiên, ghi `paid_at`, chuyển `EXITED` / `PAID`. Giữ nguyên giờ ra và trạng thái thẻ hiện tại, không mở lại cổng. Phiên cũ chưa có giờ ra vẫn được đóng và mở cổng khi xác nhận thanh toán.
5. Khi đang mở Check-in, lần quẹt tiếp theo của thẻ rảnh bắt đầu lượt mới. Ngoài Check-in, thẻ rảnh vừa thanh toán có thể mở lại cổng ra trong 3 phút, tối đa 3 lần. Ngoài trường hợp này, cần cấp thẻ trước để vào nếu không có trạm Check-in kết nối.

### 0.2. Giao thức giữa server và mạch

Topic MQTT giữ nguyên. ESP32 chỉ chuyển nguyên văn từng dòng text, mỗi dòng kết thúc bằng `\n` và dài tối đa 63 ký tự.

**Mạch → server** (topic `parking/gate/up`):

| Bản tin | Ý nghĩa |
|---|---|
| `BOOT` | STM32 vừa khởi động |
| `SLOTS:s1,…,sN` | Dạng cũ. `si` ∈ {0 trống, 1 giữ chỗ, 2 có xe}, `N = SLOT_COUNT` |
| `SLOTS:s1,…,sN;d1,…,dN` | Dạng mới, kèm khoảng cách đo được (cm, số nguyên). `999` = đo lỗi. **Backend phải đọc được cả hai dạng** |
| `RFID:<UID>` | UID dạng hex chữ hoa, đủ độ dài mà RC522 trả về (8, 14 hoặc 20 ký tự). Firmware cũ gửi 8 ký tự |

Topic `parking/gate/status`: `online` / `offline` (Last Will). Giữ nguyên.

**Server → mạch** (topic `parking/gate/down`):

| Lệnh | Mạch làm gì |
|---|---|
| `OPEN_GATE` | Mở barrier 4 giây. LCD hiện "MOI QUA CONG" |
| `DENY` | LCD hiện "THE KHONG HOP LE / LIEN HE BAO VE", còi kêu 3 tiếng |
| `FEE:<số tiền>` | LCD hiện số tiền phải trả |
| `SCAN_OK` | **Mới.** Thẻ đã được nhận để cấp. Còi bíp ngắn, LCD hiện "DA NHAN THE" khoảng 2 giây |
| `RESERVE:<n>` / `CANCEL:<n>` | Bật/tắt đèn vàng. `n` = `hw_index`, từ 1 đến `SLOT_COUNT` |
| `SYNC` | Mạch gửi lại `SLOTS` ngay |

Quy tắc bắt buộc:

- Mỗi lần quẹt hợp lệ sau lọc trùng nhận đúng một phản hồi: quẹt vào nhận `OPEN_GATE`, quẹt ra nhận `FEE:<số tiền>` (cổng **không** mở), lần bị từ chối nhận `DENY`. Cổng ra chỉ mở (`OPEN_GATE`) khi bảo vệ bấm "Đã thu · Mở cổng" trên trang Check-in. Mạch vẫn hiểu `SCAN_OK` để tương thích bản cũ.
- Firmware: nhận bất kỳ phản hồi nào trong 4 lệnh trên thì thoát trạng thái chờ. Chỉ báo "SERVER TIMEOUT" khi quá 5 giây không có phản hồi.
- Firmware gặp lệnh không biết thì bỏ qua (firmware hiện tại đã làm vậy).
- Backend gửi các lệnh xuống **cách nhau ít nhất 150 ms**, `OPEN_GATE` được ưu tiên lên đầu hàng đợi. Lý do: firmware cũ chỉ giữ được một lệnh chờ (F3).
- Firmware gửi `SLOTS` ngay khi có thay đổi, và gửi nhịp tim mỗi **10 giây**.

### 0.3. Thay đổi API REST

Tiền tố `/api`. Các API không nhắc ở đây giữ nguyên.

**a) `POST /gate/payment/confirm`** (sửa)

Response:

```json
{ "success": true, "duplicate": false, "session_id": 12, "total_fee": 10000,
  "status": "EXITED", "card_released": false, "command_sent": false }
```

Thẻ đã trả và cổng đã nhận yêu cầu mở từ lúc quẹt OUT. Hai cờ trên phản ánh thao tác của riêng lần xác nhận thu tiền. Gọi lại với phiên đã `EXITED` thì trả `duplicate: true`, `command_sent: false`, không mở cổng.

**b) `GET /config`** (mới, công khai)

```json
{ "hourly_rate": 10000, "booking_expiration_minutes": 15,
  "entry_authorization_minutes": 15, "slot_count": 3, "exit_reopen_window_minutes": 3 }
```

**c) `GET /bookings`** (mới, chỉ admin)

Tham số: `status?` (một `BookingStatus`), `from?`, `to?` (`YYYY-MM-DD`, theo giờ Việt Nam, lọc theo `created_at`), `q?` (tìm theo SĐT, biển số hoặc mã booking), `limit` (1–200, mặc định 50), `offset` (mặc định 0).

```json
{ "total": 37, "items": [ {
  "id": 5, "user_id": 3, "user_name": "Khách hàng", "phone_number": "0900000000",
  "license_plate": "30A12345", "slot_id": 1, "slot_code": "Slot 1",
  "status": "CHECKED_IN", "session_status": "EXITED",
  "created_at": "2026-12-10T02:00:00Z", "expires_at": "2026-12-10T02:15:00Z",
  "time_in": "2026-12-10T02:05:00Z", "time_out": "2026-12-10T03:10:00Z", "total_fee": 20000 } ] }
```

Không trả `qr_code_token` hay ảnh QR. Admin hủy booking `PENDING` bằng API sẵn có `POST /bookings/{id}/cancel`.

**d) `PATCH /auth/me`** (mới, mọi người dùng đã đăng nhập)

Body `{ "name"?: string(1–100), "phone"?: string }`. SĐT theo cùng quy tắc như lúc đăng ký. Trả về `UserResponse`.

**e) Slot** (sửa)

- `SlotResponse` thêm `hw_index: number` và `distance_measured: boolean`. `distance_measured` là `false` khi khoảng cách không phải số đo thật.
- `POST /slots` bắt buộc có `hw_index` (từ 1 đến `SLOT_COUNT`). Trùng `hw_index` thì trả 409. Ngoài khoảng thì trả 422.

**f) Thời gian**

Mọi trường thời gian backend trả về đều là ISO 8601 có `Z`, ví dụ `2026-12-10T02:00:00Z`. Frontend phải đọc được cả dạng có và không có `Z` (dữ liệu cũ).

### 0.4. WebSocket

**Kênh `/ws/staff`, từ client lên server (mới):**

```json
{ "type": "ISSUE_MODE", "enabled": true, "qr_token": "", "slot_id": null }
```

Trang Check-in gửi `enabled: true` khi mở trang, mỗi lần kết nối lại, và `false` khi rời trang. Gửi lại khi thay đổi QR hoặc vị trí. QR có ưu tiên cao hơn vị trí chọn thủ công. Máy chủ chỉ giữ lựa chọn trên kết nối staff, từ chối cấp mới khi các trạm đang chọn khác nhau. Sau khi nhận `issued: true`, trang xóa lựa chọn.

**Sự kiện `RFID_SCANNED`** (sửa). **Chỉ** phát trên `/ws/staff`, không còn trên kênh công khai. Mỗi lần quẹt từ mạch phát đúng một sự kiện:

```json
{ "event": "RFID_SCANNED", "data": {
  "card_uid": "A1B2C3D4", "card_status": "IN_USE", "newly_registered": false,
  "action": "GATE_FLOW", "gate": "IN", "session_id": 12, "slot_id": 1,
  "issued": true, "reason": null, "command_sent": true } }
```

| `action` | Khi nào | Phản hồi xuống mạch |
|---|---|---|
| `EXIT_REOPEN` | Mở lại cổng ngoài Check-in trong vòng 3 phút sau khi trả tiền | `OPEN_GATE` |
| `GATE_FLOW` | Vào hoặc ra, kể cả cấp thẻ và vào trong một lần quẹt | `OPEN_GATE` |
| `BLOCKED` | Thẻ bị khóa | `DENY` |
| `DENIED` | Mọi trường hợp bị từ chối còn lại | `DENY` |

Thứ tự kiểm tra là thẻ khóa, phiên đang hoạt động, cấp và vào tại Check-in, quyền mở lại ngoài Check-in, cuối cùng là từ chối.

Các sự kiện khác giữ nguyên tên và dữ liệu.

### 0.5. Con số đã chốt

| Tham số | Giá trị | Ở đâu |
|---|---|---|
| Khoảng mở lại cổng sau khi trả tiền | 3 phút, tối đa 3 lần | Backend (`EXIT_REOPEN_WINDOW_MINUTES`, `EXIT_REOPEN_MAX`) |
| Khoảng cách tối thiểu giữa 2 lệnh gửi xuống mạch | 150 ms | Backend |
| Hàng đợi lệnh trên STM32 | 8 dòng × 64 byte | Firmware |
| Nhịp tim `SLOTS` | 10 giây | Firmware |
| Cầu nối USB Serial | Mặc định **bật** (`ENABLE_USB_SERIAL_BRIDGE=true`), đặt `false` để tắt | Backend |
| WebSocket kết nối lại | Không giới hạn số lần, chờ tối đa 30 giây giữa 2 lần | Frontend |

### 0.6. Làm việc song song khi bên kia chưa xong

- **Frontend gọi API mới:** nếu API trả 404 hoặc thiếu trường thì giao diện vẫn chạy. Cụ thể: không có `/config` thì ẩn phần giá; `/bookings` trả 404 thì hiện "Chức năng đang được cập nhật"; thiếu `distance_measured` thì coi là `true`.
- **Backend mới với firmware cũ:** vẫn phải chạy đúng, nhờ các quy tắc ở mục 0.2.
- **Firmware mới với backend cũ:** vẫn phải chạy đúng. Backend cũ chưa gửi `SCAN_OK` thì firmware không bị ảnh hưởng. Riêng `SLOTS` dạng mới thì backend cũ **không đọc được** (gặp `1;8` là báo lỗi và bỏ cả bản tin), nên firmware chỉ gửi dạng mới khi bật cờ `APP_SLOTS_WITH_DISTANCE`, mặc định tắt (W5).
- **Test không cần mạch:** dùng simulator mới (BE-A, việc A9).

---

## 1. BE-A: Cổng, thiết bị và luồng thẻ

**File sở hữu:** `backend/app/services/mqtt_service.py`, `gate_service.py`, `parking_state.py`, `booking_service.py` (chỉ phần cấp thẻ và chọn slot), `backend/app/schemas/schemas.py` (chỉ phần `Slot*`), `backend/app/api/websocket.py`, `routes_gate.py`, `routes_slots.py`, phần WebSocket trong `backend/app/main.py`, `backend/app/models/models.py`, **migration duy nhất** `backend/migrations/versions/004_gate_flow.py` (`down_revision = "003_roles_reports"`), `backend/scripts/hardware_simulator.py`, test liên quan.

| Việc | Mã | Làm gì | Xong khi |
|---|---|---|---|
| A1 | N1 | `confirm_payment` kết thúc phiên trong cùng transaction (mục 0.1 bước 4, response theo 0.3a). Migration 004 đóng các phiên đang `PAID` (`time_out = paid_at`, `EXITED`, thẻ về `ACTIVE`) | OUT trả thẻ và chỗ nếu cảm biến trống. Thu tiền sau đó giữ nguyên giờ ra và không ảnh hưởng phiên mới |
| A2 | N2 | Khi không có trang Check-in kết nối, mở lại cổng trong 3 phút, tối đa 3 lần (đếm sự kiện `EXIT_REOPEN` trong `gate_events`). Thêm `EXIT_REOPEN` vào `GateEventType`. Quy tắc "mỗi `RFID:` có đúng một phản hồi" | Test: trả tiền, quẹt lại → `OPEN_GATE`. Quẹt lần thứ 4, hoặc sau 3 phút → `DENY` |
| A3 | Mục 1 review | Chế độ cấp thẻ theo từng kết nối `/ws/staff` (0.4). Thẻ lạ được tự đăng ký khi chế độ cấp thẻ bật. Phát `RFID_SCANNED` theo bảng ở 0.4. Bỏ `RFID_SCANNED` khỏi `PUBLIC_EVENTS` | Kiểm tra 4 giá trị `action` cùng hai chiều IN và OUT |
| A4 | F3 (tạm) | Hàng đợi lệnh gửi xuống trong `publish_gateway_down`: cách nhau ≥ 150 ms, `OPEN_GATE` ưu tiên. Chạy bằng task asyncio, không chặn request | Gửi 5 lệnh liền nhau: lệnh `OPEN_GATE` ra đầu tiên, các lệnh cách nhau ≥ 150 ms |
| A5 | N4 | `dispatch` chỉ gửi lệnh LED khi `status` của slot thực sự thay đổi | Cập nhật khoảng cách không sinh lệnh `RESERVE`/`CANCEL` |
| A6 | N5, N9, N3 | Cột `slots.hw_index` (migration 004 gán theo thứ tự `id`, duy nhất). Lệnh LED, `SLOTS`, `RESERVE`/`CANCEL` đều dùng `hw_index`. `POST /slots` theo 0.3e. `GET /slots` chỉ đọc, không mở transaction ghi | Tạo slot có `hw_index = 4` khi `SLOT_COUNT = 3` → 422 |
| A7 | N15, N16 | `SLOTS` giống lần trước thì bỏ qua, không ghi DB. Đọc cả 2 dạng `SLOTS` (0.2). Có số đo thì lưu `distance_cm` và `distance_measured = true`, không có thì `false` | Gửi 10 lần cùng một `SLOTS` → chỉ 1 lần ghi DB |
| A8 | F4, N7 | Cầu nối USB Serial mặc định **bật** (`ENABLE_USB_SERIAL_BRIDGE=true`, đặt `false` để tắt). Chống xử lý trùng: (1) tách cờ online của gateway MQTT và của USB (hiện USB cũng đặt `gateway_online = true`); khi gateway MQTT đang online (có bản tin trong 30 giây gần nhất hoặc trạng thái `online`) thì **bỏ qua** `RFID:` và `SLOTS:` đọc từ USB, chỉ ghi log; (2) bỏ lần quẹt trùng UID trong vòng 2 giây, bất kể nguồn. Trên Windows thì ghi log cảnh báo "không hỗ trợ". Ghi trong README: cầu nối chỉ dùng khi cắm **USB của ESP32** và ESP32 **không** kết nối MQTT. Cổng USB của STM32 chỉ có chiều đọc log, lệnh gửi qua đó không tới mạch. Thêm biến vào `.env.example` | Mặc định mở cổng serial. Cắm USB của STM32 trong lúc ESP32 online qua MQTT: mỗi lần quẹt chỉ xử lý 1 lần |
| A9 | Test | Viết lại `hardware_simulator.py` theo giao thức text ở 0.2: gửi `RFID:`, `SLOTS:`, `BOOT`; nhận và in lệnh xuống. Có tùy chọn `--single-slot` mô phỏng firmware cũ (lệnh tới khi chưa xử lý xong thì bị bỏ) | Chạy được toàn bộ luồng 0.1 mà không cần mạch |
| A10 | N11 | Migration 004: `parking_sessions.total_fee` đổi thành `NOT NULL DEFAULT 0`, cập nhật các dòng `NULL` | `/gate/sessions` không còn lỗi 500 |

## 2. BE-B: API dữ liệu, báo cáo, tài khoản

**File sở hữu:** `backend/app/api/routes_reports.py`, `routes_booking.py`, `routes_auth.py`, `backend/app/services/auth_service.py`, `booking_service.py` (chỉ `get_booking`, `list_user_bookings`, hàm mới cho admin), file mới `backend/app/api/routes_config.py`, `backend/app/schemas/schemas.py` (phần booking, user, thời gian; phần `Slot*` thuộc BE-A), `.github/workflows/backend-ci.yml`, `backend/README.md`. **Không tạo migration.**

| Việc | Mã | Làm gì | Xong khi |
|---|---|---|---|
| B1 | N10 | `GET /config` theo 0.3b | Gọi không cần đăng nhập |
| B2 | U19 | `GET /bookings` cho admin theo 0.3c, phân trang bằng SQL | Lọc kết hợp `status`, `q`, `from`/`to` đúng; `total` đúng |
| B3 | U14 | `PATCH /auth/me` theo 0.3d | Đổi tên/SĐT, gọi `/auth/me` thấy giá trị mới |
| B4 | U13 | Mọi `datetime` trả ra có `Z` (cấu hình chung cho Pydantic, cả các dict trả tay trong `routes_reports`) | Không còn trường thời gian nào thiếu `Z` |
| B5 | N6 | Báo cáo tính bằng SQL (`SUM`/`COUNT`/`GROUP BY`). Áp bộ lọc ngày cho mọi chỉ số. No-show = `EXPIRED` + các phiên bị hủy do quá hạn vào cổng | Kết quả trùng với cách tính cũ trên dữ liệu test, trừ các chỉ số đã sửa định nghĩa |
| B6 | N3 | `get_booking`, `list_user_bookings` chỉ đọc, không gọi `expire_holds` | Không mở transaction ghi |
| B7 | N8, N12 | Workflow `backend-ci` chạy `pytest` với service PostgreSQL. README ghi `pip install -r requirements-dev.txt` | CI xanh trên PR |

## 3. FE-A: Trạm bảo vệ

**File sở hữu:** `frontend/src/app/pages/admin/check-in/*` (gồm `qr-scanner`), `pages/admin/payments/payments.component.ts`, `pages/admin/parking-sessions/*`, `services/websocket.service.ts`, `services/gate.service.ts`, `models/websocket.models.ts`, `models/gate.models.ts`, `package.json` (thêm thư viện QR).

| Việc | Mã | Làm gì | Xong khi |
|---|---|---|---|
| FA1 | U11 | Gõ lại toàn bộ chuỗi tiếng Việt trong `qr-scanner.component.ts`, lưu UTF-8 | Không còn ký tự `?` thay chữ |
| FA2 | U12 | Dùng `jsqr` (đọc từ canvas) khi trình duyệt không có `BarcodeDetector`, kể cả cho "Đọc mã QR từ ảnh". Thông báo lỗi riêng cho: không phải HTTPS/localhost, `NotAllowedError`, `NotFoundError`, `NotReadableError`. Thêm test cho trường hợp không có `BarcodeDetector` | Quét được QR trên Chrome/Edge Windows và Firefox |
| FA3 | U15 | Nút "Mở cổng IN/OUT thủ công" ở trang Check-in. Hộp nhập lý do (≥ 3 ký tự) và xác nhận, gọi `POST /gate/barrier/override` | Gửi được lệnh, có thông báo kết quả |
| FA4 | Mục 1 review | Trang Check-in gửi `ISSUE_MODE` kèm lựa chọn theo mục 0.4. Backend xử lý quẹt thẻ. Giao diện hiển thị kết quả, lý do từ chối và tải lại danh sách phiên. Giữ nút cấp thủ công | Quẹt thẻ rảnh tạo phiên với giờ vào, quẹt lại hiển thị giờ ra trên cùng dòng |
| FA5 | U2, U21 | Trang Thanh toán đọc response theo mục 0.3a. Nếu đã có giờ ra, chỉ báo kết quả thu tiền. Chỉ khóa "cần đối soát" khi lỗi mạng, hết thời gian chờ hoặc 5xx; lỗi 4xx thì hiện thông báo và tải lại. Nút "Xác nhận xe ra" ở trang Phiên gửi xe chỉ hiện với phiên `PAID` cũ | Thu tiền xong, phiên hiện `EXITED` |
| FA6 | U17 | WebSocket kết nối lại không giới hạn số lần, tối đa 30 giây giữa 2 lần. Kết nối lại ngay khi có sự kiện `online` hoặc `visibilitychange`. Trang Check-in hiện banner lớn khi mất realtime | Tắt backend 5 phút rồi bật lại: trang tự kết nối lại, không cần tải lại trang |
| FA7 | U10, U7 (phần của mình) | Ở các trang của gói này: chỉ polling khi WebSocket không `CONNECTED`; thay `window.confirm` bằng `ConfirmDialog` của PrimeNG | — |

## 4. FE-B: Khách hàng, admin, giao diện chung

**File sở hữu:** `pages/home`, `pages/booking`, `pages/confirmation`, `pages/register`, `pages/login`, `pages/customer/*`, `pages/admin/bookings`, `pages/admin/dashboard`, `pages/admin/parking-lots`, `pages/admin/iot`, `pages/admin/customers`, `layouts/*`, `guards/*`, `app.routes.ts`, `services/auth.service.ts`, `services/booking.service.ts`, `services/slot.service.ts`, `services/report.service.ts`, `models/parking.models.ts`, file mới `services/config.service.ts` và `shared/date.util.ts`, `styles.css`, `environments/*`, xóa `data/parking-lots.ts`.

| Việc | Mã | Làm gì | Xong khi |
|---|---|---|---|
| FB1 | U19 | Trang Quản lý đặt chỗ gọi `GET /bookings` (0.3c), phân trang phía server, về trang 1 khi đổi bộ lọc, nút hủy cho booking `PENDING`. Xóa dữ liệu giả | Không còn dữ liệu viết cứng |
| FB2 | U14 | Trang Tài khoản: sửa hồ sơ (`PATCH /auth/me`), đổi mật khẩu (`/auth/change-password`), ẩn "Thông báo" và "Hỗ trợ", bỏ "Nguyễn Văn A". Thêm route `/admin/account` dùng chung component trong layout admin; `/account` chỉ cho khách | Mọi nút trên trang đều hoạt động |
| FB3 | U18 | `config.service.ts` gọi `/config`. Trang chủ và trang Đặt chỗ hiện "10.000đ/giờ, làm tròn lên theo giờ, giữ chỗ 15 phút" | Không có `/config` thì phần giá ẩn đi, trang vẫn chạy |
| FB4 | U13 | `shared/date.util.ts` có `formatVnDate()` và `parseApiDate()` (đọc được cả có và không có `Z`). Dùng ở mọi trang của gói này, sửa trang Quản lý slot | Giờ hiển thị đúng giờ Việt Nam |
| FB5 | N9, N16 | Form thêm slot có trường `hw_index` (1..`slot_count` lấy từ `/config`). Trang IoT: `distance_measured === false` thì hiện "—" và chú thích "chưa có số đo" | — |
| FB6 | U16, U4, U5, U6 | Đăng ký xong tự đăng nhập. Guard lưu `returnUrl`. Cache kết quả `/auth/me` 60 giây; lỗi mạng thì hiện thông báo. Ẩn "Lịch sử" và "Tài khoản" với khách chưa đăng nhập | — |
| FB7 | U22 | Trang Đặt chỗ gọi `/bookings/me`: nếu có vé `PENDING`/`VERIFIED` hoặc đang gửi xe thì hiện thẻ "Bạn đang có vé #…" thay cho form. Kiểm tra định dạng biển số | — |
| FB8 | U20, U10 | Dashboard: cập nhật số slot trực tiếp từ `SLOT_UPDATED`; chỉ tải lại doanh thu khi có `PAYMENT_CONFIRMED`; gom sự kiện 10 giây. Các trang khác của gói: chỉ polling khi WebSocket không `CONNECTED` | — |
| FB9 | U3, U7–U9, C2–C5 | Bỏ topbar trùng trong home/booking/confirmation, thống nhất tên thương hiệu. `ConfirmDialog` thay `window.confirm`. `aria-label`, `role="alert"`. Responsive ở 360/768/1280 px. Gom màu về biến CSS. Xóa `data/parking-lots.ts`. Sửa `environment.development.ts` thành `production: false`. Bỏ `any` | — |

**Làm sau cùng, khi cả FE-A và FE-B đã merge:** C1 (tách các component lớn). Làm sớm sẽ đụng file của nhau.

## 5. FW: Firmware

**File sở hữu:** `firmware/**`.

| Việc | Mã | Làm gì | Xong khi |
|---|---|---|---|
| W1 ✅ | F1 | **Đã làm.** ESP32: dùng thẳng macro trong `config.h` hoặc đổi tên biến; sửa `CLIENT_ID` thành `MQTT_CLIENT_ID` | Compile được với `config.example.h` đổi tên thành `config.h` |
| W2 ✅ | F3 | **Đã làm.** STM32: thay `cmd_buf`/`cmd_ready` bằng hàng đợi vòng 8 dòng × 64 byte, ghi trong ngắt và đọc trong `Task_Command`. Hàng đợi đầy thì bỏ lệnh cũ nhất và ghi log | Gửi 5 lệnh liên tiếp không cách nhau → thực hiện đủ 5 |
| W3 ✅ | F5 | **Đã làm** (đọc UID 4/7/10 byte theo cascade ISO 14443A). Gửi UID đủ độ dài mà RC522 trả về. Tạo chuỗi `SLOTS` bằng vòng lặp theo `SLOT_COUNT`. Lưu ý: thẻ 4 byte giữ nguyên UID; thẻ 7 byte đã đăng ký trước đây (đang lưu 8 ký tự bị cắt) sẽ có UID mới, phải đăng ký lại | Thẻ 7 byte gửi 14 ký tự hex |
| W4 ✅ | N15 | **Đã làm** (`SYNC_PERIOD_MS = 10000`). Nhịp tim `SLOTS` 10 giây, vẫn gửi ngay khi có thay đổi | — |
| W5 ✅ | N16 | **Đã làm, cờ hiện mặc định = 1** (build với `-DAPP_SLOTS_LEGACY=ON` để gửi dạng cũ). Gửi `SLOTS` dạng mới kèm khoảng cách (0.2). Tổng độ dài ≤ 63 ký tự. Đặt sau cờ `#define APP_SLOTS_WITH_DISTANCE 0` trong `app_config.h`; **chỉ đổi thành 1 sau khi BE-A (A7) đã deploy** | Cờ = 0: gửi dạng cũ. Cờ = 1: gửi dạng mới |
| W6 ✅ | Mục 0.2 | **Đã làm.** Xử lý `SCAN_OK`. Mọi phản hồi trong 4 lệnh `OPEN_GATE`/`DENY`/`FEE`/`SCAN_OK` đều kết thúc trạng thái chờ | Quẹt thẻ khi bảo vệ đang mở Check-in → bíp ngắn, LCD "DA NHAN THE", không báo "SERVER TIMEOUT" |
| W7 ✅ | Tài liệu | **Đã làm.** Sửa chú thích đầu `main.c`: trỏ tới mục 0.2 của file này thay cho `docs/UART_PROTOCOL.md` (file đó không tồn tại) | — |

---

## 6. Thứ tự test và merge

1. Từng gói tự test bằng test tự động và simulator (A9). Không cần mạch.
2. Merge theo thứ tự tùy ý: các gói không sửa trùng file, và mục 0.6 bảo đảm chạy được dù bên kia chưa merge.
3. Kiểm tra trên mạch theo mục 0.1. Quẹt vào, nhấc thẻ, đợi barrier đóng rồi quẹt ra. Kiểm tra cùng mã phiên có đủ hai mốc thời gian. Thu tiền và kiểm tra cổng không mở thêm.
4. Sau khi W2 (F3) đã nạp vào mạch, có thể giảm khoảng cách 150 ms ở A4 xuống, nhưng không bắt buộc.
5. Sau khi A7 đã deploy, bật `APP_SLOTS_WITH_DISTANCE = 1` (W5) và nạp lại STM32.
