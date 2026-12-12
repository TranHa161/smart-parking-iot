"""Gate flow hardening: close legacy PAID sessions, add slot hw_index/distance_measured, non-null total_fee.

- A1 (N1): đóng các phiên đang kẹt ở trạng thái PAID (time_out = paid_at, status = EXITED),
  trả thẻ RFID về ACTIVE (nếu không BLOCKED) và giải phóng slot RESERVED tương ứng.
- A6 (N5, N9): thêm slots.hw_index (duy nhất, gán theo thứ tự id) và slots.distance_measured.
- A10 (N11): đặt parking_sessions.total_fee NOT NULL DEFAULT 0 và cập nhật các dòng NULL thành 0.
"""
from alembic import op
import sqlalchemy as sa

revision = "004_gate_flow"
down_revision = "003_roles_reports"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    insp = sa.inspect(bind)

    # 1. Đóng các phiên PAID cũ (N1)
    paid_rows = bind.execute(
        sa.text("SELECT id, card_uid, slot_id FROM parking_sessions WHERE status = 'PAID'")
    ).fetchall()
    if paid_rows:
        bind.execute(
            sa.text(
                "UPDATE parking_sessions "
                "SET time_out = COALESCE(time_out, paid_at, CURRENT_TIMESTAMP), "
                "    status = 'EXITED' "
                "WHERE status = 'PAID'"
            )
        )
        card_uids = sorted({r[1] for r in paid_rows if r[1]})
        for uid in card_uids:
            still_active = bind.execute(
                sa.text(
                    "SELECT COUNT(*) FROM parking_sessions "
                    "WHERE card_uid = :uid AND time_out IS NULL"
                ),
                {"uid": uid},
            ).scalar()
            if not still_active:
                bind.execute(
                    sa.text(
                        "UPDATE rfid_cards SET status = 'ACTIVE' "
                        "WHERE card_uid = :uid AND status != 'BLOCKED'"
                    ),
                    {"uid": uid},
                )
        bind.execute(
            sa.text(
                "UPDATE slots SET status = 'AVAILABLE' "
                "WHERE status = 'RESERVED' "
                "  AND physical_occupied = :occ "
                "  AND NOT EXISTS ("
                "    SELECT 1 FROM parking_sessions ps "
                "    WHERE ps.slot_id = slots.id AND ps.time_out IS NULL"
                "  ) "
                "  AND NOT EXISTS ("
                "    SELECT 1 FROM bookings b "
                "    WHERE b.slot_id = slots.id AND b.status IN ('PENDING', 'VERIFIED')"
                "  )"
            ),
            {"occ": False},
        )

    # 2. Thêm slots.hw_index và slots.distance_measured (N5, N9, N16)
    slot_cols = {c["name"] for c in insp.get_columns("slots")}
    with op.batch_alter_table("slots") as batch:
        if "hw_index" not in slot_cols:
            batch.add_column(sa.Column("hw_index", sa.Integer(), nullable=True))
        if "distance_measured" not in slot_cols:
            batch.add_column(
                sa.Column("distance_measured", sa.Boolean(), nullable=False, server_default=sa.false())
            )

    existing_slots = bind.execute(sa.text("SELECT id FROM slots ORDER BY id ASC")).fetchall()
    for idx, (slot_id,) in enumerate(existing_slots, start=1):
        bind.execute(
            sa.text("UPDATE slots SET hw_index = :hw WHERE id = :sid AND hw_index IS NULL"),
            {"hw": idx, "sid": slot_id},
        )

    existing_indexes = {ix["name"] for ix in insp.get_indexes("slots")}
    with op.batch_alter_table("slots") as batch:
        batch.alter_column("hw_index", existing_type=sa.Integer(), nullable=False)
        if "uq_slots_hw_index" not in existing_indexes:
            batch.create_index("uq_slots_hw_index", ["hw_index"], unique=True)

    # 3. parking_sessions.total_fee NOT NULL DEFAULT 0 (N11)
    bind.execute(sa.text("UPDATE parking_sessions SET total_fee = 0 WHERE total_fee IS NULL"))
    with op.batch_alter_table("parking_sessions") as batch:
        batch.alter_column(
            "total_fee",
            existing_type=sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        )


def downgrade():
    with op.batch_alter_table("parking_sessions") as batch:
        batch.alter_column(
            "total_fee",
            existing_type=sa.Integer(),
            nullable=True,
            server_default=None,
        )
    with op.batch_alter_table("slots") as batch:
        batch.drop_index("uq_slots_hw_index")
        batch.drop_column("distance_measured")
        batch.drop_column("hw_index")
