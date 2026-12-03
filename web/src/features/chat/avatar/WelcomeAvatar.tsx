import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import sheet from "./avatar.png";
import atlas from "./avatar.json";

const idleDelay = 30_000;
const { appear, idle, ...otherClips } = atlas.animations;
const gestures = [idle, ...Object.values(otherClips)];
type Clip = typeof appear;

function framePosition(clip: Clip, frame: number) {
  return `translate(${(-100 * frame) / atlas.columns}%, ${(-100 * clip.row) / atlas.rows}%)`;
}

export function WelcomeAvatar() {
  const { t } = useTranslation("chat");
  const sprite = useRef<HTMLImageElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const image = sprite.current!;
    const trigger = button.current!;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let entrancePending = true;
    let previous: Clip | undefined;
    let playback: Animation | undefined;
    let timer: number | undefined;

    function scheduleIdle() {
      window.clearTimeout(timer);
      if (!playback && !document.hidden && !motion.matches) {
        timer = window.setTimeout(playGesture, idleDelay);
      }
    }

    function play(clip: Clip) {
      playback?.cancel();
      window.clearTimeout(timer);
      const duration = clip.durations.reduce((sum, ms) => sum + ms, 0);
      let elapsed = 0;
      const frames = clip.durations.map((ms, index) => {
        const offset = elapsed / duration;
        elapsed += ms;
        return {
          transform: framePosition(clip, index),
          offset,
          easing: "steps(1, end)",
        };
      });
      frames.push({ ...frames[frames.length - 1], offset: 1 });
      playback = image.animate(frames, duration);
      playback.onfinish = () => {
        playback = undefined;
        scheduleIdle();
      };
    }

    function playGesture() {
      const choices = gestures.filter((clip) => clip !== previous);
      previous = choices[Math.floor(Math.random() * choices.length)];
      play(previous);
    }

    function sync() {
      playback?.cancel();
      playback = undefined;
      if (
        image.complete &&
        image.naturalWidth &&
        !document.hidden &&
        entrancePending
      ) {
        entrancePending = false;
        if (!motion.matches) {
          play(appear);
          return;
        }
      }
      scheduleIdle();
    }

    const activity = [
      "pointermove",
      "pointerdown",
      "keydown",
      "wheel",
      "input",
    ];
    const listeners = new AbortController();
    const options = { signal: listeners.signal, passive: true, capture: true };
    for (const event of activity)
      window.addEventListener(event, scheduleIdle, options);
    trigger.addEventListener("click", playGesture, options);
    document.addEventListener("visibilitychange", sync, options);
    motion.addEventListener("change", sync, options);
    if (!image.complete) image.addEventListener("load", sync, options);
    sync();
    return () => {
      listeners.abort();
      window.clearTimeout(timer);
      playback?.cancel();
    };
  }, []);

  return (
    <button
      ref={button}
      type="button"
      className="welcome-avatar"
      aria-label={t("workspace.playAvatar")}
    >
      <img
        ref={sprite}
        src={sheet}
        alt=""
        draggable={false}
        style={{
          width: atlas.columns * 100 + "%",
          transform: framePosition(idle, 0),
        }}
      />
    </button>
  );
}
