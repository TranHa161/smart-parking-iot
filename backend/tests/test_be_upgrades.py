"""Comprehensive tests for BE-A (A1-A10) and BE-B (B1-B7) per docs/task-split-2026-12-10.md."""
import asyncio
import json
import time
from datetime import timedelta
from unittest.mock import AsyncMock, Mock

import pytest
from sqlalchemy import func, select

from app.api.websocket import IssueTarget, PUBLIC_EVENTS, ws_manager
from app.core.config import settings
from app.core.security import create_access_token, hash_password
from app.core.time import utc_now
from app.models.models import (
    Booking,
    BookingStatus,
    GateEvent,
    GateEventType,
    ParkingControl,
    ParkingSession,
    PaymentStatus,
    RfidCard,
    SessionStatus,
    Slot,
    SlotStatus,
    User,
    UserRole,
)
from app.services.booking_service import create_booking, verify_booking_and_assign_rfid
from app.services.gate_service import (
    assign_walk_in,
    confirm_payment,
    handle_gateway_rfid_swipe,
    process_rfid_swipe,
)
from app.services.mqtt_service import MQTTService, mqtt_service
from app.services.scheduler import check_expired_bookings


async def _seed_users(db):
    async with db() as s:
        u1 = User(name="Khach Mot", email="u1@test.com", phone="0901111111",
                  password_hash=hash_password("123456"), role=UserRole.USER.value, is_active=True)
        u2 = User(name="Khach Hai", email="u2@test.com", phone="0902222222",
                  password_hash=hash_password("123456"), role=UserRole.USER.value, is_active=True)
        guard = User(name="Bao Ve", email="g1@test.com", phone="0911111111",
                     password_hash=hash_password("123456"), role=UserRole.GUARD.value, is_active=True)
        admin = User(name="Quan Tri", email="a1@test.com", phone="0988888888",
                     password_hash=hash_password("123456"), role=UserRole.ADMIN.value, is_active=True)
        s.add_all([u1, u2, guard, admin])
        await s.commit()
        for acc in (u1, u2, guard, admin):
            await s.refresh(acc)
        return {
            "user": {"Authorization": f"Bearer {create_access_token(u1)}"},
            "user2": {"Authorization": f"Bearer {create_access_token(u2)}"},
            "guard": {"Authorization": f"Bearer {create_access_token(guard)}"},
            "admin": {"Authorization": f"Bearer {create_access_token(admin)}"},
            "objs": {"user": u1, "user2": u2, "guard": guard, "admin": admin},
        }


async def test_two_physical_swipes_one_persistent_session_and_two_open_commands(client, db, monkeypatch):
    tokens = await _seed_users(db)
    uid = "A473C441"
    staff = object()
    ws_manager.staff.append(staff)
    ws_manager.set_issue_mode(staff, True, IssueTarget(tokens["objs"]["guard"].id))
    # Exercise the real text downlink, not the fixture's barrier mock.
    monkeypatch.setattr(mqtt_service, "publish_barrier_command",
                        MQTTService.publish_barrier_command.__get__(mqtt_service))
    monkeypatch.setattr(mqtt_service, "publish_led_command",
                        MQTTService.publish_led_command.__get__(mqtt_service))
    wire = Mock(return_value=True)
    monkeypatch.setattr(mqtt_service, "_send_gateway_down_now", wire)

    async def sessions():
        response = await client.get("/api/gate/sessions", headers=tokens["guard"])
        assert response.status_code == 200
        return response.json()

    try:
        await mqtt_service._handle_gateway_text("parking/gate/up", "RFID:a473c441")
        await mqtt_service._handle_gateway_text("parking/gate/up", "RFID:" + uid)
        first, = await sessions()
        assert first["status"] == "PARKING" and first["card_uid"] == uid
        assert first["time_in"] and not first["time_out"]
        assert first["issued_by"] == tokens["objs"]["guard"].id
        assert [c.args[0] for c in wire.call_args_list] == ["OPEN_GATE", "RESERVE:1"]

        mqtt_service._recent_rfid_swipes[uid] -= settings.RFID_DEDUP_SECONDS + 5
        await mqtt_service._handle_gateway_text("parking/gate/up", "RFID:" + uid)
        second, = await sessions()
        assert second["id"] == first["id"] and second["time_in"] == first["time_in"]
        assert second["exit_requested_at"] >= first["time_in"] and not second["time_out"]
        assert second["status"] == "PAYMENT_PENDING" and second["payment_status"] == "UNPAID"
        assert second["total_fee"] == settings.HOURLY_RATE
        # Exit swipe only quotes the fee; the gate stays closed and the slot stays held.
        assert [c.args[0] for c in wire.call_args_list] == [
            "OPEN_GATE", "RESERVE:1", f"FEE:{settings.HOURLY_RATE}",
        ]
        scans = [c.args[1] for c in ws_manager.broadcast.call_args_list if c.args[0] == "RFID_SCANNED"]
        assert [(s["gate"], s["session_id"]) for s in scans] == [("IN", first["id"]), ("OUT", first["id"])]
        # An unpaid card cannot start a new entry, even with Check-in open: it re-quotes the fee.
        again = await handle_gateway_rfid_swipe(uid, issue_mode=True)
        assert again["gate"] == "OUT" and again["session_id"] == first["id"] and not again["issued"]
        wire.reset_mock()
        await confirm_payment(first["id"])
        assert [c.args[0] for c in wire.call_args_list] == ["OPEN_GATE", "CANCEL:1"]
        paid, = await sessions()
        assert paid["status"] == "EXITED" and paid["time_out"] >= second["exit_requested_at"]
        async with db() as s:
            assert (await s.scalar(select(RfidCard).where(RfidCard.card_uid == uid))).status == "ACTIVE"
            assert (await s.get(Slot, 1)).status == SlotStatus.AVAILABLE
            entries = (await s.scalars(select(GateEvent.event_type).where(
                GateEvent.session_id == first["id"]).order_by(GateEvent.id))).all()
            assert entries == ["WALK_IN_ISSUED", "ENTRY", "EXIT_REQUESTED", "PAYMENT_CONFIRMED", "VEHICLE_EXITED"]
    finally:
        ws_manager.disconnect(staff)


