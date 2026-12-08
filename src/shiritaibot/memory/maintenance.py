"""Daily memory upkeep (docs/MEMORY.md §10 P3). Nothing is ever hard-deleted."""

from __future__ import annotations

import asyncio
from datetime import date

from shiritaibot.core import ExternalEvent, now
from shiritaibot.core.errors import describe_error
from shiritaibot.core.logs import get_logger
from shiritaibot.i18n import Text, t
from shiritaibot.memory.backup import prune_snapshots
from shiritaibot.memory.inventory import entity_inventory
from shiritaibot.memory.longterm import MemoryManager, ref

log = get_logger("memory.log.maintenanceSource")
DAY = 86400
# Conflicts no conversation has touched for this long are asked about in a digest.
CONFLICT_IDLE = 14 * DAY


class MemoryMaintenance:
    def __init__(self, memory: MemoryManager, store, emit):
        self.memory, self.store, self.emit = memory, store, emit

    async def tick(self, *, force: bool = False) -> dict:
        last = await self.store.get("memory_maintenance", "last")
        stamp = now().timestamp()
        if not force and last and stamp - last["at"] < DAY:
            return {}
        await asyncio.to_thread(prune_snapshots, self.store.home, now().date())
        hygiene = await self.remind_hygiene(stamp)
        result = {"hygiene": hygiene, "conflicts": 0 if hygiene else await self.remind_conflicts(stamp)}
        await self.memory.judge.prune()
        await self.store.put("memory_maintenance", "last", {"at": stamp, **result})
        return result

    async def remind_hygiene(self, stamp: float) -> bool:
        last = await self.store.get("memory_maintenance", "hygiene")
        if last and stamp - last["at"] < CONFLICT_IDLE:
            return False
        conflicts = await self.store.query("SELECT count(*) AS n FROM mem_conflict WHERE status='open'")
        noisy = await entity_inventory(self.store, "noisy_aliases", 1, 0)
        stale = await entity_inventory(self.store, "candidates", 1, 0)
        if conflicts[0]["n"] <= 5 and not noisy["results"] and not stale["results"]:
            return False
        log.log(Text("memory.maintenance.hygiene"))
        if self.emit is not None:
            await self.emit(
                ExternalEvent(
                    source="memory",
                    kind="memory.hygiene",
                    dedup_key=f"hygiene:{date.today().isoformat()}",
                    title=t("memory.maintenance.hygiene"),
                    payload={"open_conflicts": conflicts[0]["n"], "how": t("memory.maintenance.review")},
                    urgency="low",
                )
            )
        await self.store.put("memory_maintenance", "hygiene", {"at": stamp})
        return True

    async def remind_conflicts(self, stamp: float) -> int:
        """Hand long-unasked conflicts to the Proactive Engine as one low-priority digest."""
        if self.emit is None:
            return 0
        rows = await self.memory.rows(
            "SELECT * FROM mem_conflict WHERE status='open' AND created<? "
            "AND (asked_at IS NULL OR asked_at<?) ORDER BY id LIMIT 10",
            (stamp - CONFLICT_IDLE, stamp - CONFLICT_IDLE),
        )
        if not rows:
            return 0
        await self.emit(
            ExternalEvent(
                source="memory",
                kind="memory.conflict",
                dedup_key=f"conflicts:{date.today().isoformat()}",
                title=t("memory.maintenance.questions", count=len(rows)),
                payload={
                    "how": t("memory.maintenance.howTo"),
                    "questions": [{"id": ref("c", row["id"]), "note": row["note"]} for row in rows],
                },
                urgency="low",
            )
        )
        marks = ",".join("?" * len(rows))
        await self.store.execute(
            f"UPDATE mem_conflict SET asked_at=? WHERE id IN ({marks})",
            (stamp, *(row["id"] for row in rows)),
        )
        return len(rows)

    async def run(self) -> None:
        while True:
            try:
                await self.tick()
            except Exception as exc:
                log.error(Text("memory.log.maintenanceError", name=describe_error(exc)), exc=exc)
            await asyncio.sleep(3600)
