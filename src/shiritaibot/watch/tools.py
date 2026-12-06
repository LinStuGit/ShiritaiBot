from shiritaibot.core import Tool
from shiritaibot.tools import schema
from shiritaibot.watch.models import WatchItem
from shiritaibot.watch.probes import SCHEMAS


def watch_tools(app):
    definition = WatchItem.model_json_schema()
    key = {"type": "string", "minLength": 1}
    sample = {
        **definition,
        "properties": {
            **definition["properties"],
            "state": {"type": "object"},
            "data": {"type": "object"},
        },
    }
    changes = {**definition, "required": []}
    update_schema = schema(
        {"id": key, "changes": changes, "status": {"enum": ["active", "paused"]}}, ["id"]
    )
    # JSON Schema references resolve against the document root.
    update_schema["$defs"] = changes.pop("$defs")

    def permission_target(probe):
        if probe and probe["type"] == "command":
            return app.registry.tools.get("shell")
        if probe and probe["type"] == "tool":
            return app.registry.tools.get(probe.get("params", {}).get("tool_name", ""))
        return None

    def target_for_definition(args):
        return permission_target(args.get("probe"))

    def target_for_update(args):
        return permission_target(args.get("changes", {}).get("probe"))

    async def probes(ctx, args):
        if ctx.watch_discovery_event:
            return {"http": {"schema": SCHEMAS["http"], "min_interval": 900, "snapshot": True}}
        return app.watch.probes.describe(ctx)

    async def test(ctx, args):
        item = WatchItem.model_validate(
            {k: v for k, v in args.items() if k in WatchItem.model_fields}
        )
        return await app.watch.test(item, ctx, args.get("state"), args.get("data"))

    async def create(ctx, args):
        return await app.watch.create(WatchItem.model_validate(args), ctx)

    async def listing(ctx, args):
        return await app.watch.list(ctx.session)

    async def update(ctx, args):
        return await app.watch.update(args["id"], args.get("changes", {}), ctx, args.get("status"))

    async def delete(ctx, args):
        return await app.watch.update(args["id"], {}, ctx, "cancelled")

    entries = [
        ("probes", probes, schema({}), "safe"),
        ("list", listing, schema({}), "safe"),
        ("test", test, sample, "normal"),
        ("create", create, definition, "normal"),
        ("update", update, update_schema, "normal"),
        ("delete", delete, schema({"id": key}, ["id"]), "normal"),
    ]
    return [
        Tool(
            f"watch_{name}",
            f"watch.tools.{name}",
            params,
            handler,
            risk,
            tier="deferred",
            category="watch",
            permission_target={
                "test": target_for_definition,
                "create": target_for_definition,
                "update": target_for_update,
            }.get(name),
            timeout=None,
            available=lambda ctx, name=name: (
                name in {"probes", "test", "create"} and app.watch.discovery_context(ctx)
                if ctx.watch_discovery_event else ctx.owner
                and not (ctx.background or ctx.subagent_run or ctx.routine_event)
                and getattr(app.config.value, "watch", None) is not None
                and app.config.value.watch.enabled
            ),
        )
        for name, handler, params, risk in entries
    ]