async def test_reader_respects_booking_slot_capacity_and_conflicting_tabs(db, monkeypatch):
    monkeypatch.setattr(mqtt_service, "publish_gateway_down", Mock(return_value=True))
    booking = await create_booking("0912345678", 2)
    for target in [IssueTarget(qr_token="invalid"), IssueTarget(slot_id=2), IssueTarget(conflict=True)]:
        denied = await handle_gateway_rfid_swipe("NEW", issue_mode=True, target=target)
        assert denied["device_command"] == "DENY"
    mqtt_service.publish_barrier_command.assert_not_called()
    qr = IssueTarget(qr_token=booking["qr_code_token"])
    entry = await handle_gateway_rfid_swipe("NEW", issue_mode=True, target=qr)
    assert entry["newly_registered"] and entry["slot_id"] == 2 and entry["device_command"] == "OPEN_GATE"
    assert (await handle_gateway_rfid_swipe("CARD1", issue_mode=True, target=qr))["action"] == "DENIED"
    walk = await handle_gateway_rfid_swipe("CARD1", issue_mode=True, target=IssueTarget(slot_id=1))
    assert walk["slot_id"] == 1 and walk["gate"] == "IN"
    assert (await handle_gateway_rfid_swipe("CARD2", issue_mode=True))["device_command"] == "DENY"
    assert mqtt_service.publish_barrier_command.call_count == 2
    async with db() as s:
        assert (await s.get(Booking, booking["id"])).status == BookingStatus.CHECKED_IN
        assert (await s.get(ParkingSession, entry["session_id"])).booking_id == booking["id"]
        assert await s.scalar(select(func.count()).select_from(ParkingSession)) == 2


async def test_staff_websocket_selects_slot_and_disarms_on_disconnect(db):
    from fastapi import WebSocketDisconnect
    from app.main import staff_websocket_endpoint

    guard = (await _seed_users(db))["objs"]["guard"]
    socket = AsyncMock()
    messages = iter([
        {"type": "ISSUE_MODE", "enabled": True, "slot_id": 2},
        {"type": "ISSUE_MODE", "enabled": False},
        {"type": "ISSUE_MODE", "enabled": True, "qr_token": "QrCase"},
    ])

    async def receive():
        message = next(messages, None)
        if message is None:
            assert ws_manager.issue_target == IssueTarget(guard.id, "QrCase")
            raise WebSocketDisconnect()
        if not message["enabled"]:
            await mqtt_service._handle_gateway_text("parking/gate/up", "RFID:A473C441")
            async with db() as s:
                row = (await s.scalars(select(ParkingSession))).one()
                assert row.slot_id == 2 and row.issued_by == guard.id
        if message.get("qr_token"):
            assert not ws_manager.is_issue_mode_active
        return json.dumps(message)

    socket.receive_text.side_effect = receive
    await staff_websocket_endpoint(socket, create_access_token(guard))
    assert ws_manager.issue_target is None
    mqtt_service.publish_barrier_command.assert_called_once_with(gate="IN", action="OPEN", duration_seconds=5)


