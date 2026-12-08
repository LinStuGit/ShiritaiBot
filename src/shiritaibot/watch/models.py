from __future__ import annotations

from typing import Any, Literal
from zoneinfo import ZoneInfo

from croniter import croniter
from pydantic import AwareDatetime, Field, model_validator

from shiritaibot.core import Model


class WatchProbe(Model):
    type: str
    params: dict[str, Any] = Field(default_factory=dict)


class WatchSemantic(Model):
    condition: str = Field(min_length=1, max_length=1000)
    min_confidence: float = Field(default=0.7, ge=0.5, le=1)


class WatchSchedule(Model):
    interval: int | None = Field(default=None, ge=1)
    cron: str = ""
    timezone: str = "Asia/Shanghai"

    @model_validator(mode="after")
    def valid(self):
        ZoneInfo(self.timezone)
        if self.cron and (
            self.interval or len(self.cron.split()) != 5 or not croniter.is_valid(self.cron)
        ):
            raise ValueError("choose interval or five-field cron")
        return self


class WatchItem(Model):
    title: str = Field(min_length=1, max_length=200)
    instructions: str = Field(min_length=1, max_length=4000)
    probe: WatchProbe
    script: str = Field(default="", max_length=4000)
    semantic: WatchSemantic | None = None
    schedule: WatchSchedule | None = None
    fire_on_initial: bool = Field(
        default=False, description="Allow a snapshot to trigger while establishing a new baseline."
    )
    repeat: Literal["once", "every"] = "once"
    cooldown: int = Field(default=0, ge=0)
    expires_at: AwareDatetime | None = Field(default=None, description="Null means no expiry.")
    max_fires: int | None = Field(default=None, ge=1)
    notify: Literal["always", "judge"] = "always"
    urgency: Literal["normal", "high", "critical"] = "normal"


class Observation(Model):
    data: dict[str, Any]
    default_triggered: bool = False
    cursor: str = ""
    event_id: str = ""
    unchanged: bool = False
