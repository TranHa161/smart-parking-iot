"""Run STM32 Debug ELF protocol checks without a board (pip install pyelftools unicorn)."""
import struct
import sys
from pathlib import Path

from elftools.elf.elffile import ELFFile
from unicorn import Uc, UC_ARCH_ARM, UC_HOOK_CODE, UC_MODE_MCLASS, UC_MODE_THUMB
from unicorn.arm_const import (
    UC_ARM_REG_LR, UC_ARM_REG_PC, UC_ARM_REG_R0, UC_ARM_REG_R1,
    UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_SP, UC_ARM_REG_S0,
)


class Board:
    """Execute the real interrupt handler, command loop, RFID driver and slot tasks."""

    def __init__(self, elf_path):
        self.cpu = cpu = Uc(UC_ARCH_ARM, UC_MODE_THUMB | UC_MODE_MCLASS)
        cpu.mem_map(0x08000000, 512 * 1024)
        cpu.mem_map(0x20000000, 96 * 1024)
        with open(elf_path, "rb") as file:
            elf = ELFFile(file)
            for segment in elf.iter_segments():
                if segment["p_type"] == "PT_LOAD" and segment["p_filesz"]:
                    cpu.mem_write(segment["p_vaddr"], segment.data())
            self.addr = {s.name: s["st_value"] for s in elf.get_section_by_name(".symtab").iter_symbols()}

        self.now = 0
        self.uart, self.log = [], []
        self.responses = []
        self.distance = 999
        # USART1 base on STM32F401. No board initialization or GPIO access.
        cpu.mem_write(self.addr["huart1"], struct.pack("<I", 0x40011000))
        # Simulate TIM3 registers so Servo_SetPulseUs actually writes to CCR1.
        cpu.mem_map(0x40000000, 4096)
        cpu.mem_write(self.addr["htim3"], struct.pack("<I", 0x40000400))
        for name in ("HAL_UART_Receive_IT", "HAL_GPIO_WritePin", "LCD_Show"):
            self.stub(name, lambda *_: 0)
        self.stub("HAL_GetTick", lambda *_: self.now)
        self.stub("HAL_UART_Transmit", self.transmit)
        self.stub("HCSR04_ReadCm", self.read_distance)
        # Simulate SPI transceive and the chip's CRC engine, including SELECT and HALT.
        self.stub("wr", lambda *_: 0)
        self.stub("calc_crc", lambda data, size, out, _: cpu.mem_write(out, bytes(2)))
        self.stub("to_card", self.exchange)

    def stub(self, name, function):
        def intercept(cpu, address, size, data):
            args = [cpu.reg_read(r) for r in (UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3)]
            cpu.reg_write(UC_ARM_REG_R0, function(*args) or 0)
            cpu.reg_write(UC_ARM_REG_PC, cpu.reg_read(UC_ARM_REG_LR))
        address = self.addr[name] & ~1
        self.cpu.hook_add(UC_HOOK_CODE, intercept, begin=address, end=address)

    def transmit(self, port, data, size, timeout):
        stream = self.uart if port == self.addr["huart1"] else self.log
        stream.append(self.cpu.mem_read(data, size).decode())

    def read_distance(self, *_):
        self.cpu.reg_write(UC_ARM_REG_S0, struct.unpack("<I", struct.pack("<f", self.distance))[0])

    def exchange(self, command, data, size, out):
        expected, reply = self.responses.pop(0)
        assert self.cpu.mem_read(data, size) == expected
        bits = int.from_bytes(self.cpu.mem_read(self.cpu.reg_read(UC_ARM_REG_SP), 4), "little")
        self.cpu.mem_write(bits, struct.pack("<H", 8 * len(reply)))
        if reply:
            self.cpu.mem_write(out, reply)

    def call(self, name, arg=None):
        cpu = self.cpu
        end = 0x0807FFF0
        cpu.reg_write(UC_ARM_REG_SP, 0x20018000)
        cpu.reg_write(UC_ARM_REG_LR, end | 1)
        cpu.reg_write(UC_ARM_REG_R0, self.now if arg is None else arg)
        cpu.emu_start(self.addr[name] | 1, end, count=200000)
        assert cpu.reg_read(UC_ARM_REG_PC) == end, name

    def read(self, name, size=1):
        return self.cpu.mem_read(self.addr[name], size)

    def servo_pulse(self):
        return int.from_bytes(self.cpu.mem_read(0x40000400 + 0x34, 4), "little")

    def receive(self, text):
        for char in text.encode():
            self.cpu.mem_write(self.addr["rx_byte"], bytes([char]))
            self.call("HAL_UART_RxCpltCallback", self.addr["huart1"])

    def swipe(self, uid):
        self.responses = [(b"\x26", b"\x04\x00")]
        data = uid
        for sel in (0x93, 0x95, 0x97):
            more = len(data) > 4
            part = b"\x88" + data[:3] if more else data
            frame = part + bytes([part[0] ^ part[1] ^ part[2] ^ part[3]])
            self.responses.append((bytes([sel, 0x20]), frame))
            self.responses.append((bytes([sel, 0x70]) + frame + bytes(2), bytes([4 if more else 0, 0, 0])))
            if not more:
                break
            data = data[3:]
        self.responses.append((b"\x50\0\0\0", b""))
        self.call("Task_RFID")
        assert not self.responses
        assert self.uart[-1] == f"RFID:{uid.hex().upper()}\n"