async def test_legacy_unpaid_session_with_no_exit_still_opens_at_collection(db):
    issued = await assign_walk_in("CARD1", 1)
    async with db.begin() as s:
        parking = await s.get(ParkingSession, issued["session_id"])
        parking.status = SessionStatus.PAYMENT_PENDING
        parking.time_in = utc_now() - timedelta(minutes=30)
        parking.exit_requested_at = utc_now()
        parking.total_fee = 10000
        (await s.get(RfidCard, 1)).status = "IN_USE"
    result = await confirm_payment(issued["session_id"])
    assert result["card_released"] and result["command_sent"]
    mqtt_service.publish_barrier_command.assert_called_once_with(gate="OUT", action="OPEN", duration_seconds=5)


# ------------------------------------------------------------------ A1 (N1)
async def test_a1_confirm_payment_closes_session_and_releases_resources(client, db):
    tokens = await _seed_users(db)
    b = await client.post("/api/bookings", headers=tokens["user"], json={"slot_id": 1})
    assert b.status_code == 200
    v = await client.post(
        "/api/bookings/verify",
        headers=tokens["guard"],
        json={"qr_code_token": b.json()["qr_code_token"], "rfid_card_uid": "CARD1"},
    )
    sid = v.json()["session_id"]
    await client.post("/api/gate/rfid-swipe", headers=tokens["guard"], json={"gate": "IN", "card_uid": "CARD1"})
    await client.post("/api/gate/rfid-swipe", headers=tokens["guard"], json={"gate": "OUT", "card_uid": "CARD1"})

    pay = await client.post("/api/gate/payment/confirm", headers=tokens["guard"], json={"session_id": sid})
    assert pay.status_code == 200
    body = pay.json()
    assert body == {
        "success": True,
        "duplicate": False,
        "session_id": sid,
        "total_fee": settings.HOURLY_RATE,
        "status": "EXITED",
        "card_released": True,
        "command_sent": True,
    }

    # Card is immediately ACTIVE in /gate/cards and slot is AVAILABLE
    cards = (await client.get("/api/gate/cards", headers=tokens["guard"])).json()
    assert next(c for c in cards if c["card_uid"] == "CARD1")["status"] == "ACTIVE"
    slots = (await client.get("/api/slots")).json()
    assert next(s for s in slots if s["id"] == 1)["status"] == "AVAILABLE"

    # Customer can immediately create a new booking without hitting 409
    b2 = await client.post("/api/bookings", headers=tokens["user"], json={"slot_id": 1})
    assert b2.status_code == 200

    # Calling confirm_payment again returns duplicate=True and does NOT open gate
    pay_dup = await client.post("/api/gate/payment/confirm", headers=tokens["guard"], json={"session_id": sid})
    assert pay_dup.json()["duplicate"] is True
    assert pay_dup.json()["command_sent"] is False
    assert mqtt_service.publish_barrier_command.call_count == 2


# ------------------------------------------------------------------ A2 (N2)
async def test_a2_exit_reopen_grace_window_and_limit(db, monkeypatch):
    down_mock = Mock(return_value=True)
    monkeypatch.setattr(mqtt_service, "publish_gateway_down", down_mock)

    auth = await assign_walk_in("CARD1", 1)
    await process_rfid_swipe("IN", "CARD1")
    await process_rfid_swipe("OUT", "CARD1")
    await confirm_payment(auth["session_id"])
    mqtt_service.publish_barrier_command.reset_mock()

    # Swipe 1, 2, 3 within 3 minutes -> EXIT_REOPEN -> OPEN_GATE
    for attempt in range(1, 4):
        res = await handle_gateway_rfid_swipe("CARD1", issue_mode=False)
        assert res["action"] == "EXIT_REOPEN"
        assert res["device_command"] == "OPEN_GATE"
        assert mqtt_service.publish_barrier_command.call_count == attempt

    # 4th swipe within 3 minutes -> exceeds EXIT_REOPEN_MAX -> DENY
    down_mock.reset_mock()
    res4 = await handle_gateway_rfid_swipe("CARD1", issue_mode=False)
    assert res4["action"] == "DENIED"
    assert res4["device_command"] == "DENY"
    down_mock.assert_called_once_with("DENY")

    # Verify 3 EXIT_REOPEN events logged
    async with db() as s:
        reopen_cnt = await s.scalar(
            select(func.count()).select_from(GateEvent).where(
                GateEvent.event_type == GateEventType.EXIT_REOPEN.value,
                GateEvent.session_id == auth["session_id"],
            )
        )
        assert reopen_cnt == 3

    # After 3 minutes (issue_mode OFF) -> DENY
    down_mock.reset_mock()
    res_late = await handle_gateway_rfid_swipe(
        "CARD1",
        issue_mode=False,
        now=utc_now() + timedelta(minutes=settings.EXIT_REOPEN_WINDOW_MINUTES + 1),
    )
    assert res_late["action"] == "DENIED"
    assert res_late["device_command"] == "DENY"
    down_mock.assert_called_once_with("DENY")


