"""Pixel-avatar animation prototypes for a future ShiritaiBot TUI.

The character is the ShiritaiBot icon girl (dark purple bob, blue eyes, lavender
hair balls, hair clip, blue hoodie) drawn as a chunky flat-colour chibi sprite.
Each terminal cell shows two vertical pixels with the half-block character, so a
22x18 pixel canvas takes 22 columns x 9 rows.

Usage (a truecolor terminal such as Windows Terminal is recommended):
    uv run python scripts/tui_avatar_preview.py               # gallery, all animations
    uv run python scripts/tui_avatar_preview.py hop flower    # play the named ones
    uv run python scripts/tui_avatar_preview.py --list
    uv run python scripts/tui_avatar_preview.py --export .local/tui-avatar   # GIF/PNG previews
    uv run python scripts/tui_avatar_preview.py --web web/public/avatar   # WebUI/desktop sprite sheet
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
import time
from collections.abc import Iterable
from dataclasses import dataclass

W, H = 22, 18  # canvas in pixels; terminal size is W columns x H/2 rows
GROUND_Y = 17  # shadow row
CY = 3  # default top row of the 14-pixel-tall character

PALETTE: dict[str, str] = {
    "H": "#3b2c66",  # hair, deep purple
    "h": "#5f4ba6",  # hair shine
    "S": "#ffe4d0",  # skin
    "B": "#ff9fb2",  # blush
    "E": "#3a8dff",  # eyes, blue
    "K": "#1d1830",  # dark lines, shoes
    "M": "#c4506a",  # mouth
    "R": "#ff8fa3",  # tongue
    "L": "#b39cff",  # lavender hair ball, one pixel per side
    "C": "#eef6ff",  # white cat clip
    "P": "#ff9cc8",  # pink clip
    "O": "#3b8eea",  # hoodie
    "o": "#2b6fcf",  # hoodie shade
    "D": "#f3efe6",  # drawstrings
    "G": "#c9cdd6",  # laptop lid
    "g": "#8d93a3",  # laptop base
    "W": "#ffffff",  # white, bubbles
    "Y": "#ffd35c",  # sparkles, flower centre
    "F": "#ff7eb6",  # flower petals
    "V": "#5fd06b",  # leaves
    "T": "#d9774a",  # flower pot
    "A": "#8fd3ff",  # water
    "N": "#4fb59b",  # watering can
    "Z": "#c8b8ff",  # zzz
    "X": "#4a4560",  # ground shadow
    "Q": "#8a5a3c",  # glasses frame
    "y": "#e0a52c",  # hard hat brim
}

# 14 x 14 chibi, facing the viewer.
FRONT = [
    "....HHHHHH....",
    "..HHHHHhhHHH..",
    ".LHHHhhHHHCHL.",
    ".HHHHHHHHHPHH.",
    ".HHHHHHSHHHHH.",
    ".HHSESSSSESHH.",
    ".HhSESSSSESHH.",
    ".HHBSSMMSSBhH.",
    "..HSSSSSSSSH..",
    "..HOOOOOOOOH..",
    "..OOODOODOOO..",
    "..SOOOOOOOOS..",
    "...OOOOOOOO...",
    "....KK..KK....",
]

# Facing right; mirror it for facing left.
SIDE = [
    "....HHHHHH....",
    "..HHHHHhhHH...",
    ".LHHhhHHHHCH..",
    ".HHHHHHHHHPHH.",
    ".HHHHHHHHHHHH.",
    ".HHHHHHHSSESS.",
    ".HhHHHHHSSESS.",
    ".HHHHHHHSBSSM.",
    "..HHHHHHSSSS..",
    "..HHHOOOOO....",
    "....OOOOOD....",
    "....OOSOOO....",
    "....OOOOOO....",
    ".....KKKK.....",
]

BACK = [
    "....HHHHHH....",
    "..HHHhhHHHHH..",
    ".LHCHHHhhHHHL.",
    ".HHPHHHHHHHHH.",
    ".HHHHHHHHHHHH.",
    ".HHHHHHHHHHHH.",
    ".HHHHHHHHHHhH.",
    ".HhHHHHHHHHHH.",
    "..HHHHHHHHHH..",
    "..HOooooooOH..",
    "..OOooooooOO..",
    "..SOOOOOOOOS..",
    "...OOOOOOOO...",
    "....KK..KK....",
]

Edits = dict[tuple[int, int], str]

# Each eye is a 4x2 window over the face (left cols 3-6, right cols 7-10, rows 5-6).
# Open eyes are single vertical 2-pixel bars at cols 4 and 9. Patterns are (left, right).
EYE_PATTERNS: dict[str, tuple[tuple[str, str], tuple[str, str]]] = {
    "open": (("SESS", "SESS"), ("SSES", "SSES")),
    "closed": (("SSSS", "SKKS"), ("SSSS", "SKKS")),
    "happy": (("SKSS", "KSKS"), ("SSKS", "SKSK")),  # ^ ^
    "sleep": (("SSSS", "KKKS"), ("SSSS", "SKKK")),  # - -
    "down": (("SSSS", "SESS"), ("SSSS", "SSES")),  # half-lidded, focused
    "up": (("SESS", "SSSS"), ("SSES", "SSSS")),
    "right": (("SSES", "SSES"), ("SSSE", "SSSE")),
    "left": (("ESSS", "ESSS"), ("SESS", "SESS")),
    "wink": (("SESS", "SESS"), ("SSSS", "SKKS")),
}


def _eye_edits(left: tuple[str, str], right: tuple[str, str]) -> Edits:
    changes: Edits = {}
    for x0, rows in ((3, left), (7, right)):
        for dy, row in enumerate(rows):
            for dx, ch in enumerate(row):
                changes[(x0 + dx, 5 + dy)] = ch
    return changes


EYES: dict[str, Edits] = {name: _eye_edits(*pattern) for name, pattern in EYE_PATTERNS.items()}

MOUTHS: dict[str, Edits] = {
    "smile": {},
    "open": {(6, 7): "M", (7, 7): "M", (6, 8): "R", (7, 8): "R"},
    "small": {(6, 7): "S", (7, 7): "M"},
}

ARMS: dict[str, Edits] = {
    "down": {},
    "up": {(2, 11): ".", (11, 11): ".", (1, 10): "O", (1, 9): "S", (12, 10): "O", (12, 9): "S"},
    "wave1": {(11, 11): ".", (12, 10): "O", (12, 9): "S"},
    "wave2": {(11, 11): ".", (12, 10): "O", (13, 9): "S"},
    "pocket": {(2, 11): ".", (11, 11): ".", (5, 11): "S", (8, 11): "S"},
    "reach": {(11, 11): "O", (12, 11): "S"},
    "behind": {(11, 11): "."},
    "hold": {(2, 11): ".", (11, 11): ".", (3, 11): "S", (10, 11): "S"},  # both hands on a notebook
    "hold_left": {(2, 11): ".", (11, 11): ".", (3, 11): "S"},  # the right hand is a prop (pencil)
    "phone": {(2, 11): ".", (11, 11): ".", (4, 11): "S", (9, 11): "S"},  # both hands on a phone
}


def edit(sprite: list[str], changes: Edits) -> list[str]:
    rows = [list(r) for r in sprite]
    for (x, y), ch in changes.items():
        rows[y][x] = ch
    return ["".join(r) for r in rows]


def mirror(sprite: list[str]) -> list[str]:
    return [r[::-1] for r in sprite]


def ball_shift(dy: int) -> Edits:
    """Move the two hair balls up (-1) or down (+1) for a bit of follow-through."""
    changes: Edits = {}
    for x in (1, 12):
        changes[(x, 2)] = "."
        changes[(x, 2 + dy)] = "L"
    return changes


# Frames either side of each eye, joined by a bridge.
GLASSES: Edits = {
    **{(x, y): "Q" for x in (3, 5, 8, 10) for y in (5, 6)},
    (6, 5): "Q",
    (7, 5): "Q",
}


def girl(
    eyes: str = "open",
    mouth: str = "smile",
    arms: str = "down",
    balls: int = 0,
    glasses: bool = False,
) -> list[str]:
    sprite = FRONT
    for changes in (
        EYES[eyes],
        MOUTHS[mouth],
        ARMS[arms],
        ball_shift(balls) if balls else {},
        GLASSES if glasses else {},
    ):
        sprite = edit(sprite, changes)
    return sprite


# ---- props, in canvas coordinates -------------------------------------------------


def spr(*rows: str) -> list[str]:
    return list(rows)


SPARKLE = spr(".Y.", "YWY", ".Y.")
TWINKLE = spr("...", ".W.", "...")
LAPTOP_OPEN = spr(".GGGGGGGG.", ".GGGLLGGG.", ".GGGGGGGG.", "gggggggggg")
LAPTOP_CLOSED = spr("GGGG", "gggg")
POT = spr("TTTTT", ".TTT.")
CAN_UP = spr("....NN", "NNN.N.", "NNNN..", "NNN...")
CAN_POUR = spr("NNN...", "NNNN..", "NNN.N.", "....NN")
Z_SMALL = spr("ZZ.", ".Z.", ".ZZ")
Z_BIG = spr("ZZZZ", "...Z", "..Z.", ".Z..", "ZZZZ")
BUBBLE = spr(".WWWWW.", "WWWWWWW", ".WWWWW.")
HARD_HAT = spr("....YYYYYY....", "...YYWYYYYY...", ".yyyyyyyyyyyy.")  # 14 wide, over the hair
NOTEBOOK = spr("PPPPPP", "WWWWWW", "WWWWWW", "WWWWWW")
PHONE = spr("KKKK", "KWWK", "KWWK", "KKKK")
PHONE_TYPING = spr("KKKK", "KAWK", "KWWK", "KKKK")
MSG_IN = spr("WWWW", "WggW", "WWWW", "W...")
MSG_IN_HEART = spr("WWWW", "WFFW", "WWWW", "W...")
MSG_OUT = spr("AAAA", "AOOA", "AAAA", "...A")
MSG_TYPING = [spr("AAAA", "AKAA", "AAAA", "...A"), spr("AAAA", "AAKA", "AAAA", "...A")]
QUESTION = spr("YYY", "..Y", ".Y.", "...", ".Y.")
EXCLAIM = spr("Y", "Y", "Y", ".", "Y")
STICKER_SMILE = spr("WWWWWW", "WYYYYW", "WKYYKW", "WYYYYW", "WYMMYW", "WWWWWW")
STICKER_HEART = spr("WWWWWW", "WFWWFW", "WFFFFW", "WFFFFW", "WWFFWW", "WWWWWW")
STICKER_EDGE = spr("WW", "WW", "WW", "WW", "WW", "WW")
DOT = spr("W")

PLANT = [
    {(18, 13): "V", (20, 13): "V", (19, 14): "V"},
    {(19, 14): "V", (19, 13): "V", (19, 12): "V", (18, 13): "V", (20, 12): "V"},
    {(19, 14): "V", (19, 13): "V", (19, 12): "V", (18, 13): "V", (20, 12): "V", (19, 11): "F"},
    {
        (19, 14): "V",
        (19, 13): "V",
        (19, 12): "V",
        (18, 13): "V",
        (20, 12): "V",
        (19, 10): "Y",
        (18, 10): "F",
        (20, 10): "F",
        (19, 9): "F",
        (19, 11): "F",
    },
]


Pixels = list[list[str | None]]
Prop = tuple[list[str], int, int]


@dataclass(frozen=True)
class Frame:
    pixels: Pixels
    ms: int


def stamp(canvas: Pixels, sprite: list[str], x0: int, y0: int, max_y: int = H) -> None:
    for dy, row in enumerate(sprite):
        for dx, ch in enumerate(row):
            x, y = x0 + dx, y0 + dy
            if ch != "." and 0 <= x < W and 0 <= y < max_y:
                canvas[y][x] = ch


def dots(points: Edits) -> Prop:
    """Turn a {(x, y): colour} dict into a prop that stamps at the canvas origin."""
    rows = [["."] * W for _ in range(H)]
    for (x, y), ch in points.items():
        rows[y][x] = ch
    return ["".join(r) for r in rows], 0, 0


def frame(
    ms: int,
    sprite: list[str],
    cx: int,
    *,
    dy: int = 0,
    squash: bool = False,
    shadow: int = 8,
    clip: bool = False,
    props: Iterable[Prop] = (),
) -> Frame:
    canvas: Pixels = [[None] * W for _ in range(H)]
    if shadow:
        sx = cx + 7 - shadow // 2
        for x in range(sx, sx + shadow):
            canvas[GROUND_Y][x] = "X"
    max_y = GROUND_Y if clip else H  # clip: hide whatever is below the ground line
    if squash:  # legs fold away, body drops one pixel
        stamp(canvas, sprite[:-1], cx, CY + 1 + dy, max_y)
    else:
        stamp(canvas, sprite, cx, CY + dy, max_y)
    for prop, x, y in props:
        stamp(canvas, prop, x, y)
    return Frame(canvas, ms)


# ---- animations -------------------------------------------------------------------


def anim_appear() -> list[Frame]:
    """Rises up through the bottom line: hair, a cautious peek, then a pop and a happy landing."""
    cx = 4
    line = W  # the ground line spans the whole canvas while she is coming through it

    def rise(ms: int, dy: int, **kw) -> Frame:
        return frame(ms, girl(**kw), cx, dy=dy, shadow=line, clip=True)

    dust = dots({(cx + 2, 16): "W", (cx + 11, 16): "W"})
    dust_far = dots({(cx, 15): "W", (cx + 13, 15): "W"})
    return [
        frame(700, girl(), cx, dy=14, shadow=line, clip=True),  # just the line
        rise(160, 13),  # top of the head
        rise(160, 11),  # hair and hair balls
        rise(120, 10, balls=1),
        rise(500, 7, eyes="left"),  # peek
        rise(500, 7, eyes="right"),
        rise(110, 7, eyes="closed"),
        rise(260, 7),
        rise(90, 8, eyes="closed"),  # duck down a little, then...
        frame(
            80,
            girl(eyes="closed", arms="up", balls=1),
            cx,
            dy=2,
            shadow=line,
            clip=True,
            props=[dust],
        ),
        frame(
            130, girl(eyes="happy", mouth="open", arms="up"), cx, dy=-2, shadow=16, props=[dust_far]
        ),
        frame(90, girl(eyes="happy", mouth="open", arms="up", balls=-1), cx, dy=-1, shadow=10),
        frame(110, girl(eyes="happy", mouth="open"), cx, squash=True),
        frame(
            160,
            girl(eyes="happy", mouth="open", arms="up"),
            cx,
            props=[(TWINKLE, cx - 2, 4), (TWINKLE, cx + 12, 4)],
        ),
        frame(
            700,
            girl(eyes="happy", mouth="open", arms="up"),
            cx,
            props=[(SPARKLE, cx - 3, 3), (SPARKLE, cx + 13, 3)],
        ),
        frame(900, girl(), cx),
        frame(110, girl(eyes="closed"), cx),
        frame(700, girl(), cx),
    ]


def anim_idle() -> list[Frame]:
    cx = 4
    return [
        frame(1400, girl(), cx),
        frame(260, girl(balls=1), cx),
        frame(1000, girl(), cx),
        frame(110, girl(eyes="closed"), cx),
        frame(900, girl(), cx),
        frame(700, girl(eyes="right"), cx),
        frame(500, girl(eyes="left"), cx),
        frame(300, girl(), cx),
        frame(110, girl(eyes="closed"), cx),
    ]


def anim_hop() -> list[Frame]:
    """Two hops, then she lands and stands still again."""
    cx = 4
    one_hop = [
        frame(110, girl(eyes="closed"), cx, squash=True),
        frame(90, girl(arms="up", balls=1), cx, dy=-2, shadow=6),
        frame(150, girl(eyes="happy", mouth="open", arms="up"), cx, dy=-3, shadow=4),
        frame(90, girl(eyes="happy", mouth="open", arms="up", balls=-1), cx, dy=-1, shadow=6),
        frame(110, girl(), cx, squash=True),
    ]
    # The loop restarts on the standing frame, so the landing settles straight into it.
    return [frame(700, girl(), cx), *one_hop, frame(120, girl(), cx), *one_hop]


def anim_spin() -> list[Frame]:
    """Three turns on the spot, ending facing front in the plain standing pose."""
    cx = 4
    side, back, other = SIDE, BACK, mirror(SIDE)
    turn = [
        frame(110, side, cx),
        frame(110, back, cx),
        frame(110, other, cx),
        frame(110, girl(), cx),
    ]
    return [frame(800, girl(), cx), *turn * 3]


def anim_wave() -> list[Frame]:
    cx = 4
    frames = []
    for _ in range(3):
        frames.append(frame(200, girl(eyes="happy", mouth="open", arms="wave1"), cx))
        frames.append(frame(200, girl(eyes="happy", mouth="open", arms="wave2"), cx))
    return [*frames, frame(900, girl(), cx), frame(110, girl(eyes="closed"), cx)]


def anim_laptop() -> list[Frame]:
    cx = 4
    lid = (LAPTOP_OPEN, cx + 2, CY + 9)
    held = (LAPTOP_CLOSED, cx + 12, CY + 7)
    frames = [
        frame(600, girl(), cx),
        frame(450, girl(eyes="right", mouth="small", arms="behind"), cx),
        frame(
            160,
            girl(eyes="happy", mouth="open", arms="wave1"),
            cx,
            props=[held, (TWINKLE, cx + 15, CY + 4)],
        ),
        frame(
            500,
            girl(eyes="happy", mouth="open", arms="wave1"),
            cx,
            props=[held, (SPARKLE, cx + 15, CY + 4)],
        ),
        frame(300, girl(eyes="down"), cx, props=[lid]),
    ]
    for i in range(8):  # typing: hands take turns tapping the keyboard
        left = i % 2 == 0
        hand = cx + 2 if left else cx + 11
        spark = cx + 1 if left else cx + 12
        sprite = girl(eyes="down", mouth="small" if i % 4 < 2 else "smile", arms="down")
        sprite = edit(sprite, {(2 if left else 11, 11): "."})
        frames.append(
            frame(
                130,
                sprite,
                cx,
                props=[
                    lid,
                    dots({(hand, CY + 12): "S", (spark, CY + 10): "W"}),
                    dots({(cx + 6, CY + 10): "W", (cx + 7, CY + 10): "W"} if i in (3, 7) else {}),
                ],
            )
        )
    frames.append(
        frame(700, girl(eyes="happy", mouth="open"), cx, props=[lid, (SPARKLE, cx + 14, CY + 1)])
    )
    return frames


def anim_flower() -> list[Frame]:
    cx = 1
    pot = (POT, 17, 15)

    def plant(stage: int) -> Prop:
        return dots(PLANT[stage])

    drops = [{(18, 13): "A"}, {(19, 13): "A", (18, 14): "A"}, {(18, 13): "A", (19, 14): "A"}]
    frames = [
        frame(500, girl(), cx),
        frame(400, girl(eyes="down", arms="pocket"), cx),
        frame(
            160,
            girl(eyes="right", mouth="open", arms="reach"),
            cx,
            props=[pot, plant(0), (TWINKLE, 19, 10)],
        ),
        frame(
            500,
            girl(eyes="right", mouth="open", arms="reach"),
            cx,
            props=[pot, plant(0), (SPARKLE, 19, 10)],
        ),
        frame(
            160,
            girl(eyes="right", arms="wave1"),
            cx,
            props=[pot, plant(0), (CAN_UP, 13, 8), (TWINKLE, 17, 4)],
        ),
        frame(
            400,
            girl(eyes="right", arms="wave1"),
            cx,
            props=[pot, plant(0), (CAN_UP, 13, 8), (SPARKLE, 17, 4)],
        ),
    ]
    for i in range(6):
        frames.append(
            frame(
                150,
                girl(eyes="right", mouth="small", arms="wave1"),
                cx,
                props=[pot, plant(0), (CAN_POUR, 13, 9), dots(drops[i % 3])],
            )
        )
    frames += [
        frame(300, girl(eyes="right"), cx, props=[pot, plant(1)]),
        frame(300, girl(eyes="right", mouth="open"), cx, props=[pot, plant(2)]),
        frame(
            160,
            girl(eyes="happy", mouth="open", arms="up"),
            cx,
            props=[pot, plant(3), (TWINKLE, 19, 5)],
        ),
        frame(
            1100,
            girl(eyes="happy", mouth="open", arms="up"),
            cx,
            props=[pot, plant(3), (SPARKLE, 19, 5)],
        ),
    ]
    return frames


def anim_think() -> list[Frame]:
    cx = 3
    trail = dots({(14, 3): "W"})
    frames = []
    for n in range(4):
        dotset = {(16 + 2 * i, 1): "K" for i in range(n)}
        eyes = "up" if n % 2 == 0 else "right"
        frames.append(
            frame(
                450,
                girl(eyes=eyes, mouth="small"),
                cx,
                props=[trail, (BUBBLE, 15, 0), dots(dotset)],
            )
        )
    frames.append(
        frame(
            110,
            girl(eyes="closed", mouth="small"),
            cx,
            props=[trail, (BUBBLE, 15, 0), dots({(16, 1): "K", (18, 1): "K", (20, 1): "K"})],
        )
    )
    return frames


def anim_sleep() -> list[Frame]:
    cx = 3
    stages = [
        [(Z_SMALL, 17, 5)],
        [(Z_SMALL, 18, 3)],
        [(Z_BIG, 18, 0)],
        [(Z_BIG, 18, 0), (Z_SMALL, 17, 6)],
    ]
    return [
        frame(
            550,
            girl(eyes="sleep", mouth="small", balls=1 if i % 2 else 0),
            cx,
            squash=i % 2 == 1,
            props=stage,
        )
        for i, stage in enumerate(stages)
    ]


def anim_plan() -> list[Frame]:
    """Puts on glasses, takes out a notebook and writes a little to-do list."""
    cx = 4
    book_x, book_y = cx + 4, CY + 9
    book = (NOTEBOOK, book_x, book_y)
    frames = [
        frame(600, girl(), cx),
        frame(220, girl(eyes="closed", arms="wave1"), cx),
        frame(140, girl(arms="wave1", glasses=True), cx, props=[(TWINKLE, cx + 10, CY + 3)]),
        frame(450, girl(glasses=True), cx, props=[(SPARKLE, cx + 10, CY + 3)]),
        frame(110, girl(eyes="closed", glasses=True), cx),
        frame(140, girl(arms="hold", glasses=True), cx, props=[book, (TWINKLE, cx + 10, CY + 7)]),
        frame(400, girl(eyes="down", arms="hold", glasses=True), cx, props=[book]),
    ]
    written: Edits = {}
    items = [(book_y + 1, 4), (book_y + 3, 3)]  # (row, length): a bullet and a line of text
    for y, length in items:
        for i, x in enumerate(range(book_x + 1, book_x + 1 + length)):
            written[(x, y)] = "E" if i == 0 else "g"
            pencil = {(x + 1, y): "K", (x + 2, y - 1): "Y", (x + 3, y - 2): "S"}
            frames.append(
                frame(
                    140 if i else 240,
                    girl(eyes="down", mouth="small", arms="hold_left", glasses=True),
                    cx,
                    props=[book, dots(written), dots(pencil)],
                )
            )
    done = dots({**written, **{(book_x + 1, y): "V" for y, _ in items}})
    return [
        *frames,
        frame(300, girl(eyes="down", arms="hold", glasses=True), cx, props=[book, done]),
        frame(
            900,
            girl(mouth="open", arms="hold", glasses=True),
            cx,
            props=[book, done, (SPARKLE, cx + 11, CY + 7)],
        ),
    ]


def anim_build() -> list[Frame]:
    """Hard hat on, wrench out, and knocks a screw into the ground."""
    cx = 3
    ground = dots({(x, GROUND_Y): "X" for x in range(17, 22)})

    def screw(head_y: int) -> Prop:
        points: Edits = {(x, head_y): "g" for x in (18, 19, 20)}
        points.update({(19, y): "G" for y in range(head_y + 1, GROUND_Y)})
        return dots(points)

    def hat(dy: int = 0) -> Prop:
        return (HARD_HAT, cx, CY - 1 + dy)

    hx, hy = cx + 12, CY + 9  # raised hand (wave1)
    wrench_up = dots(
        {
            (hx + 1, hy - 1): "g",
            (hx + 2, hy - 2): "g",
            (hx + 2, hy - 3): "G",
            (hx + 3, hy - 3): "G",
            (hx + 4, hy - 3): "G",
            (hx + 2, hy - 4): "G",
            (hx + 4, hy - 4): "G",
        }
    )

    def wrench_down(head_y: int) -> Prop:
        # From the lowered hand (reach) down onto the screw head.
        x0, y0 = cx + 12, CY + 11
        y1 = head_y - 1
        points: Edits = {
            (x0 + 1, round(y0 + (y1 - y0) / 3)): "g",
            (x0 + 2, round(y0 + 2 * (y1 - y0) / 3)): "g",
        }
        points.update({(x, y1): "G" for x in (18, 19, 20)})
        return dots(points)

    def sparks(head_y: int) -> Prop:
        return dots({(17, head_y - 2): "Y", (21, head_y - 2): "Y", (21, head_y): "Y"})

    frames = [
        frame(500, girl(), cx, props=[ground, screw(13)]),
        frame(400, girl(eyes="right"), cx, props=[ground, screw(13)]),
        frame(90, girl(eyes="up"), cx, props=[ground, screw(13), hat(-5)]),
        frame(90, girl(eyes="up"), cx, props=[ground, screw(13), hat(-2)]),
        frame(110, girl(eyes="closed"), cx, squash=True, props=[ground, screw(13), hat(1)]),
        frame(140, girl(), cx, props=[ground, screw(13), hat(), (TWINKLE, cx + 11, CY - 2)]),
        frame(400, girl(), cx, props=[ground, screw(13), hat(), (SPARKLE, cx + 11, CY - 2)]),
        frame(300, girl(eyes="right", arms="behind"), cx, props=[ground, screw(13), hat()]),
        frame(
            400,
            girl(eyes="right", mouth="open", arms="wave1"),
            cx,
            props=[ground, screw(13), hat(), wrench_up, (SPARKLE, hx + 4, hy - 7)],
        ),
    ]
    for head, sunk in ((13, 14), (14, 15), (15, 16)):
        frames += [
            frame(
                260,
                girl(eyes="right", mouth="small", arms="wave1"),
                cx,
                props=[ground, screw(head), hat(), wrench_up],
            ),
            frame(
                70,
                girl(eyes="closed", arms="reach"),
                cx,
                props=[ground, screw(head), hat(), wrench_down(head)],
            ),
            frame(
                170,
                girl(eyes="closed", arms="reach"),
                cx,
                props=[ground, screw(sunk), hat(), wrench_down(sunk), sparks(sunk)],
            ),
        ]
    return [
        *frames,
        frame(
            160,
            girl(eyes="happy", mouth="open", arms="wave1"),
            cx,
            props=[ground, screw(16), hat(), wrench_up, (TWINKLE, 19, 13)],
        ),
        frame(
            900,
            girl(eyes="happy", mouth="open", arms="wave1"),
            cx,
            props=[ground, screw(16), hat(), wrench_up, (SPARKLE, 18, 12)],
        ),
    ]


def anim_chat() -> list[Frame]:
    """A message arrives: she reads it on her phone, types a reply and gets a heart back."""
    cx = 3
    phone_x, phone_y = cx + 5, CY + 9
    slots = [12, 7, 2, -3]  # bubble tops, newest at the bottom; older ones scroll up

    def chat(*messages: tuple[list[str], int]) -> list[Prop]:
        """Messages newest first, as (bubble, x)."""
        return [(bubble, x, slots[i]) for i, (bubble, x) in enumerate(messages)]

    def phone(typing: bool = False, dx: int = 0) -> Prop:
        return (PHONE_TYPING if typing else PHONE, phone_x + dx, phone_y)

    m_in, m_out, m_heart = (MSG_IN, 17), (MSG_OUT, 18), (MSG_IN_HEART, 17)
    buzz = dots({(phone_x - 2, phone_y + 1): "W", (phone_x + 5, phone_y + 1): "W"})

    def pose(ms: int, eyes: str, *props: Prop, mouth: str = "smile") -> Frame:
        return frame(ms, girl(eyes=eyes, mouth=mouth, arms="phone"), cx, props=props)

    frames = [
        frame(500, girl(), cx),
        pose(100, "down", phone(dx=-1), buzz),
        pose(100, "down", phone(dx=1), buzz),
        pose(100, "down", phone(dx=-1), buzz),
        pose(700, "down", phone(), *chat(m_in), mouth="open"),
    ]
    for i in range(6):
        typing = (MSG_TYPING[i % 2], 18)
        frames.append(
            pose(140, "down", phone(typing=i % 2 == 0), *chat(typing, m_in), mouth="small")
        )
    return [
        *frames,
        pose(800, "open", phone(), *chat(m_out, m_in)),
        pose(100, "down", phone(dx=1), buzz, *chat(m_out, m_in)),
        pose(100, "down", phone(dx=-1), buzz, *chat(m_out, m_in)),
        pose(160, "happy", phone(), *chat(m_heart, m_out, m_in), mouth="open"),
        pose(1000, "happy", phone(), *chat(m_heart, m_out, m_in), mouth="open"),
    ]


def anim_search() -> list[Frame]:
    """Looks around with a magnifying glass, then finds what she was after."""
    cx = 3

    def glass(arms: str, found: bool) -> Prop:
        hx = cx + (13 if arms == "wave2" else 12)
        hy = CY + 9
        points: Edits = {(hx + 1, hy - 1): "g"}
        for x, y in ((2, -5), (3, -5), (2, -2), (3, -2), (1, -4), (1, -3), (4, -4), (4, -3)):
            points[(hx + x, hy + y)] = "G"
        for x, y in ((2, -4), (3, -4), (2, -3), (3, -3)):
            points[(hx + x, hy + y)] = "Y" if found else "A"
        points[(hx + 2, hy - 4)] = "W"
        return dots(points)

    def look(
        ms: int,
        arms: str,
        eyes: str = "right",
        mouth: str = "smile",
        found: bool = False,
        props: Iterable[Prop] = (),
    ) -> Frame:
        return frame(
            ms, girl(eyes=eyes, mouth=mouth, arms=arms), cx, props=[glass(arms, found), *props]
        )

    return [
        frame(500, girl(), cx),
        frame(300, girl(eyes="right", arms="behind"), cx),
        look(140, "wave1", mouth="open", props=[(TWINKLE, 20, 4)]),
        look(350, "wave1", props=[(SPARKLE, 20, 4)]),
        look(320, "wave2", mouth="small"),
        look(320, "wave1", eyes="up", mouth="small"),
        look(450, "wave2", eyes="up", mouth="small", props=[(QUESTION, 17, 0)]),
        look(320, "wave1", mouth="small", props=[(QUESTION, 17, 0)]),
        look(320, "wave2", mouth="small"),
        look(160, "wave2", eyes="open", mouth="open", found=True, props=[(EXCLAIM, 16, 0)]),
        look(
            400,
            "wave2",
            eyes="open",
            mouth="open",
            found=True,
            props=[(EXCLAIM, 16, 0), (SPARKLE, 19, 3)],
        ),
        look(900, "wave2", eyes="happy", mouth="open", found=True, props=[(SPARKLE, 19, 3)]),
    ]


def anim_meme() -> list[Frame]:
    """Holds up a sticker, wiggles it, flips to another one and winks."""
    cx = 3

    def show(
        ms: int, sticker: list[str], dy: int = 0, eyes: str = "happy", props: Iterable[Prop] = ()
    ) -> Frame:
        return frame(
            ms,
            girl(eyes=eyes, mouth="open", arms="wave1"),
            cx,
            props=[(sticker, 16, 6 + dy), *props],
        )

    wiggle_smile = [show(150, STICKER_SMILE, dy) for dy in (-1, 0, -1, 0)]
    wiggle_heart = [show(150, STICKER_HEART, dy, eyes="wink") for dy in (-1, 0, -1, 0)]
    return [
        frame(400, girl(), cx),
        frame(300, girl(eyes="right", mouth="small", arms="behind"), cx),
        show(160, STICKER_SMILE, props=[(TWINKLE, 19, 2)]),
        show(450, STICKER_SMILE, props=[(SPARKLE, 19, 2)]),
        *wiggle_smile,
        show(300, STICKER_SMILE),
        frame(90, girl(eyes="closed", arms="wave1"), cx, props=[(STICKER_EDGE, 18, 6)]),
        show(160, STICKER_HEART, eyes="wink", props=[(TWINKLE, 19, 2)]),
        show(450, STICKER_HEART, eyes="wink", props=[(SPARKLE, 19, 2)]),
        *wiggle_heart,
        show(700, STICKER_HEART, eyes="wink"),
    ]


ANIMATIONS = {
    "appear": anim_appear,
    "idle": anim_idle,
    "hop": anim_hop,
    "spin": anim_spin,
    "wave": anim_wave,
    "laptop": anim_laptop,
    "flower": anim_flower,
    "think": anim_think,
    "sleep": anim_sleep,
    "plan": anim_plan,
    "build": anim_build,
    "chat": anim_chat,
    "search": anim_search,
    "meme": anim_meme,
}

DESCRIPTIONS = {
    "appear": "rises up through the bottom line, peeks around, then pops out",
    "idle": "standing, blinking, glancing around",
    "hop": "two little hops with squash and stretch",
    "spin": "turns around three times on the spot",
    "wave": "waves hello",
    "laptop": "pulls out a laptop and types",
    "flower": "pulls out a flower pot and waters it until it blooms",
    "think": "thought bubble fills with dots",
    "sleep": "dozes off, zzz",
    "plan": "puts on glasses, takes out a notebook and writes a to-do list",
    "build": "puts on a hard hat and knocks a screw in with a wrench",
    "chat": "gets a message on her phone, replies and gets a heart back",
    "search": "looks around with a magnifying glass and finds it",
    "meme": "holds up a sticker, then flips to another one and winks",
}


def frame_at(frames: list[Frame], t_ms: float) -> Frame:
    t = t_ms % sum(f.ms for f in frames)
    for f in frames:
        if t < f.ms:
            return f
        t -= f.ms
    return frames[-1]


# ---- terminal rendering ------------------------------------------------------------


def _rgb(ch: str) -> tuple[int, int, int]:
    h = PALETTE[ch]
    return int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)


def to_ansi(pixels: Pixels) -> list[str]:
    """Render with upper-half blocks: foreground = top pixel, background = bottom pixel."""
    lines = []
    for y in range(0, H, 2):
        out = []
        for x in range(W):
            top = pixels[y][x]
            bottom = pixels[y + 1][x] if y + 1 < H else None
            if top is None and bottom is None:
                out.append("\x1b[0m ")
            elif bottom is None:
                out.append("\x1b[0m\x1b[38;2;%d;%d;%dm▀" % _rgb(top))
            elif top is None:
                out.append("\x1b[0m\x1b[38;2;%d;%d;%dm▄" % _rgb(bottom))
            elif top == bottom:
                out.append("\x1b[0m\x1b[38;2;%d;%d;%dm█" % _rgb(top))
            else:
                out.append("\x1b[38;2;%d;%d;%dm\x1b[48;2;%d;%d;%dm▀" % (*_rgb(top), *_rgb(bottom)))
        lines.append("".join(out) + "\x1b[0m")
    return lines


def play(names: list[str]) -> None:
    if os.name == "nt":
        os.system("")  # enable VT sequences in classic consoles
    try:
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except (AttributeError, ValueError):
        pass
    anims = {name: ANIMATIONS[name]() for name in names}
    cell_w = W + 3
    per_row = max(1, min(len(names), shutil.get_terminal_size((100, 30)).columns // cell_w))
    rows = [names[i : i + per_row] for i in range(0, len(names), per_row)]
    height = sum(H // 2 + 1 for _ in rows)
    start = time.monotonic()
    sys.stdout.write("\x1b[?25l")
    first = True
    try:
        while True:
            t = (time.monotonic() - start) * 1000
            out = []
            for row in rows:
                blocks = [to_ansi(frame_at(anims[n], t).pixels) for n in row]
                for i in range(H // 2):
                    out.append("   ".join(b[i] for b in blocks))
                out.append("   ".join(n.center(W) for n in row))
            if not first:
                sys.stdout.write(f"\x1b[{height}F")
            sys.stdout.write("\n".join(out) + "\n")
            sys.stdout.flush()
            first = False
            time.sleep(0.03)
    except KeyboardInterrupt:
        pass
    finally:
        sys.stdout.write("\x1b[0m\x1b[?25h\n")


# ---- image export (preview only) ----------------------------------------------------


def export(directory: str, scale: int = 10) -> None:
    from PIL import Image, ImageDraw, ImageFont

    bg = (30, 30, 46)
    os.makedirs(directory, exist_ok=True)

    def image(pixels: Pixels, s: int) -> Image.Image:
        img = Image.new("RGB", (W * s, H * s), bg)
        draw = ImageDraw.Draw(img)
        for y in range(H):
            for x in range(W):
                if pixels[y][x]:
                    draw.rectangle(
                        [x * s, y * s, (x + 1) * s - 1, (y + 1) * s - 1], fill=_rgb(pixels[y][x])
                    )
        return img

    font = ImageFont.load_default(size=14)
    anims = {name: build() for name, build in ANIMATIONS.items()}
    for name, frames in anims.items():
        imgs = [image(f.pixels, scale) for f in frames]
        imgs[0].save(
            os.path.join(directory, f"{name}.gif"),
            save_all=True,
            append_images=imgs[1:],
            duration=[f.ms for f in frames],
            loop=0,
            disposal=1,
        )

    # Every distinct frame of every animation, one animation per row.
    s = 5
    rows = [
        (n, [f for i, f in enumerate(fs) if i == 0 or f.pixels != fs[i - 1].pixels])
        for n, fs in anims.items()
    ]
    cols = max(len(fs) for _, fs in rows)
    sheet = Image.new("RGB", (80 + cols * (W * s + 4), len(rows) * (H * s + 4)), (20, 20, 30))
    d = ImageDraw.Draw(sheet)
    for r, (name, fs) in enumerate(rows):
        y = r * (H * s + 4)
        d.text((6, y + H * s // 2 - 8), name, fill=(220, 220, 235), font=font)
        for c, f in enumerate(fs):
            sheet.paste(image(f.pixels, s), (80 + c * (W * s + 4), y))
    sheet.save(os.path.join(directory, "frames.png"))

    # All animations playing together.
    s, per_row, label_h, gap = 6, 4, 22, 12
    cw, ch = W * s + gap, H * s + label_h
    n_rows = (len(anims) + per_row - 1) // per_row
    tick, total = 50, 8000
    gallery = []
    for t in range(0, total, tick):
        canvas = Image.new("RGB", (per_row * cw + gap, n_rows * ch + gap), bg)
        cd = ImageDraw.Draw(canvas)
        for i, (name, frames) in enumerate(anims.items()):
            x, y = gap + (i % per_row) * cw, gap + (i // per_row) * ch
            canvas.paste(image(frame_at(frames, t).pixels, s), (x, y))
            cd.text(
                (x + W * s // 2, y + H * s + 2), name, fill=(200, 200, 220), font=font, anchor="mt"
            )
        gallery.append(canvas)
    gallery[0].save(
        os.path.join(directory, "gallery.gif"),
        save_all=True,
        append_images=gallery[1:],
        duration=tick,
        loop=0,
    )
    print(f"wrote {len(anims)} GIFs, frames.png and gallery.gif to {directory}")


def export_web(directory: str) -> None:
    """Write the transparent, unscaled WebUI sprite sheet and original frame timings."""
    import json
    from pathlib import Path

    from PIL import Image

    clips = {name: build() for name, build in ANIMATIONS.items()}
    columns = max(map(len, clips.values()))
    sheet = Image.new("RGBA", (columns * W, len(clips) * H))
    gestures = " ".join(name for name in clips if name != "appear")
    idle_row = list(clips).index("idle")
    css = [
        "/* Generated by scripts/tui_avatar_preview.py --web web/public/avatar */",
        ".pixel-avatar {",
        f"  --avatar-gestures: {gestures};",
        "  background-image: url(avatar.png);",
        "  background-repeat: no-repeat;",
        f"  background-size: {columns * 100}% {len(clips) * 100}%;",
        f"  background-position: 0% {idle_row * 100 / (len(clips) - 1):g}%;",
        "  image-rendering: pixelated;",
        "  animation-timing-function: steps(1, end);",
        "}",
    ]
    for row, (name, frames) in enumerate(clips.items()):
        duration = sum(f.ms for f in frames)
        css.extend(
            [
                f'.pixel-avatar[data-clip="{name}"] {{',
                f"  animation-name: avatar-{name};",
                f"  animation-duration: {duration}ms;",
                "}",
                f"@keyframes avatar-{name} {{",
            ]
        )
        elapsed = 0
        for col, f in enumerate(frames):
            position = f"{100 * col / (columns - 1):.6f}% {100 * row / (len(clips) - 1):g}%"
            css.append(f"  {100 * elapsed / duration:.6f}% {{ background-position: {position}; }}")
            elapsed += f.ms
            for y, line in enumerate(f.pixels):
                for x, color in enumerate(line):
                    if color is not None:
                        sheet.putpixel((col * W + x, row * H + y), (*_rgb(color), 255))
        css.extend([f"  100% {{ background-position: {position}; }}", "}"])

    target = Path(directory)
    target.mkdir(parents=True, exist_ok=True)
    sheet.save(target / "avatar.png", optimize=True)
    animations = {
        name: {"row": row, "durations": [f.ms for f in frames]}
        for row, (name, frames) in enumerate(clips.items())
    }
    metadata = {"columns": columns, "rows": len(clips), "animations": animations}
    (target / "avatar.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    (target / "avatar.css").write_text("\n".join(css) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("names", nargs="*", help="animations to play (default: all)")
    parser.add_argument("--list", action="store_true", help="list animations")
    parser.add_argument("--export", metavar="DIR", help="write GIF/PNG previews instead of playing")
    parser.add_argument("--web", metavar="DIR", help="write the transparent WebUI sprite sheet")
    args = parser.parse_args()
    if args.list:
        for name in ANIMATIONS:
            print(f"{name:8} {DESCRIPTIONS[name]}")
        return
    if args.export:
        export(args.export)
        return
    if args.web:
        export_web(args.web)
        return
    unknown = [n for n in args.names if n not in ANIMATIONS]
    if unknown:
        parser.error(f"unknown animation(s): {', '.join(unknown)}; try --list")
    play(args.names or list(ANIMATIONS))


for _sprite in (FRONT, SIDE, BACK):
    assert len(_sprite) == 14 and all(len(r) == 14 for r in _sprite), "sprites must be 14x14"

if __name__ == "__main__":
    main()
