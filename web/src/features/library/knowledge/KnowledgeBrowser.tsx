import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import type { PageProps } from "../../../pages/common";
import { Pagination, PAGE_SIZE } from "../../../components/Pagination";
import { IconButton } from "../../../ui/workspace";
import { SegmentedControl } from "../../../ui/SegmentedControl";
import { KnowledgeDocumentRow, formatBytes } from "./KnowledgeDocumentRow";
import { UploadDocuments } from "./UploadDocuments";
import { LoadingBar } from "../../../components/LoadingBar";

export function KnowledgeBrowser({
  limit,
  ...props
}: PageProps & { limit: number }) {
  const { t } = useTranslation("knowledge");
  const [selected, select] = useState("default");
  const libraries = useQuery({
    queryKey: ["knowledge-libraries"],
    queryFn: () => props.client.knowledgeLibraries(),
  });
  const options = libraries.data?.length
    ? libraries.data
    : [{ id: "default", name: t("defaultLibrary") }];
  const library = options.some((row) => row.id === selected)
    ? selected
    : options[0].id;
  return (
    <div className="library-browser">
      <div className="library-filters">
        <select
          aria-label={t("libraries.title")}
          value={library}
          onChange={(e) => select(e.target.value)}
        >
          {options.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
        <UploadDocuments
          key={library}
          library={library}
          limit={limit}
          {...props}
        />
      </div>
      {libraries.error && (
        <p role="alert">
          {t("libraries.loadFailed", { error: libraries.error.message })}
        </p>
      )}
      <KnowledgeResults key={library} library={library} {...props} />
    </div>
  );
}
function KnowledgeResults({
  client,
  act,
  library,
}: PageProps & { library: string }) {
  const { t } = useTranslation("knowledge");
  const [mode, setMode] = useState<"documents" | "passages">("documents");
  const [text, setText] = useState(""),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(1);
  const documents = mode === "documents";
  const listing = useQuery({
    queryKey: ["knowledge", library, query, page],
    queryFn: () => client.knowledge(query, page, PAGE_SIZE, library),
    enabled: documents,
    refetchInterval: documents ? 15000 : false,
  });
  const search = useQuery({
    queryKey: ["knowledge-search", library, query],
    queryFn: () => client.knowledgeSearch(query, library),
    enabled: !documents && !!query,
  });
  const data = listing.data;
  return (
    <>
      <SegmentedControl
        value={mode}
        label={t("documents.title")}
        options={[
          { value: "documents", label: t("documents.title") },
          { value: "passages", label: t("search.label") },
        ]}
        onChange={(value) => {
          setMode(value);
          setPage(1);
          setQuery("");
          setText("");
        }}
      />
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
          aria-label={t(documents ? "filter.label" : "search.label")}
          placeholder={t(
            documents ? "filter.placeholder" : "search.placeholder",
          )}
          maxLength={documents ? undefined : 500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <IconButton
          type="submit"
          label={t(documents ? "filter.submit" : "search.submit")}
        >
          <Search size={16} />
        </IconButton>
      </form>
      {documents ? (
        <>
          {listing.isPending && <LoadingBar label={t("documents.title")} />}
          {listing.error && (
            <p role="alert">
              {t("documents.loadFailed", { error: listing.error.message })}
            </p>
          )}
          {data && (
            <>
              <small>
                {t("documents.summary", {
                  documents: t("documents.count", { count: data.documents }),
                  chunks: t("chunks", { count: data.chunks }),
                  size: formatBytes(data.bytes),
                })}{" "}
                ·{" "}
                {data.index.model
                  ? t("documents.indexed", {
                      indexed: data.index.indexed,
                      pending: data.index.pending,
                    })
                  : t("documents.noEmbedding")}
              </small>
              {data.items.length ? (
                <ul className="library-results">
                  {data.items.map((row) => (
                    <KnowledgeDocumentRow
                      key={row.id}
                      row={row}
                      client={client}
                      act={act}
                      library={library}
                    />
                  ))}
                </ul>
              ) : (
                <p>{t(query ? "documents.noMatch" : "documents.empty")}</p>
              )}
              <Pagination
                label={t("documents.pages")}
                page={data.page}
                total={data.total}
                loading={listing.isFetching}
                onChange={setPage}
              />
            </>
          )}
        </>
      ) : (
        <>
          {search.isFetching && <LoadingBar label={t("search.label")} />}
          {search.error && (
            <p role="alert">
              {t("search.failed", { error: search.error.message })}
            </p>
          )}
          {search.data?.map((hit) => (
            <article
              className="library-passage"
              key={hit.document + "#" + hit.seq}
            >
              <strong>{hit.title}</strong>
              <small>
                {[
                  hit.label,
                  hit.document + "#" + hit.seq,
                  t(`matches.${hit.match}`),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <p>{hit.text}</p>
            </article>
          ))}
          {search.data?.length === 0 && <p>{t("search.empty")}</p>}
        </>
      )}
    </>
  );
}