# ------------------------------------------------------------------ A3 (Issue Mode)
async def test_a3_issue_mode_and_staff_only_ws(db, monkeypatch):
    down_mock = Mock(return_value=True)
    monkeypatch.setattr(mqtt_service, "publish_gateway_down", down_mock)

    # 0. RFID_SCANNED must NOT be in PUBLIC_EVENTS
    assert "RFID_SCANNED" not in PUBLIC_EVENTS

    # 1. BLOCKED -> DENY (even with issue_mode ON)
    down_mock.reset_mock()
    r_blocked = await handle_gateway_rfid_swipe("BLOCKED", issue_mode=True)
    assert r_blocked["action"] == "BLOCKED"
    assert r_blocked["card_status"] == "BLOCKED"
    assert r_blocked["device_command"] == "DENY"
    down_mock.assert_called_once_with("DENY")

    # 2. DENIED when issue_mode OFF for unknown and idle ACTIVE card
    down_mock.reset_mock()
    r_unknown_off = await handle_gateway_rfid_swipe("BRANDNEW99", issue_mode=False)
    assert r_unknown_off["action"] == "DENIED"
    assert r_unknown_off["device_command"] == "DENY"
    down_mock.assert_called_once_with("DENY")
    async with db() as s:
        assert await s.scalar(select(RfidCard).where(RfidCard.card_uid == "BRANDNEW99")) is None

    # 3. A new card and an idle registered card both enter on the first scan.
    down_mock.reset_mock()
    r_new = await handle_gateway_rfid_swipe("BRANDNEW99", issue_mode=True)
    assert r_new["action"] == "GATE_FLOW"
    assert r_new["card_status"] == "IN_USE"
    assert r_new["newly_registered"] is True
    assert r_new["device_command"] == "OPEN_GATE"
    r_existing = await handle_gateway_rfid_swipe("CARD2", issue_mode=True)
    assert r_existing["newly_registered"] is False
    assert r_existing["gate"] == "IN"
    assert r_existing["device_command"] == "OPEN_GATE"

    # 4. Exit swipe works even if the guard has left Check-in: LCD shows the fee, gate stays closed.
    r_out = await handle_gateway_rfid_swipe("CARD2")
    assert r_out["action"] == "GATE_FLOW"
    assert r_out["gate"] == "OUT"
    assert r_out["device_command"] == f"FEE:{settings.HOURLY_RATE}"
    assert r_out["total_fee"] == settings.HOURLY_RATE
    assert r_out["session_id"] == r_existing["session_id"]
    assert mqtt_service.publish_barrier_command.call_count == 2
    down_mock.assert_called_once_with(f"FEE:{settings.HOURLY_RATE}")

    # 5. Collecting the fee opens the exit gate. Afterwards the grace window still works.
    await confirm_payment(r_out["session_id"])
    assert mqtt_service.publish_barrier_command.call_count == 3
    mqtt_service.publish_barrier_command.assert_called_with(gate="OUT", action="OPEN", duration_seconds=5)
    r_reopen = await handle_gateway_rfid_swipe("CARD2")
    assert r_reopen["action"] == "EXIT_REOPEN"
    assert r_reopen["device_command"] == "OPEN_GATE"

    # Verify ConnectionManager per-connection ISSUE_MODE & auto-cleanup on disconnect
    fake_ws = object()
    ws_manager.staff.append(fake_ws)
    try:
        assert ws_manager.is_issue_mode_active is False
        ws_manager.set_issue_mode(fake_ws, True)
        assert ws_manager.is_issue_mode_active is True
        ws_manager.disconnect(fake_ws)
        assert ws_manager.is_issue_mode_active is False
    finally:
        if fake_ws in ws_manager.staff:
            ws_manager.staff.remove(fake_ws)


