import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Search, Upload } from "lucide-react";
import type { PageProps } from "../../../pages/common";
import type { MemeCategory } from "../../../api/types";
import { ActionDialog, IconButton } from "../../../ui/workspace";
import { Pagination } from "../../../components/Pagination";
import { LoadingBar } from "../../../components/LoadingBar";
import { MemeTile } from "./MemeTile";
export type GalleryProps = PageProps & { categories: MemeCategory[] };
export function MemeGallery({ client, act, categories }: GalleryProps) {
  const { t } = useTranslation("memes");
  const [category, setCategory] = useState(""),
    [text, setText] = useState(""),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(1);
  const listing = useQuery({
    queryKey: ["memes", category, query, page],
    queryFn: () => client.memes(category, query, page, 24),
    refetchInterval: 15000,
  });
  const data = listing.data;
  return (
    <div className="library-browser">
      <div className="library-filters">
        <select
          aria-label={t("library.category")}
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t("library.all")}</option>
          {categories.map((c) => (
            <option value={c.name} key={c.name}>
              {c.name} ({data?.counts[c.name] ?? 0})
            </option>
          ))}
        </select>
        <UploadMeme client={client} act={act} categories={categories} />
      </div>
      <form
        className="library-find"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(text.trim());
          setPage(1);
        }}
      >
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={t("search.label")}
          placeholder={t("search.placeholder")}
        />
        <IconButton type="submit" label={t("search.submit")}>
          <Search size={16} />
        </IconButton>
      </form>
      {listing.isPending && <LoadingBar label={t("library.title")} />}
      {listing.error && (
        <p role="alert">{t("loadFailed", { error: listing.error.message })}</p>
      )}
      {data && (
        <>
          <small>
            {t("library.usage", { count: data.count, capacity: data.capacity })}{" "}
            ·{" "}
            {data.index.model
              ? t("library.indexed", {
                  indexed: data.index.indexed,
                  pending: data.index.pending,
                })
              : t("library.noEmbedding")}
          </small>
          {data.items.length ? (
            <div className="sticker-gallery">
              {data.items.map((row) => (
                <MemeTile
                  key={row.id}
                  row={row}
                  client={client}
                  act={act}
                  categories={categories}
                />
              ))}
            </div>
          ) : (
            <p>{t(category || query ? "noMatch" : "empty")}</p>
          )}
          <Pagination
            label={t("pages")}
            page={data.page}
            total={data.total}
            pageSize={24}
            loading={listing.isFetching}
            onChange={setPage}
          />
        </>
      )}
    </div>
  );
}
function UploadMeme({ client, act, categories }: GalleryProps) {
  const { t } = useTranslation(["memes", "common"]);
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget),
      file = data.get("image");
    if (busy || !(file instanceof File) || !file.size) return;
    setBusy(true);
    try {
      await act(async () => {
        await client.uploadMeme(
          file,
          String(data.get("category") ?? ""),
          String(data.get("description") ?? "").trim(),
        );
        setOpen(false);
      }, t("uploaded"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ActionDialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next);
      }}
      title={t("upload.title")}
      closeLabel={t("common:close")}
      trigger={
        <button
          className="work-icon"
          title={t("upload.submit")}
          aria-label={t("upload.submit")}
        >
          <Upload size={16} />
        </button>
      }
    >
      <form onSubmit={submit}>
        <label>
          {t("upload.image")}
          <input
            required
            name="image"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
          />
        </label>
        <label>
          {t("upload.category")}
          <select name="category">
            <option value="">{t("upload.auto")}</option>
            {categories.map((c) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </select>
        </label>
        <label>
          {t("upload.description")}
          <input
            name="description"
            maxLength={300}
            placeholder={t("upload.descriptionPlaceholder")}
          />
        </label>
        <button disabled={busy} className="primary">
          {t("upload.submit")}
        </button>
      </form>
    </ActionDialog>
  );
}
