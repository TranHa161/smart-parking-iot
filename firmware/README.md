# Build và kiểm tra firmware

Giao thức UART/MQTT và luồng thẻ được mô tả trong [mục 0.1 và 0.2](../docs/task-split-2026-12-10.md#0-hợp-đồng-chung-nguồn-sự-thật-duy-nhất).

## ESP32 Dev Module

Trong `firmware/esp32`, sao chép `config.example.h` thành `config.h` nếu chưa có file cấu hình riêng.
Điền Wi-Fi, MQTT và `MQTT_CLIENT_ID` riêng cho gateway trước khi dùng trên mạch. Git bỏ qua `config.h`.

```sh
pio run -e esp32dev
```

## STM32 Nucleo F401RE

Trong `firmware/stm32`, dùng CMake từ 3.22, Ninja và Arm GNU Toolchain. Nếu GCC không nằm trong PATH, đặt `ARM_TOOLCHAIN_DIR` trỏ tới thư mục chứa `arm-none-eabi-gcc`.

```sh
cmake --preset Debug
cmake --build --preset Debug
cmake --preset Release
cmake --build --preset Release
```

File `Smart_Parking_STM32.elf` và `Smart_Parking_STM32.bin` nằm trong `build/Debug` hoặc `build/Release`.
Mặc định `APP_SLOTS_WITH_DISTANCE=1`: mạch gửi kèm khoảng cách đo được, cần backend đã có A7. Với backend cũ hơn, build bằng `-DAPP_SLOTS_LEGACY=ON`. Giá trị `999` biểu thị chưa có số đo hợp lệ.

### Kiểm thử không cần mạch

Tạo thêm bản Debug không có khoảng cách ở thư mục riêng rồi chạy cả hai bản bằng Python trong môi trường ảo.

```sh
cmake --preset Debug -B build/DebugLegacy -DAPP_SLOTS_LEGACY=ON
cmake --build build/DebugLegacy
python -m pip install pyelftools unicorn
python tests/protocol.py build/Debug/Smart_Parking_STM32.elf build/DebugLegacy/Smart_Parking_STM32.elf
```

Bài kiểm thử chạy mã ARM trong tệp ELF, mô phỏng ngoại vi và phản hồi thẻ. Nó kiểm tra hàng đợi UART, UID 4/7/10 byte, thời gian chờ, các phản hồi RFID và hai định dạng `SLOTS`.

### Kiểm tra trên mô hình

- Thẻ 7 hoặc 10 byte từng lưu UID bị cắt còn 8 ký tự cần đăng ký lại bằng UID đầy đủ.
- Mở trang Check-in và kiểm tra kết nối realtime. Nếu khách đặt trước thì quét QR. Quẹt thẻ rảnh hoặc thẻ mới, kiểm tra LCD hiện `MOI QUA CONG`, servo mở và trang Check-in hiện giờ vào của phiên. Nhấc thẻ khỏi đầu đọc và đợi barrier đóng sau 4 giây. Đầu đọc nghỉ 2,1 giây để tránh trùng UID trong 2 giây.
- Sau khi vào, di chuyển xe tới slot và kiểm tra đèn. Cảm biến xác nhận có xe ở mức ≤ 6 cm và hết xe ở mức ≥ 8 cm sau 3 lần đo liên tiếp.
- Đưa xe ra khỏi slot và quẹt lại cùng thẻ. Kiểm tra servo mở lần hai, màn hình Check-in hiện giờ ra trên cùng mã phiên và trang Thanh toán hiện phí. Thu tiền xong, cổng không mở thêm lần nữa.
- Nếu servo không quay, kiểm tra log ST-Link có `[RX <- ESP32] Nhan lenh: OPEN_GATE` và `[BARRIER] Mo barrier` ở mỗi lần quẹt. Nếu có cả hai, kiểm tra dây tín hiệu PB4, nguồn 5 V và GND chung. Nếu không có lệnh, kiểm tra MQTT và đường UART từ ESP32.