# ------------------------------------------------------------------ A4 (F3 Command Queue)
async def test_a4_command_queue_prioritizes_open_gate_and_spaces_150ms(monkeypatch):
    svc = MQTTService()
    monkeypatch.setattr(settings, "GATEWAY_CMD_INTERVAL_MS", 150)

    sent_log: list[tuple[str, float]] = []

    def fake_send(cmd: str) -> bool:
        sent_log.append((cmd, time.monotonic()))
        return True

    monkeypatch.setattr(svc, "_send_gateway_down_now", fake_send)
    svc.set_event_loop(asyncio.get_running_loop())

    try:
        # Enqueue 5 commands synchronously; OPEN_GATE is last in burst but must go FIRST
        for cmd in ["RESERVE:1", "RESERVE:2", "CANCEL:3", "FEE:10000", "OPEN_GATE"]:
            svc.publish_gateway_down(cmd)

        # Wait until all 5 commands are dispatched
        deadline = time.monotonic() + 2.0
        while len(sent_log) < 5 and time.monotonic() < deadline:
            await asyncio.sleep(0.02)

        assert [c for c, _ in sent_log] == ["OPEN_GATE", "FEE:10000", "RESERVE:1", "RESERVE:2", "CANCEL:3"]
        for i in range(1, len(sent_log)):
            gap_ms = (sent_log[i][1] - sent_log[i - 1][1]) * 1000.0
            assert gap_ms >= 140.0, f"Expected >=150ms gap, got {gap_ms:.1f}ms"
    finally:
        await svc.stop_command_worker()


# ------------------------------------------------------------------ A5 (N4) & A6 (N5, N9, N3)
async def test_a5_a6_hw_index_validation_readonly_slots_and_no_redundant_led(client, db):
    tokens = await _seed_users(db)

    # GET /api/slots is read-only (does not bump ParkingControl.revision)
    async with db() as s:
        rev_before = (await s.get(ParkingControl, 1)).revision
    res_slots = await client.get("/api/slots")
    assert res_slots.status_code == 200
    assert res_slots.json()[0]["hw_index"] == 1
    assert res_slots.json()[0]["distance_measured"] is False
    async with db() as s:
        rev_after = (await s.get(ParkingControl, 1)).revision
    assert rev_after == rev_before

    # POST /api/slots validates hw_index within 1..SLOT_COUNT (default 3)
    bad_hi = await client.post(
        "/api/slots",
        headers=tokens["admin"],
        json={"code": "A4", "hw_index": 4},
    )
    assert bad_hi.status_code == 422

    dup_hw = await client.post(
        "/api/slots",
        headers=tokens["admin"],
        json={"code": "A1_DUP", "hw_index": 1},
    )
    assert dup_hw.status_code == 409

    ok_slot = await client.post(
        "/api/slots",
        headers=tokens["admin"],
        json={"code": "A3", "hw_index": 3, "sensor_id": "HCSR04_03"},
    )
    assert ok_slot.status_code == 200
    assert ok_slot.json()["hw_index"] == 3

    # A5: Distance-only update must NOT emit publish_led_command (RESERVE/CANCEL)
    mqtt_service.publish_led_command.reset_mock()
    await mqtt_service._update_slot_distance_only(1, 42.0)
    mqtt_service.publish_led_command.assert_not_called()
    ws_manager.broadcast.assert_awaited()
    last_event_kind = ws_manager.broadcast.await_args_list[-1].args[0]
    assert last_event_kind == "SLOT_DISTANCE"


# ------------------------------------------------------------------ A7 (N15, N16)
async def test_a7_slots_dedup_and_distance_format(db):
    async with db() as s:
        rev_start = (await s.get(ParkingControl, 1)).revision

    # Send the exact same SLOTS 10 times -> only 1 DB write (revision increments by 1)
    for _ in range(10):
        await mqtt_service._handle_gateway_text("parking/gate/up", "SLOTS:0,0")
    async with db() as s:
        rev_after = (await s.get(ParkingControl, 1)).revision
    assert rev_after == rev_start + 1

    # Old format sets distance_measured = False
    await mqtt_service._handle_gateway_text("parking/gate/up", "SLOTS:2,0")
    async with db() as s:
        s1 = await s.get(Slot, 1)
        assert s1.status == SlotStatus.OCCUPIED
        assert s1.distance_measured is False

    # New format with distance (999 = measurement error -> distance_measured = False)
    await mqtt_service._handle_gateway_text("parking/gate/up", "SLOTS:2,0;9,999")
    async with db() as s:
        s1 = await s.get(Slot, 1)
        s2 = await s.get(Slot, 2)
        assert s1.distance_cm == 9.0
        assert s1.distance_measured is True
        assert s2.distance_measured is False


