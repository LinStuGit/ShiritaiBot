import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Save, Trash2 } from "lucide-react";
import type { MemeRecord } from "../../../api/types";
import type { GalleryProps } from "./MemeGallery";
import { ActionDialog, IconButton } from "../../../ui/workspace";
import { MemeImage } from "../../../components/MemeImage";
import { currentLocale } from "../../../i18n";
export function MemeTile({
  client,
  act,
  row,
  categories,
}: GalleryProps & { row: MemeRecord }) {
  const { t } = useTranslation(["memes", "common"]);
  const cache = useQueryClient();
  const [open, setOpen] = useState(false),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState<string | null>(null);
  async function change(work: () => Promise<unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    try {
      await act(work, message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <ActionDialog
      title={row.id}
      closeLabel={t("common:close")}
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next);
          setConfirm(false);
          setDraft(null);
        }
      }}
      trigger={
        <button className="sticker-tile" title={row.description || row.id}>
          <span className="sticker-thumb">
            <MemeImage client={client} id={row.id} />
          </span>
          <span>{row.description || row.id}</span>
          <small>{row.category}</small>
        </button>
      }
    >
      <div className="sticker-detail">
        <div className="sticker-preview">
          <MemeImage client={client} id={row.id} />
        </div>
        <small>
          {t(`sources.${row.source}`)} ·{" "}
          {new Date(row.created).toLocaleDateString(currentLocale())}
        </small>
        <select
          aria-label={t("item.categoryLabel", { id: row.id })}
          disabled={busy}
          value={row.category}
          onChange={(e) => {
            const category = e.target.value;
            void change(
              () => client.updateMeme(row.id, { category }),
              t("item.categoryUpdated"),
            );
          }}
        >
          {!categories.some((c) => c.name === row.category) && (
            <option value={row.category}>
              {t("item.unconfigured", { category: row.category })}
            </option>
          )}
          {categories.map((c) => (
            <option key={c.name}>{c.name}</option>
          ))}
        </select>
        <textarea
          aria-label={t("item.descriptionLabel", { id: row.id })}
          value={draft ?? row.description}
          maxLength={300}
          rows={3}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="library-filters">
          <IconButton
            label={t("item.saveDescription")}
            disabled={
              busy || !draft?.trim() || draft.trim() === row.description
            }
            onClick={() =>
              void change(async () => {
                await client.updateMeme(row.id, { description: draft!.trim() });
                setDraft(null);
              }, t("item.descriptionSaved"))
            }
          >
            <Save size={16} />
          </IconButton>
          <IconButton
            label={t("item.redescribeLabel")}
            disabled={busy}
            onClick={() =>
              void change(async () => {
                await client.describeMeme(row.id);
                setDraft(null);
              }, t("item.redescribed"))
            }
          >
            <RefreshCw size={16} />
          </IconButton>
          {confirm ? (
            <>
              <button
                disabled={busy}
                className="danger"
                onClick={() =>
                  void change(async () => {
                    await client.deleteMeme(row.id);
                    setOpen(false);
                    cache.removeQueries({ queryKey: ["meme-image", row.id] });
                  }, t("item.deleted"))
                }
              >
                {t("item.confirmDelete")}
              </button>
              <button disabled={busy} onClick={() => setConfirm(false)}>
                {t("cancel")}
              </button>
            </>
          ) : (
            <IconButton
              label={t("item.delete", { id: row.id })}
              disabled={busy}
              onClick={() => setConfirm(true)}
            >
              <Trash2 size={16} />
            </IconButton>
          )}
        </div>
      </div>
    </ActionDialog>
  );
}
