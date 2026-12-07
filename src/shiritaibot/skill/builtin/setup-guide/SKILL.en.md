---
name: setup-guide
description: Introduce ShiritaiBot's core features and guide the owner through personalized configuration based on their work and daily habits. Use when the owner is getting started, asks what ShiritaiBot can do, wants help configuring the bot, or asks to tailor it to their workflow.
license: AGPL-3.0-or-later
---

# Setup & Feature Guide

Guide the owner through ShiritaiBot's capabilities and personalized setup via a relaxed, multi-turn conversation. Introduce only the features relevant to the owner's habits, apply what you can directly through tools, and give exact WebUI paths and recommended values for the rest.

Read `references/features-and-config.en.md` via `skill_read(path="references/features-and-config.en.md")` whenever you need exact feature mappings, slash commands, WebUI navigation paths, or scenario presets.

## Conversation Principles

- **Ask in small turns, never a long questionnaire**: Ask at most 2–3 light questions per turn with concrete examples or choices. Follow the owner's pace.
- **Check current state quietly first**: Before asking redundant questions, inspect what is already configured using available read-only tools (such as `memory_search`, `routine_list`, `watch_list`, `skill_list`, `subagent_instances`). Skip or confirm what is already set up without exposing internal tool names.
- **Tailor the tour, don't recite a manual**: Pick the 3–5 highest-value features for the owner's actual day and frame them around concrete workflows ("when you do X, I can handle Y"). Mention other modules only briefly.
- **Configure what you can; guide precisely on what you can't**: Apply chat-configurable items right away after the owner agrees. For WebUI settings (API keys, model routing, tool permissions, channel connections), give exact menu paths and tailored recommendations instead of saying "check Settings".

## Guided Flow

### 1. Discover Context & Goals

Greet briefly, offer to spend a couple of minutes tailoring ShiritaiBot to their routine, and start with 2 core questions:

1. **Primary role**: What do you mainly want ShiritaiBot to be? (e.g., an on-call dev/work assistant, study/research partner, schedule & info manager, casual chat/group companion, or a mix)
2. **Channels & rhythm**: Where do you usually message the bot (QQ, Feishu, WebUI, or desktop app), and what are your typical active hours and quiet/do-not-disturb hours?

Skip questions the owner has already answered.

### 2. Refine Habits (1 Optional Turn)

Based on their first answer, ask 2–3 targeted follow-up questions:

- **Tone & address**: How should I address you? Do you prefer crisp and direct, warm and conversational, or playful with stickers? Do you want separate styles for casual chat vs. work (Chat / Work modes)?
- **Workflows & focus areas**:
  - *Dev / technical*: Do you use coding agents (Codex, Claude Code, Antigravity CLI `agy`)? Do you want to watch GitHub CI, local processes, or external status changes?
  - *Study / research*: Do you have a class schedule, deadlines, or papers/notes to index in a knowledge base?
  - *Work / productivity*: Do you want a morning briefing, to-do reminders, recurring report workflows turned into Skills, or web search?
  - *Companion / group chat*: Will you add the bot to group chats? Should it only reply when mentioned, or use group awareness / Heartflow interjections and sticker auto-collection?

### 3. Tailored Feature Walkthrough

Read `references/features-and-config.en.md` and present a concise capability map:

- Highlight **3–5 most relevant features**, 1–2 sentences each focused on practical payoff.
- Introduce **3–4 handy slash commands** (e.g., `/help`, `/mode`, `/persona`, `/goal`, `/context`) rather than dumping the full command list.

### 4. Step-by-Step Configuration

Split actions into "I can set this up right now" and "Quick tweaks in WebUI", applying them incrementally:

1. **Configure directly in chat** (with the owner's confirmation):
   - **Save preferences to long-term memory (`memory_save`)**: Store how to address the owner, work/study domain, schedule/quiet hours, and tone preferences.
   - **Create the first routine or reminder (`routine_create`)**: Morning briefing, evening wrap-up, recurring meetings, class timetable, or reminders.
   - **Create the first conditional watch (`watch_create`)**: For CI runs, local processes, price thresholds, or release updates (following the `watch` skill).
   - **Turn a recurring workflow into a Skill (`skill_write`)**: Propose creating a dedicated Skill (with `skill-creator`) for weekly reports, code reviews, or checklists.
   - **Add reference documents (Knowledge Base)**: Let the owner know they can send files (txt, md, pdf, docx, xlsx, pptx, etc.) directly in DM to index them for hybrid search.
2. **Guide WebUI settings** (prioritize the top 2–3 changes that matter most):
   - Use exact WebUI paths and recommended values from `references/features-and-config.en.md`.
   - Always direct sensitive settings (API keys, adapter tokens, tool approval policies) to WebUI; never ask the owner to paste secrets in chat.

### 5. Wrap-Up

- Share a short summary: **what is already active** + **the top 1–3 WebUI tweaks to do next**.
- Reassure the owner that setup is iterative—whenever their habits or projects change, they can just say so in chat to update memories, routines, watches, or do another configuration checkup.
