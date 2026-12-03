import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import type { ChatAttachment } from "../../api/types";
import type { Action } from "../../pages/common";
import {
  configuredModelName,
  groupModels,
  modelNameById,
} from "../../lib/models";
import {
  composerHeight,
  draftKey,
  modelKey,
  PRESETS,
  readSendMode,
  readValue,
  SEND_MODES,
  stepIndex,
  writeSendMode,
  writeValue,
  type Preset,
  type SendMode,
} from "../../lib/composer";
import { matchPreset } from "../../lib/permissions";
import i18n from "../../i18n";

export interface ComposerProps {
  client: ApiClient;
  act: Action;
  session: string;
  running?: boolean;
  submitting?: boolean;
  onConfigure?: (command: string) => void;
  onSend: (text: string, attachments?: ChatAttachment[]) => void;
}

interface Queued {
  id: number;
  text: string;
  attachments: ChatAttachment[];
}

export function useComposer({
  client,
  act,
  session,
  running = false,
  onConfigure,
  onSend,
}: ComposerProps) {
  const [text, setText] = useState(() => readValue(draftKey(session)));
  const [lastSent, setLastSent] = useState("");
  const [queue, setQueue] = useState<Queued[]>([]);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sendMode, setSendMode] = useState<SendMode>(readSendMode);
  const [model, setModel] = useState(() => readValue(modelKey(session)));
  const [draftPreset, setDraftPreset] = useState<Preset>();
  const [dismissed, setDismissed] = useState(false);
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const wasRunning = useRef(running);
  const nextId = useRef(0);

  const config = useQuery({
    queryKey: ["config"],
    queryFn: () => client.config(),
  });
  const tools = useQuery({
    queryKey: ["tools", session],
    queryFn: () => client.tools(session),
  });
  const commands = useQuery({
    queryKey: ["commands", session],
    queryFn: () => client.commands(session),
  });

  useEffect(() => {
    if (!onConfigure) writeValue(draftKey(session), text);
  }, [session, text, onConfigure]);

  useEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = composerHeight(element.scrollHeight) + "px";
  }, [text]);

  useEffect(() => {
    const settled = wasRunning.current && !running;
    wasRunning.current = running;
    if (!settled || queue.length === 0) return;
    const [head] = queue;
    setQueue((items) => items.slice(1));
    onSend(head.text, head.attachments);
  }, [running, queue, onSend]);

  const providers = new Set(
    (config.data?.providers ?? [])
      .filter((row) => row.enabled)
      .map((row) => row.id),
  );
  const models = (config.data?.models ?? []).filter(
    (row) => row.enabled && row.kind === "text" && providers.has(row.provider),
  );
  const modelGroups = [...groupModels(models)].map(([provider, group]) => ({
    label: provider,
    options: group.map((row) => ({
      value: row.id,
      label: configuredModelName(row),
      hint: row.id,
    })),
  }));
  const modelLabel = model
    ? modelNameById(config.data?.models ?? [], model)
    : i18n.t("composer:model");
  const serverPreset = tools.data?.policy?.risks
    ? matchPreset(tools.data.policy.risks)
    : "balanced";
  const currentPreset = draftPreset ?? serverPreset;
  const presetLabel =
    currentPreset === "custom"
      ? i18n.t("composer:custom")
      : (PRESETS.find((row) => row.value === currentPreset)?.label ??
        i18n.t("composer:review"));
  const sendLabel =
    SEND_MODES.find((row) => row.value === sendMode)?.label ??
    i18n.t("composer:sendMode");

  const query = text.trimStart();
  const menuOpen =
    query.startsWith("/") &&
    !/\s$/.test(query) &&
    !dismissed &&
    Boolean(commands.data);
  const matches = menuOpen
    ? (commands.data ?? []).filter((command) =>
        command.name.startsWith(query.slice(1).toLowerCase()),
      )
    : [];
  const active = matches.length ? Math.min(index, matches.length - 1) : -1;
  useEffect(() => {
    if (active >= 0)
      document
        .getElementById(`command-option-${active}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function pick(name: string) {
    setText("/" + name + " ");
    setDismissed(true);
    setIndex(0);
    inputRef.current?.focus();
  }

  function stop() {
    onSend("/stop");
  }

  function send() {
    const message = text.trim();
    if (uploading || (!message && !attachments.length)) return;
    if (onConfigure) {
      writeValue(modelKey(session), model);
      onSend(message, attachments);
      return;
    }
    setLastSent(message);
    setText("");
    setAttachments([]);
    writeValue(draftKey(session), "");
    setDismissed(false);
    if (running && sendMode === "queue") {
      nextId.current += 1;
      setQueue((items) => [
        ...items,
        { id: nextId.current, text: message, attachments },
      ]);
      return;
    }
    onSend(message, attachments);
  }

  function edit(value: string) {
    setText(value);
    setDismissed(false);
    setIndex(0);
  }

  async function upload(files: File[]) {
    if (uploading || !files?.length) return;
    setUploading(true);
    try {
      await act(async () => {
        if (attachments.length + files.length > 20)
          throw new Error(i18n.t("composer:attachmentCount"));
        for (const file of files) {
          if (file.size > 250 * 1024 * 1024)
            throw new Error(i18n.t("composer:attachmentSize"));
          const item = await client.uploadChatAttachment(session, file);
          setAttachments((items) => [...items, item]);
        }
      }, "");
    } finally {
      setUploading(false);
    }
  }

  function chooseModel(id: string) {
    setModel(id);
    const command = id ? `/model ${id}` : "/model default";
    if (onConfigure) return onConfigure(command);
    writeValue(modelKey(session), id);
    void act(() => client.sendMessage(command, session), "");
  }

  function choosePreset(value: Preset) {
    if (onConfigure) {
      setDraftPreset(value);
      return onConfigure(`/tools preset ${value}`);
    }
    void act(() => client.sendMessage(`/tools preset ${value}`, session), "");
  }

  function chooseSendMode(value: SendMode) {
    setSendMode(value);
    writeSendMode(value);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    const native = event.nativeEvent as KeyboardEvent & {
      isComposing?: boolean;
    };
    if (native.isComposing || native.keyCode === 229) return;
    if (matches.length) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setIndex(stepIndex(active, 1, matches.length));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setIndex(stepIndex(active, -1, matches.length));
        return;
      }
      if (
        event.key === "Tab" ||
        (event.key === "Enter" &&
          !event.shiftKey &&
          query !== "/" + matches[active].name)
      ) {
        event.preventDefault();
        pick(matches[active].name);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(true);
        return;
      }
    }
    if (event.key === "Escape") {
      if (running) {
        event.preventDefault();
        stop();
      }
      return;
    }
    if (event.key === "ArrowUp" && text === "" && lastSent) {
      event.preventDefault();
      setText(lastSent);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  }

  return {
    text,
    edit,
    attachments,
    setAttachments,
    uploading,
    queue,
    setQueue,
    inputRef,
    model,
    modelLabel,
    modelGroups,
    sendMode,
    sendLabel,
    currentPreset,
    presetLabel,
    matches,
    active,
    pick,
    send,
    stop,
    upload,
    chooseModel,
    choosePreset,
    chooseSendMode,
    onKeyDown,
  };
}