def check(path):
    board = Board(path)
    for direction in ("IN", "OUT"):
        board.swipe(bytes.fromhex("A473C441"))
        board.receive("OPEN_GATE\n")
        board.call("Task_Command")
        assert board.servo_pulse() == 1500, direction
        board.call("Task_Barrier", board.now + 3999)
        assert board.servo_pulse() == 1500, direction
        board.now += 4000
        board.call("Task_Barrier")
        assert board.servo_pulse() == 1000, direction

    board = Board(path)
    burst = ["RESERVE:1", "RESERVE:2", "CANCEL:1", "OPEN_GATE", "SYNC"]
    board.receive("\r\n".join(burst) + "\n")
    board.call("Task_Command")
    received = [line.strip().split()[-1] for line in board.log if line.startswith("[RX")]
    assert received == burst and board.read("slot_reserved", 3) == bytes([0, 1, 0])
    assert board.read("barrier_open")[0]
    board.call("Task_Barrier", 4000)
    assert not board.read("barrier_open")[0]
    board.receive("".join(f"FEE:{n}\n" for n in range(9)))
    assert board.read("cmd_count")[0] == 8
    board.call("Task_Command")
    assert any("Hang doi lenh day" in line for line in board.log)
    assert [line.strip().split()[-1] for line in board.log if "[RX" in line and "FEE:" in line] == [
        f"FEE:{n}" for n in range(1, 9)
    ]
    board.receive("X" * 64 + "OPEN_GATE\n")
    board.call("Task_Command")
    assert not board.read("barrier_open")[0]

    board = Board(path)
    for uid, reply, lcd in [
        ("01A20304", "SCAN_OK", b"DA NHAN THE"),
        ("04AABBCCDD1234", "OPEN_GATE", b"MOI QUA CONG"),
        ("010203040506070809AF", "FEE:10000", b"SO TIEN PHAI TRA"),
        ("AABBCCDD", "DENY", b"THE KHONG HOP LE"),
    ]:
        board.swipe(bytes.fromhex(uid))
        board.receive(reply + "\n")
        board.call("Task_Command")
        assert board.read("ui_l1", 17).split(b"\0")[0] == lcd
        if reply == "SCAN_OK":
            assert board.read("bz_left")[0] == 1
            assert int.from_bytes(board.read("ui_deadline", 4), "little") == board.now + 2000
            board.now += 1600
            board.call("Task_RFID")  # No new request inside backend's two-second dedup window.
        board.now += 5001
        board.call("Task_UI")
        assert not board.read("ui_l1", 17).startswith(b"SERVER TIMEOUT")
    board.swipe(bytes.fromhex("01020304"))
    board.receive("UNKNOWN\n")
    board.call("Task_Command")
    board.call("Task_UI", board.now + 4999)
    assert board.read("ui_l1", 17).startswith(b"DANG XU LY")
    board.call("Task_UI", board.now + 5000)
    assert board.read("ui_l1", 17).startswith(b"SERVER TIMEOUT")

    board = Board(path)
    for n, board.distance in enumerate([6, 8, 999] * 3):
        board.call("Task_Sensors", 60 * n)
    board.call("Task_Slots", 500)
    suffix = ";6,8,999" if "slot_dist_cm" in board.addr else ""
    assert board.uart == ["SLOTS:2,0,0" + suffix + "\n"]
    board.call("Task_Slots", 10499)
    assert len(board.uart) == 1
    board.call("Task_Slots", 10500)
    assert len(board.uart) == 2
    board.receive("RESERVE:2\n")
    board.call("Task_Command", 10501)
    board.call("Task_Slots", 10501)
    assert board.uart[-1] == "SLOTS:2,1,0" + suffix + "\n"
    board.receive("SYNC\n")
    board.call("Task_Command", 10502)
    board.call("Task_Slots", 10502)
    assert len(board.uart) == 4 and all(len(line) <= 64 for line in board.uart)
    print(path, "OK", board.uart[-1].strip())


if __name__ == "__main__":
    for name in sys.argv[1:] or ["build/Debug/Smart_Parking_STM32.elf"]:
        check(Path(name))