# ------------------------------------------------------------------ A8 (F4, N7)
async def test_a8_usb_ignored_when_mqtt_online_and_2s_rfid_dedup(db, monkeypatch):
    down_mock = Mock(return_value=True)
    monkeypatch.setattr(mqtt_service, "publish_gateway_down", down_mock)
    monkeypatch.setattr(settings, "RFID_DEDUP_SECONDS", 2.0)

    # 1. Duplicate RFID swipe within 2 seconds is ignored (only 1 command sent)
    await mqtt_service._handle_gateway_text("parking/gate/up", "RFID:CARD1")
    await mqtt_service._handle_gateway_text("parking/gate/up", "RFID:CARD1")
    assert down_mock.call_count == 1

    # 2. When MQTT gateway is online, USB Serial lines for RFID/SLOTS are ignored
    mqtt_service.loop = asyncio.get_running_loop()
    mqtt_service.mqtt_gateway_online = True
    mqtt_service.mqtt_gateway_last_seen = utc_now()
    down_mock.reset_mock()
    mqtt_service._process_serial_line("[RFID] Quet the thanh cong - UID: CARD2")
    mqtt_service._process_serial_line("SLOTS:2,2")
    await asyncio.sleep(0.05)
    down_mock.assert_not_called()
    async with db() as s:
        assert (await s.get(Slot, 1)).status == SlotStatus.AVAILABLE


# ------------------------------------------------------------------ B1 (N10), B2 (U19), B3 (U14), B4 (U13), B6 (N3)
async def test_b1_b2_b3_b4_b6_config_admin_bookings_profile_utc_z_and_readonly(client, db):
    tokens = await _seed_users(db)

    # B1: GET /api/config works publicly without auth
    cfg = await client.get("/api/config")
    assert cfg.status_code == 200
    assert cfg.json() == {
        "hourly_rate": settings.HOURLY_RATE,
        "booking_expiration_minutes": settings.BOOKING_EXPIRATION_MINUTES,
        "entry_authorization_minutes": settings.ENTRY_AUTHORIZATION_MINUTES,
        "slot_count": settings.SLOT_COUNT,
        "exit_reopen_window_minutes": settings.EXIT_REOPEN_WINDOW_MINUTES,
    }

    # B3: PATCH /api/auth/me updates name and phone
    bad_phone = await client.patch("/api/auth/me", headers=tokens["user"], json={"phone": "abc"})
    assert bad_phone.status_code == 422
    upd = await client.patch(
        "/api/auth/me",
        headers=tokens["user"],
        json={"name": "Nguyen Van Moi", "phone": "0933 445 566"},
    )
    assert upd.status_code == 200
    assert upd.json()["name"] == "Nguyen Van Moi"
    assert upd.json()["phone"] == "0933445566"
    me = await client.get("/api/auth/me", headers=tokens["user"])
    assert me.json()["name"] == "Nguyen Van Moi"
    assert me.json()["created_at"].endswith("Z")

    # Create 2 bookings for testing B2 & B6
    b1 = await client.post(
        "/api/bookings",
        headers=tokens["user"],
        json={"slot_id": 1, "license_plate": "30A-123.45"},
    )
    b2 = await client.post(
        "/api/bookings",
        headers=tokens["user2"],
        json={"slot_id": 2, "license_plate": "29B-999.99"},
    )
    assert b1.status_code == 200 and b2.status_code == 200
    b1_id = b1.json()["id"]

    # B6: GET /api/bookings/{id} and GET /api/bookings/me are read-only
    async with db() as s:
        rev_before = (await s.get(ParkingControl, 1)).revision
    g1 = await client.get(f"/api/bookings/{b1_id}", headers=tokens["user"])
    gm = await client.get("/api/bookings/me", headers=tokens["user"])
    assert g1.status_code == 200 and gm.status_code == 200
    assert g1.json()["created_at"].endswith("Z")
    assert g1.json()["expires_at"].endswith("Z")
    async with db() as s:
        rev_after = (await s.get(ParkingControl, 1)).revision
    assert rev_after == rev_before

    # B2: GET /api/bookings is admin-only
    assert (await client.get("/api/bookings", headers=tokens["user"])).status_code == 403
    assert (await client.get("/api/bookings", headers=tokens["guard"])).status_code == 403

    all_b = await client.get("/api/bookings?limit=1&offset=0", headers=tokens["admin"])
    assert all_b.status_code == 200
    data = all_b.json()
    assert data["total"] == 2
    assert len(data["items"]) == 1
    assert "qr_code_token" not in data["items"][0]
    assert "qr_code_base64" not in data["items"][0]
    assert data["items"][0]["created_at"].endswith("Z")
    assert data["items"][0]["user_name"] == "Khach Hai"

    # Filter by q (plate) + status
    filt = await client.get("/api/bookings?q=30A-123&status=PENDING", headers=tokens["admin"])
    assert filt.status_code == 200
    assert filt.json()["total"] == 1
    assert filt.json()["items"][0]["id"] == b1_id


