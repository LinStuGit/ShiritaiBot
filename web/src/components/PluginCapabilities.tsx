import type { PluginInfo } from "../api/types";
import i18n from "../i18n";
export function PluginCapabilities({ metadata }: { metadata: PluginInfo }) {
  const commands = metadata.commands ?? [];
  const tools = metadata.tools ?? [];
  const hooks = metadata.hooks ?? [];
  if (!commands.length && !tools.length && !hooks.length) return null;
  return (
    <div className="plugin-capabilities">
      {commands.length > 0 && (
        <details>
          <summary>
            {i18n.t("plugins:commands", { count: commands.length })}
          </summary>
          {commands.map((item) => (
            <div key={item.command} className="list-row">
              <code>{item.command}</code>
              <span className="muted">{item.description}</span>
              {item.owner_only && (
                <span className="tag">{i18n.t("plugins:ownerOnly")}</span>
              )}
            </div>
          ))}
        </details>
      )}
      {tools.length > 0 && (
        <details>
          <summary>{i18n.t("plugins:tools", { count: tools.length })}</summary>
          {tools.map((item) => (
            <div key={item.name} className="list-row">
              <code>{item.name}</code>
              <span className={"tag risk-" + item.risk}>{item.risk}</span>
            </div>
          ))}
        </details>
      )}
      {hooks.length > 0 && (
        <details>
          <summary>{i18n.t("plugins:hooks", { count: hooks.length })}</summary>
          {hooks.map((item) => (
            <div key={`${item.event}:${item.handler}`} className="list-row">
              <code>{item.event}</code>
              <span className="muted">{item.handler}</span>
              {item.priority !== 0 && (
                <span className="tag">
                  {i18n.t("plugins:priority", { priority: item.priority })}
                </span>
              )}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
