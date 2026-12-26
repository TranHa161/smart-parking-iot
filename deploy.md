# Smart Parking IoT – Báo cáo triển khai hệ thống bãi đỗ xe thông minh

*Học phần IT4210 · Đại học Bách khoa Hà Nội*

- **Địa chỉ ứng dụng** [https://spark-hub.duckdns.org](https://spark-hub.duckdns.org)
- **Mã nguồn tham chiếu** [smart-parking-iot](https://github.com/TranHa161/smart-parking-iot) · nhánh `main` · commit `2c9ed90`

## 1. Mô hình triển khai

Hệ thống kết nối mô hình bãi đỗ 3 vị trí với ứng dụng web trên một máy chủ AWS EC2. Khi cảm biến phát hiện xe, STM32 gửi trạng thái chỗ đỗ qua ESP32 đến máy chủ. Backend cập nhật dữ liệu và đẩy thay đổi đến trình duyệt qua WebSocket. Theo chiều ngược lại, lệnh mở cổng từ máy chủ đi qua ESP32 về STM32 để điều khiển servo.

```text
Trình duyệt  ⇄  HTTPS / WSS (443)  ⇄  Nginx  ⇄  FastAPI  ⇄  PostgreSQL
                                                   ⇅
STM32F401RE ⇄ UART ⇄ ESP32 ⇄ MQTT (1883) ⇄     Mosquitto
```

[Docker Compose trên EC2](docker-compose.yml) quản lý 5 dịch vụ. [Cấu hình phát triển](docker-compose.local.yml) chỉ chạy PostgreSQL, Redis và Mosquitto trên máy cá nhân.

| Dịch vụ | Thành phần | Vai trò và cổng kết nối |
|---|---|---|
| `frontend` | Angular 22, Nginx 1.27 | Nhận HTTP trên cổng 80 và HTTPS trên cổng 443. Phục vụ giao diện web và chuyển tiếp yêu cầu đến backend. |
| `backend` | Python 3.12, FastAPI, Uvicorn | Lắng nghe ở cổng nội bộ 8000. Xử lý đặt chỗ, quẹt thẻ RFID, tính phí và điều khiển thanh chắn. |
| `postgres` | PostgreSQL 16 | Lưu tài khoản, chỗ đỗ, lượt đặt, phiên gửi xe và thông tin thanh toán. Dùng cổng nội bộ 5432. |
| `redis` | Redis 7 | Cung cấp bộ nhớ đệm ở cổng nội bộ 6379. Compose truyền địa chỉ kết nối qua `REDIS_URL`. |
| `mosquitto` | Eclipse Mosquitto 2 | Trao đổi bản tin với ESP32 trên cổng 1883, yêu cầu tài khoản và mật khẩu. |

[Nginx](nginx/default.conf.template) chuyển hướng HTTP sang HTTPS. Nginx chuyển tiếp các yêu cầu `/api/` và `/ws` đến `backend:8000`, giữ nguyên đường dẫn. Trình duyệt dùng `/ws/parking` để nhận trạng thái chỗ đỗ và `/ws/staff` cho nhân viên đã xác thực.

## 2. Thiết lập EC2 lần đầu

Cấu hình tham chiếu của dự án là Ubuntu 24.04 LTS trên EC2 `t3.micro` với 1 GB RAM và ổ gp3 30 GB. Security Group cần cho phép SSH qua TCP 22 từ nguồn quản trị và GitHub Actions, HTTP/HTTPS qua TCP 80 và 443, MQTT qua TCP 1883 từ mạng của gateway. [Mosquitto](mosquitto/mosquitto.conf) từ chối kết nối ẩn danh. Kết nối MQTT trên cổng 1883 chưa được mã hóa TLS.

### Chuẩn bị máy chủ

Sau khi tạo tên miền DuckDNS, đăng nhập EC2 bằng tài khoản `ubuntu` và cấu hình SSH Deploy Key chỉ đọc để EC2 lấy mã nguồn từ GitHub. Chạy các lệnh sau trong thư mục chính của tài khoản.

```bash
git clone git@github.com:TranHa161/smart-parking-iot.git smart-parking
cd smart-parking
chmod +x scripts/*.sh
sudo ./scripts/01-setup-ec2.sh
```

[Script chuẩn bị EC2](scripts/01-setup-ec2.sh) cài Docker Engine, Docker Compose và cron, đặt múi giờ `Asia/Ho_Chi_Minh`, tạo 4 GB swap và thêm người dùng vào nhóm `docker`. Swap hỗ trợ quá trình build Angular trên máy có ít RAM. Đăng xuất rồi SSH lại để quyền nhóm có hiệu lực.

### Khởi tạo cấu hình và chạy ứng dụng

```bash
cd /home/ubuntu/smart-parking
./scripts/02-init.sh
```

[Script khởi tạo](scripts/02-init.sh) thực hiện các bước sau.

1. Khi chưa có `.env`, script nhận `DOMAIN`, `DUCKDNS_TOKEN`, `LETSENCRYPT_EMAIL`, sinh mật khẩu cho PostgreSQL, Redis, MQTT và khóa `APP_SECRET_KEY`. File `.env` có quyền `600`. Nếu file đã tồn tại, script giữ nguyên cấu hình.
2. Cập nhật DuckDNS và chờ tên miền trỏ đúng IP công cộng của EC2. Tạo file xác thực `mosquitto/passwd` từ tài khoản MQTT.
3. Dùng Certbot ở chế độ standalone trên cổng 80 để xin chứng chỉ Let's Encrypt. Nginx đọc chứng chỉ từ `certbot/conf` trên máy chủ.
4. Cài lịch bảo trì, đặt `COMPOSE_PARALLEL_LIMIT=1` để hạn chế tải khi build, rồi chạy `docker compose build` và `docker compose up -d --remove-orphans`.

[Dockerfile của frontend](frontend/Dockerfile) dùng Node.js 22 để biên dịch Angular, sau đó chép các tệp tĩnh sang image Nginx. Compose đợi PostgreSQL và Redis sẵn sàng trước khi khởi động [backend](backend/Dockerfile). Backend chạy `alembic upgrade head` để cập nhật cơ sở dữ liệu đến [004_gate_flow](backend/migrations/versions/004_gate_flow.py), rồi khởi động một worker Uvicorn để quản lý chung kết nối MQTT, hàng đợi lệnh và WebSocket.

## 3. Kết nối mô hình IoT

STM32F401RE giao tiếp với ESP32 qua UART ở tốc độ 115200 baud, chế độ 8N1. ESP32 kết nối Wi-Fi và chuyển tiếp bản tin giữa UART và MQTT. Firmware được [biên dịch và nạp riêng](firmware/README.md) trên từng bo mạch.

Trước khi nạp ESP32, tạo `firmware/esp32/config.h` từ [file mẫu](firmware/esp32/config.example.h) và điền thông tin Wi-Fi. Đặt `MQTT_HOST` bằng `spark-hub.duckdns.org`, `MQTT_PORT` bằng `1883` và chọn `MQTT_CLIENT_ID` riêng cho gateway.

Tên tài khoản trong hai file mẫu khác nhau ở dấu gạch nối và gạch dưới. Để ESP32 xác thực được, lấy `MQTT_USER` và `MQTT_PASSWORD` trong `.env` trên EC2 điền lần lượt vào `MQTT_USER` và `MQTT_PASS` trong `config.h`. Dự án dùng [`.gitignore`](.gitignore) để loại hai file cấu hình riêng này, file mật khẩu Mosquitto và thư mục chứng chỉ khỏi mã nguồn đưa lên Git.

| Topic MQTT | Chiều truyền | Nội dung |
|---|---|---|
| `parking/gate/up` | ESP32 → backend | `BOOT`, mã thẻ `RFID`, trạng thái và khoảng cách của 3 vị trí qua bản tin `SLOTS`. |
| `parking/gate/down` | Backend → ESP32 | `OPEN_GATE` mở cổng, `FEE` hiển thị phí, `DENY` từ chối, `RESERVE` và `CANCEL` cập nhật chỗ đặt. |
| `parking/gate/status` | ESP32 → backend | Trạng thái `online` hoặc `offline`. Broker phát bản tin Last Will khi gateway mất kết nối đột ngột. |

## 4. Cập nhật phiên bản bằng GitHub Actions

Khi có Pull Request vào `main`, GitHub Actions chọn quy trình kiểm tra theo các tệp thay đổi. [Backend CI](.github/workflows/backend-ci.yml) chạy pytest với SQLite và PostgreSQL 16, sau đó kiểm tra migration trên PostgreSQL. [Frontend CI](.github/workflows/frontend-ci.yml) cài thư viện bằng `npm ci`, chạy kiểm thử và build image Docker.

Sau khi Pull Request được hợp nhất vào `main`, [Deploy to EC2](.github/workflows/deploy.yml) kết nối SSH đến máy chủ. Có thể kích hoạt cùng quy trình thủ công từ thẻ **Actions**. GitHub Secrets lưu `EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY` và tùy chọn `EC2_APP_DIR` với đường dẫn mặc định `/home/ubuntu/smart-parking`.

[Script cập nhật](scripts/deploy.sh) chạy trực tiếp trên EC2 theo trình tự sau.

1. Dùng `flock` để tránh hai lần triển khai đồng thời. Lấy mã mới bằng `git fetch` và `git pull --ff-only`, ghi lại mã commit trước và sau khi cập nhật.
2. Build image trong khi các container cũ vẫn chạy. Sau khi build xong, Compose thay các container cần cập nhật. Nếu cấu hình Nginx hoặc Mosquitto thay đổi, script khởi động lại dịch vụ tương ứng.
3. Kiểm tra trạng thái backend tối đa 24 lần, cách nhau 5 giây. Docker đánh giá trạng thái này bằng kết nối TCP tới cổng 8000. Nếu hết thời gian chờ mà backend chưa đạt `healthy`, script in 60 dòng log gần nhất và báo lỗi. Khi thành công, script dọn image dư thừa và hiển thị trạng thái dịch vụ.

## 5. Kiểm tra cấu hình và nghiệm thu

### Kết quả kiểm tra cấu hình tại commit `2c9ed90`

Cả hai file Compose đều vượt qua bước kiểm tra `docker compose config --quiet` với biến môi trường thử nghiệm. Cấu hình EC2 có đủ 5 dịch vụ và chỉ ánh xạ các cổng 80, 443, 1883 từ container ra máy chủ. Cả 5 script trong `scripts/` đều vượt qua kiểm tra cú pháp `bash -n`.

### Quy trình nghiệm thu trên EC2 và mô hình

Từ thư mục dự án trên EC2, kiểm tra các container, phiên bản cơ sở dữ liệu và hai API công khai.

```bash
docker compose ps
docker compose exec -T backend alembic current
curl -fsS https://spark-hub.duckdns.org/api/health
curl -fsS https://spark-hub.duckdns.org/api/slots
```

| Nội dung kiểm tra | Kết quả mong đợi |
|---|---|
| Container và cơ sở dữ liệu | Cả 5 dịch vụ đang chạy. PostgreSQL, Redis và backend ở trạng thái `healthy`. Alembic báo `004_gate_flow (head)`. |
| HTTPS và API | Trang web tải qua HTTPS. `/api/health` trả `{"status":"healthy"}`. `/api/slots` trả danh sách 3 vị trí của mô hình. |
| Kết nối thiết bị | Trong tab **Thiết bị** của quản trị viên, ESP32 và MQTT đều hiển thị trạng thái đã kết nối. |
| Xe vào | Bảo vệ mở **Check-in** và quẹt thẻ rảnh khi còn chỗ. Hệ thống ghi giờ vào, gửi `OPEN_GATE` và mở thanh chắn. |
| MQTT và WebSocket | Khi đặt xe vào vị trí được cấp, nhật ký MQTT ghi nhận bản tin `SLOTS`. Sơ đồ chỗ đỗ cập nhật mà không cần tải lại trang. |
| Xe ra | Đưa xe ra khỏi vị trí và quẹt lại cùng thẻ. LCD và web hiển thị phí, thanh chắn vẫn đóng. Khi bảo vệ chọn **Đã thu · Mở cổng**, hệ thống ghi nhận thanh toán và gửi `OPEN_GATE`. |

## 6. Vận hành và bảo trì

- [update-duckdns.sh](scripts/update-duckdns.sh) đồng bộ **IP công cộng** sau khi máy khởi động 20 giây và mỗi 5 phút. Kết quả được ghi vào `logs/duckdns.log`.
- [renew-cert.sh](scripts/renew-cert.sh) kiểm tra **chứng chỉ HTTPS** hằng ngày lúc 03:17. Khi chứng chỉ còn tối đa 30 ngày, script tạm dừng frontend để Certbot dùng cổng 80, sau đó khởi động lại frontend. Nhật ký nằm trong `logs/renew.log`.
- Các volume `pgdata` và `mosquitto_data` **giữ dữ liệu** PostgreSQL và Mosquitto khi thay container. Docker giới hạn log của mỗi container ở 3 tệp, mỗi tệp 10 MB.
- Khi **xử lý sự cố**, dùng `docker compose logs --tail=60 backend mosquitto` để kiểm tra lỗi kết nối và `docker stats --no-stream` để xem mức sử dụng tài nguyên. Sau khi khắc phục, có thể chạy lại `./scripts/deploy.sh` trên EC2.