# ------------------------------------------------------------------ B5 (N6 SQL Reports)
async def test_b5_sql_reports_date_filters_and_noshow_definition(client, db):
    tokens = await _seed_users(db)

    # 1. Booking 1: EXPIRED (no-show #1)
    b_exp = await create_booking("0901111111", 1, user_id=tokens["objs"]["user"].id)
    async with db.begin() as s:
        (await s.get(Booking, b_exp["id"])).expires_at = utc_now() - timedelta(seconds=1)
    await check_expired_bookings()

    # 2. Booking 2: VERIFIED then entry authorization expired (no-show #2)
    b_auth_exp = await create_booking("0901111111", 1, user_id=tokens["objs"]["user"].id)
    v = await verify_booking_and_assign_rfid(b_auth_exp["qr_code_token"], "CARD1")
    async with db.begin() as s:
        (await s.get(ParkingSession, v["session_id"])).authorized_until = utc_now() - timedelta(seconds=1)
    await check_expired_bookings()

    # 3. Booking 3: full completed & paid session (60 minutes duration)
    b_ok = await create_booking("0902222222", 2, user_id=tokens["objs"]["user2"].id)
    v2 = await verify_booking_and_assign_rfid(b_ok["qr_code_token"], "CARD2")
    await process_rfid_swipe("IN", "CARD2")
    async with db.begin() as s:
        (await s.get(ParkingSession, v2["session_id"])).time_in = utc_now() - timedelta(minutes=60)
    await process_rfid_swipe("OUT", "CARD2")
    await confirm_payment(v2["session_id"], actor_id=tokens["objs"]["guard"].id)

    # Verify summary: 3 bookings total -> 2 no-shows (1 EXPIRED + 1 entry-expired) => 66.7%
    summary = (await client.get("/api/reports/summary", headers=tokens["admin"])).json()
    assert summary["total_bookings"] == 3
    assert summary["expired_bookings"] == 1
    assert summary["entry_expired_bookings"] == 1
    assert summary["no_show_rate"] == 66.7
    assert summary["total_revenue"] >= settings.HOURLY_RATE
    assert summary["avg_parking_minutes"] >= 59.0

    # Date filter far in the past -> ALL filtered metrics return 0
    empty_sum = (
        await client.get("/api/reports/summary?from=2020-01-01&to=2020-01-02", headers=tokens["admin"])
    ).json()
    assert empty_sum["total_revenue"] == 0
    assert empty_sum["total_sessions_count"] == 0
    assert empty_sum["avg_parking_minutes"] == 0.0
    assert empty_sum["total_bookings"] == 0

    # Revenue series (day / week / month) and traffic
    for grp in ("day", "week", "month"):
        rev = await client.get(f"/api/reports/revenue?days=7&group={grp}", headers=tokens["admin"])
        assert rev.status_code == 200
        assert sum(r["revenue"] for r in rev.json()) == summary["total_revenue"]

    traffic = await client.get("/api/reports/traffic?days=7", headers=tokens["admin"])
    assert traffic.status_code == 200
    assert sum(h["entries"] for h in traffic.json()) == 1

    # B4: Sessions & gate-events report timestamps end with 'Z'
    rep_sessions = (await client.get("/api/reports/sessions", headers=tokens["admin"])).json()
    paid_s = next(s for s in rep_sessions if s["id"] == v2["session_id"])
    assert paid_s["time_in"].endswith("Z")
    assert paid_s["paid_at"].endswith("Z")
    assert paid_s["time_out"].endswith("Z")

    rep_events = (await client.get("/api/reports/gate-events", headers=tokens["admin"])).json()
    assert len(rep_events) > 0
    assert rep_events[0]["created_at"].endswith("Z")


