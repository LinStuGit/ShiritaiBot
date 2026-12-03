import type { FileDiff } from "../api/types";

export function stdoutDiff(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let file: FileDiff | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (
      line.startsWith("--- ") &&
      lines[i + 1]?.startsWith("+++ ") &&
      lines[i + 2]?.startsWith("@@ ")
    ) {
      const next = lines[++i].slice(4).split("\t")[0];
      file = {
        path: (next === "/dev/null"
          ? line.slice(4).split("\t")[0]
          : next
        ).replace(/^[ab]\//, ""),
        patch: "",
        added: 0,
        removed: 0,
      };
      files.push(file);
      continue;
    }
    if (!file) continue;
    if (!line || !/^(?:@@ |[ +\\-])/.test(line)) {
      file = undefined;
      continue;
    }
    file.patch += (file.patch ? "\n" : "") + line;
    if (line.startsWith("+")) file.added++;
    if (line.startsWith("-")) file.removed++;
  }
  return files;
}
