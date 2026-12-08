"""Paged, read-only inventories for memory maintenance."""

import json

from shiritaibot.core import now

LONG_ALIAS = 40
CANDIDATE_IDLE = 90 * 86400


def page(rows: list[dict], limit: int, offset: int) -> dict:
    return {"results": rows[:limit], "next_offset": offset + limit if len(rows) > limit else None}


async def entity_inventory(store, view: str, limit: int, offset: int) -> dict:
    if view == "candidates":
        rows = await store.query(
            "SELECT 'e'||id AS id,name,kind,seen_count,COALESCE(last_seen,created) AS last_seen "
            "FROM mem_entity WHERE status='candidate' AND role='' AND COALESCE(last_seen,created)<=? "
            "ORDER BY COALESCE(last_seen,created),id LIMIT ? OFFSET ?",
            (now().timestamp() - CANDIDATE_IDLE, limit + 1, offset),
        )
    else:
        # Include canonical names when detecting an alias shared by two live entities.
        rows = await store.query(
            """
            WITH live AS (SELECT id,name FROM mem_entity WHERE status!='archived'),
            aliases AS (SELECT a.* FROM mem_alias a JOIN live ON live.id=a.entity),
            names AS (
                SELECT id,casefold(name) AS name FROM live UNION
                SELECT entity,casefold(alias) FROM aliases
            ), shared AS (SELECT name FROM names GROUP BY name HAVING count(*)>1),
            flagged AS (
                SELECT entity,alias,length(alias)>? OR s.name IS NOT NULL AS abnormal
                FROM aliases LEFT JOIN shared s ON s.name=casefold(alias)
            ), ranked AS (
                SELECT *,row_number() OVER (PARTITION BY entity ORDER BY abnormal DESC,
                    length(alias) DESC,alias) AS position FROM flagged
            )
            SELECT 'e'||live.id AS id,live.name,count(*) AS alias_count,
                json_group_array(substr(alias,1,60)) FILTER (WHERE position<=3) AS samples
            FROM ranked JOIN live ON live.id=entity GROUP BY live.id
            HAVING count(*)>=5 OR max(abnormal) ORDER BY alias_count DESC,live.id LIMIT ? OFFSET ?
            """,
            (LONG_ALIAS, limit + 1, offset),
        )
        for row in rows:
            row["samples"] = json.loads(row["samples"])
    return page(rows, limit, offset)
