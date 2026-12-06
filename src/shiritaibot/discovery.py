"""Read new entries from official announcement feeds for the Proactive Loop."""

import asyncio
import html
import re
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree

from shiritaibot.core import EVENT_TITLE_LIMIT, ExternalEvent, fingerprint
from shiritaibot.core.errors import describe_error
from shiritaibot.core.logs import get_logger
from shiritaibot.i18n import Text
from shiritaibot.proactive import DISCOVERY_KIND, DISCOVERY_SOURCE
from shiritaibot.watch.probes import http

API_REFERENCES = {
    "https://openai.com/news/rss.xml": "https://developers.openai.com/api/docs/changelog.md",
    "https://deepmind.google/blog/rss.xml": "https://aistudio.google.com/docs/changelog.md",
}
FEED_LIMIT = 2 * 1024 * 1024
SEEN_LIMIT = 512
NEW_PER_POLL = 6
log = get_logger("model_discovery")


def clean_text(value: str, limit: int) -> str:
    text = re.sub(r"<[^>]*>", " ", html.unescape(value))
    return " ".join(text.split())[:limit]


def entries(text: str, feed_url: str) -> dict[str, dict[str, str]]:
    if re.search(r"<!\s*(DOCTYPE|ENTITY)\b", text, flags=re.IGNORECASE):
        raise ValueError("feed XML declarations for entities are unsupported")
    root = ElementTree.fromstring(text)
    if root.tag == "rss":
        nodes = root.findall("./channel/item")
    elif root.tag in {"feed", "{http://www.w3.org/2005/Atom}feed"}:
        nodes = root.findall("{*}entry")
    else:
        raise ValueError("expected an RSS or Atom feed")
    host = urlsplit(feed_url).hostname
    items = {}
    for node in nodes[:SEEN_LIMIT]:
        fields = {child.tag.rsplit("}", 1)[-1]: "".join(child.itertext()) for child in node}
        url = ""
        for link in node.findall("{*}link"):
            if link.get("rel", "alternate") == "alternate":
                url = link.get("href") or (link.text or "").strip()
                if url:
                    break
        if not url:
            continue
        url = urljoin(feed_url, url)
        parsed = urlsplit(url)
        if (parsed.scheme != "https" or parsed.username is not None or not parsed.hostname
                or not host or not (parsed.hostname == host or parsed.hostname.endswith("." + host))):
            continue
        title = clean_text(fields.get("title", ""), EVENT_TITLE_LIMIT)
        if title:
            items.setdefault(fingerprint([url.split("#", 1)[0]]), {
                "title": title,
                "url": url[:2048],
                "summary": clean_text(fields.get("description") or fields.get("summary", ""), 3000),
                "published": clean_text(fields.get("pubDate") or fields.get("published")
                                        or fields.get("updated", ""), 120),
            })
    return items


class AnnouncementDiscovery:
    def __init__(self, app):
        self.app = app

    def enabled(self):
        cfg = self.app.config.value
        return cfg.discovery.enabled and cfg.proactive.enabled and cfg.watch.enabled

    async def poll(self, provider: str, url: str):
        store = self.app.store
        key = fingerprint([url])
        saved = await store.get("discovery_feed", key)
        async with asyncio.timeout(20):
            observation = await http({"url": url}, (saved or {}).get("etag", ""), False,
                                     max_bytes=FEED_LIMIT)
        if observation.unchanged:
            return
        if observation.data["status"] != 200:
            raise ValueError(f"HTTP status {observation.data['status']}")
        items = entries(observation.data["text"], url)
        if not self.enabled() or self.app.config.value.discovery.feeds.get(provider) != url:
            return
        seen = (saved or {}).get("seen", [])
        if saved is None:
            # Existing announcements establish a baseline when enabling a feed.
            fresh = []
            accepted = list(items)
        else:
            known = set(seen)
            fresh = [item for item in reversed(items) if item not in known]
            accepted = fresh[:NEW_PER_POLL]
            for identity in accepted:
                entry = items[identity]
                await self.app.proactive.emit_discovery(ExternalEvent(
                    source=DISCOVERY_SOURCE, kind=DISCOVERY_KIND, dedup_key=identity,
                    title=entry["title"],
                    payload={"provider": provider, "feed_url": url, **entry,
                             "api_reference": API_REFERENCES.get(url, "")},
                ))
        await store.put("discovery_feed", key, {
            "etag": observation.cursor if len(fresh) <= len(accepted) else "",
            "seen": list(dict.fromkeys([*accepted, *seen]))[:SEEN_LIMIT],
        })

    async def tick(self):
        if not self.enabled():
            return
        for provider, url in self.app.config.value.discovery.feeds.items():
            if not self.enabled():
                return
            try:
                await self.poll(provider, url)
            except Exception as exc:
                log.warning(Text("discovery.feedFailed", provider=provider, reason=describe_error(exc)))

    async def run(self):
        while True:
            await self.tick()
            await asyncio.sleep(self.app.config.value.discovery.interval if self.enabled() else 30)
