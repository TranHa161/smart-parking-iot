# Smart Parking IoT — FastAPI backend

Backend cho mô hình STM32F401RE + ESP32 Gateway (Wi-Fi/MQTT) + Web Angular 3 vai trò (`user`, `guard`, `admin`).

## Chạy local

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
# Cài đủ thư viện phát triển và kiểm thử (bắt buộc để chạy pytest):
pip install -r requirements-dev.txt
# Tạo .env từ .env.example nếu chưa có; giữ nguyên .env đang dùng.
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

`DATABASE_URL` đọc từ `.env` hoặc môi trường; mặc định SQLite (`parking.db`). Database mới được migration tạo schema (hiện ở phiên bản `004_gate_flow`) và app khởi tạo 3 slot mẫu (`hw_index = 1..SLOT_COUNT`). Swagger: http://localhost:8000/docs.

## Docker Compose

Dự án sử dụng 2 file Docker Compose tại **thư mục gốc** của repo:

```bash
# 1) Môi trường phát triển cá nhân (chỉ dựng Postgres, Redis, Mosquitto tại 127.0.0.1)
docker compose -f docker-compose.local.yml up -d

# 2) Triển khai đầy đủ trên server (Postgres, Redis, Mosquitto, Backend, Nginx + Angular)
docker compose up -d --build
docker compose logs -f backend
```

Container backend đợi PostgreSQL khỏe, chạy `alembic upgrade head` rồi khởi động một worker Uvicorn (`--workers 1` để giữ trạng thái MQTT client, hàng đợi lệnh và WebSocket trong cùng process).

## Quy tắc nghiệp vụ (Hợp đồng 0.1)

- `PENDING`: giữ slot và QR trong `BOOKING_EXPIRATION_MINUTES` (mặc định 15 phút).
- Quét QR đúng hạn (hoặc cấp thẻ vãng lai): chuyển thẻ `ACTIVE → ASSIGNED`, phiên ở `AUTHORIZED`, có `ENTRY_AUTHORIZATION_MINUTES` (15 phút) để quẹt vào.
- **Quẹt lần 1 = vào (`IN`)**: phiên chuyển `PARKING`, thẻ `IN_USE`, ghi `time_in`, gửi `OPEN_GATE`.
- **Quẹt lần 2 = ra (`OUT`)**: chốt phí làm tròn lên theo giờ (tối thiểu 1 giờ, `HOURLY_RATE` mặc định 10.000 VND), phiên chuyển `PAYMENT_PENDING`, gửi `FEE:<số tiền>` xuống LCD.
- **Bảo vệ xác nhận thanh toán (`POST /api/gate/payment/confirm`)**: kết thúc phiên luôn trong cùng transaction (`EXITED`, ghi `paid_at` và `time_out`), trả thẻ về `ACTIVE` (trừ khi `BLOCKED`), giải phóng slot (`sync_slot`), ghi cả `PAYMENT_CONFIRMED` và `VEHICLE_EXITED`, rồi gửi `OPEN_GATE`.
- **Khoảng ân hạn mở lại cổng**: nếu xe chưa kịp qua cổng sau khi trả tiền, quẹt lại trong vòng `EXIT_REOPEN_WINDOW_MINUTES` (3 phút), tối đa `EXIT_REOPEN_MAX` (3 lần), backend gửi `OPEN_GATE` và ghi `EXIT_REOPEN`, không tính thêm tiền. Quá giới hạn gửi `DENY`.
- **Chế độ cấp thẻ qua WebSocket `/ws/staff`**: trang Check-in gửi `{"type":"ISSUE_MODE","enabled":true}`. Khi bật, quẹt thẻ `ACTIVE` rảnh hoặc thẻ lạ (tự đăng ký `ACTIVE`) sẽ nhận `SCAN_OK` và phát sự kiện `RFID_SCANNED` (`action="ISSUE_CANDIDATE"`) chỉ trên `/ws/staff`.
- **Mọi thời gian API trả ra** đều là ISO 8601 UTC có hậu tố `Z` (ví dụ `2026-12-10T02:00:00Z`).
- API chỉ đọc (`GET /api/slots`, `GET /api/bookings/{id}`, `GET /api/bookings/me`, `GET /api/config`) không mở transaction ghi hay khóa `parking_control`.

## Cầu nối USB Serial (`ENABLE_USB_SERIAL_BRIDGE`)

- Mặc định **bật** (`ENABLE_USB_SERIAL_BRIDGE=true`, đặt `false` trong `.env` để tắt).
- **Lưu ý quan trọng**:
  - Cầu nối USB Serial chỉ dùng khi cắm **cổng USB của ESP32** và ESP32 **không** kết nối MQTT (ESP32 chuyển lệnh hai chiều với STM32 qua `serialDebugTask`).
  - **Cổng USB của STM32** (ST-Link, USART2) chỉ có chiều đọc log; lệnh gửi xuống từ máy tính qua cổng này sẽ **không tới** bộ xử lý lệnh trên USART1.
  - Khi gateway MQTT đang online (có bản tin trong 30 giây gần nhất), backend tự động **bỏ qua** `RFID:` và `SLOTS:` đọc từ USB và chống quẹt trùng cùng UID trong vòng 2 giây.
  - Trên Windows (`termios` không khả dụng), backend sẽ ghi log cảnh báo và bỏ qua cầu nối USB; hãy dùng MQTT.

## Giao thức MQTT & Simulator

| Topic | Chiều | Nội dung |
|---|---|---|
| `parking/gate/up` | Mạch → server | `BOOT`, `SLOTS:s1,s2,s3` hoặc `SLOTS:s1,s2,s3;d1,d2,d3` (`999` = đo lỗi), `RFID:<UID>` |
| `parking/gate/down` | Server → mạch | `OPEN_GATE`, `DENY`, `FEE:<n>`, `SCAN_OK`, `RESERVE:<hw_index>`, `CANCEL:<hw_index>`, `SYNC` |
| `parking/gate/status` | Mạch → server | `online` / `offline` (retained + LWT) |

Các lệnh gửi xuống mạch được điều tiết qua hàng đợi ưu tiên cách nhau tối thiểu **150 ms**, trong đó `OPEN_GATE` được ưu tiên lên đầu hàng đợi.

Chạy simulator theo giao thức text mới (không cần phần cứng):

```bash
python scripts/hardware_simulator.py --host localhost --port 1883 --with-distance
# Mô phỏng firmware cũ chỉ giữ 1 lệnh chờ:
python scripts/hardware_simulator.py --single-slot
```

## Các API mới bổ sung

- `GET /api/config` (công khai): trả `hourly_rate`, `booking_expiration_minutes`, `entry_authorization_minutes`, `slot_count`, `exit_reopen_window_minutes`.
- `GET /api/bookings` (chỉ admin): liệt kê & lọc đặt chỗ bằng SQL (`status`, `from`, `to`, `q`, `limit`, `offset`), không trả QR.
- `PATCH /api/auth/me` (đã đăng nhập): cập nhật tên và SĐT cá nhân.

## Kiểm thử

```bash
cd backend
pip install -r requirements-dev.txt
.venv/bin/python -m pytest -v
```

Chạy kiểm thử với PostgreSQL riêng:

```bash
PARKING_TEST_POSTGRES_URL=postgresql+asyncpg://USER:PASS@localhost:PORT/TEST_DB .venv/bin/python -m pytest -v
```
