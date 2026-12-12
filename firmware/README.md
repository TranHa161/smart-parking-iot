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
Mặc định `APP_SLOTS_WITH_DISTANCE=0` để tương thích với backend cũ. Chỉ nạp bản gửi khoảng cách sau khi backend A7 đã được triển khai. Giá trị `999` biểu thị chưa có số đo hợp lệ.

### Kiểm thử không cần mạch

Tạo thêm bản Debug có khoảng cách ở thư mục riêng rồi chạy cả hai bản bằng Python trong môi trường ảo.

```sh
cmake --preset Debug -B build/DebugDistance -DAPP_SLOTS_WITH_DISTANCE=ON
cmake --build build/DebugDistance
python -m pip install pyelftools unicorn
python tests/protocol.py build/Debug/Smart_Parking_STM32.elf build/DebugDistance/Smart_Parking_STM32.elf
```

Bài kiểm thử chạy mã ARM trong tệp ELF, mô phỏng ngoại vi và phản hồi thẻ. Nó kiểm tra hàng đợi UART, UID 4/7/10 byte, thời gian chờ, các phản hồi RFID và hai định dạng `SLOTS`.

### Kiểm tra trên mô hình

- Thẻ 7 hoặc 10 byte từng lưu UID bị cắt còn 8 ký tự cần đăng ký lại bằng UID đầy đủ.
- Mở trang Check-in, chọn QR hoặc chờ thẻ vãng lai rồi quẹt thẻ rảnh. LCD phải hiện `DA NHAN THE`. Đầu đọc nghỉ 2,1 giây sau mỗi lần đọc để tránh khoảng lọc trùng 2 giây mặc định của backend.
- Quẹt vào, di chuyển xe tới slot và kiểm tra đèn. Cảm biến xác nhận có xe ở mức ≤ 6 cm và hết xe ở mức ≥ 8 cm sau 3 lần đo liên tiếp.
- Đưa xe ra khỏi slot, quẹt ra và kiểm tra số tiền. Xác nhận thu tiền, đợi barrier đóng sau 4 giây rồi quẹt lại trong 3 phút. Ba lần đầu được mở lại, lần thứ tư phải nhận `DENY`.