async def test_a3_ws_broadcast_isolates_rfid_scanned_to_staff_only():
    from app.api.websocket import ConnectionManager

    mgr = ConnectionManager()
    pub_ws = AsyncMock()
    staff_ws = AsyncMock()
    await mgr.connect(pub_ws, staff=False)
    await mgr.connect(staff_ws, staff=True)

    # RFID_SCANNED must go ONLY to staff, never public
    await mgr.broadcast("RFID_SCANNED", {"card_uid": "AA11BB22", "action": "ISSUE_CANDIDATE"})
    assert staff_ws.send_text.await_count == 1
    assert pub_ws.send_text.await_count == 0

    # SLOT_DISTANCE goes to both public and staff
    await mgr.broadcast("SLOT_DISTANCE", {"id": 1, "hw_index": 1, "distance_cm": 15.0, "distance_measured": True})
    assert staff_ws.send_text.await_count == 2
    assert pub_ws.send_text.await_count == 1

    # ISSUE_MODE flag per connection & auto-clear on disconnect
    mgr.set_issue_mode(staff_ws, True)
    assert mgr.is_issue_mode_active is True
    mgr.disconnect(staff_ws)
    assert mgr.is_issue_mode_active is False


async def test_mqtt_log_records_both_directions_for_admin_only(client, db, monkeypatch):
    tokens = await _seed_users(db)
    service = MQTTService()
    service.loop = Mock()
    monkeypatch.setattr("app.services.mqtt_service.asyncio.run_coroutine_threadsafe",
                        lambda coro, loop: (coro.close(), Mock())[1])
    service.client = Mock()
    service.client.publish.return_value = Mock(rc=0)
    service.is_connected = True

    service._on_message(None, None, Mock(topic="parking/gate/up", payload=b"RFID:A473C441"))
    service._send_gateway_down_now("OPEN_GATE")
    service.client.publish.return_value = Mock(rc=4)
    service._send_gateway_down_now("DENY")  # gửi lỗi thì không ghi là đã gửi
    log = service.recent_messages()
    assert [(m["direction"], m["topic"], m["payload"]) for m in log] == [
        ("DOWN", "parking/gate/down", "OPEN_GATE"),
        ("UP", "parking/gate/up", "RFID:A473C441"),
    ]
    for _ in range(300):
        service.record_message("UP", "parking/gate/up", "x" * 500)
    assert len(service.message_log) == 200
    assert len(service.recent_messages()[0]["payload"]) == 200

    mqtt_service.record_message("UP", "parking/gate/up", "BOOT")
    ok = await client.get("/api/gate/mqtt-log", headers=tokens["admin"])
    assert ok.status_code == 200 and ok.json()[0]["payload"] == "BOOT"
    assert (await client.get("/api/gate/mqtt-log", headers=tokens["guard"])).status_code == 403
    assert (await client.get("/api/gate/mqtt-log")).status_code == 401


async def test_slots_expose_booking_hold_time_without_customer_data(client, db):
    tokens = await _seed_users(db)
    booked = (await client.post("/api/bookings", json={"slot_id": 2}, headers=tokens["user"])).json()
    slots = {s["id"]: s for s in (await client.get("/api/slots")).json()}
    assert slots[2]["status"] == "RESERVED"
    assert slots[2]["reserved_until"] == booked["expires_at"]
    assert slots[1]["reserved_until"] is None
    assert "0901111111" not in json.dumps(slots)

    await client.post(f"/api/bookings/{booked['id']}/cancel", headers=tokens["user"])
    slots = {s["id"]: s for s in (await client.get("/api/slots")).json()}
    assert slots[2]["status"] == "AVAILABLE" and slots[2]["reserved_until"] is None


async def test_check_qr_reports_slot_without_changing_the_booking(client, db):
    tokens = await _seed_users(db)
    booked = (await client.post("/api/bookings", json={"slot_id": 2}, headers=tokens["user"])).json()
    body = {"qr_code_token": booked["qr_code_token"]}

    async def check(payload=body, who="guard"):
        return await client.post("/api/bookings/check-qr", json=payload, headers=tokens[who])

    assert (await check(who="user")).status_code == 403
    ok = await check()
    assert ok.status_code == 200
    assert ok.json() == {"booking_id": booked["id"], "slot_id": 2, "slot_code": booked["slot_code"],
                         "expires_at": booked["expires_at"]}
    assert (await check({"qr_code_token": "khong-ton-tai"})).status_code == 404
    async with db() as s:
        row = await s.get(Booking, booked["id"])
        assert row.status == BookingStatus.PENDING
        # Hết giờ nhưng bộ lập lịch chưa kịp quét
        row.expires_at = utc_now() - timedelta(seconds=1)
        await s.commit()
    assert (await check()).status_code == 410
