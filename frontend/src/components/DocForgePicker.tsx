"use client";

import { useEffect, useMemo, useState } from "react";
import type { PrinterApiClient } from "@/lib/printerApi";
import type { DocForgeDocumentItem, DocForgeStatus, DocForgeWorkspace } from "@/types/printer";

interface DocForgePickerProps {
  api: PrinterApiClient;
  status: DocForgeStatus;
  onSelectFile: (file: File, sourceLabel: string) => void;
  onClose: () => void;
}

export function DocForgePicker({
  api,
  status,
  onSelectFile,
  onClose,
}: DocForgePickerProps) {
  const [workspace, setWorkspace] = useState<DocForgeWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDocId, setLoadingDocId] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("all");

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      const data = await api.getDocForgeWorkspace();
      setWorkspace(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const projectMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of workspace?.projects ?? []) map.set(p.id, p.name);
    return map;
  }, [workspace]);

  const filteredDocs = useMemo(() => {
    const docs = workspace?.documents ?? [];
    const q = query.trim().toLowerCase();
    return docs.filter((doc) => {
      if (projectFilter !== "all" && (doc.project_id || "none") !== projectFilter) {
        return false;
      }
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.doc_type.toLowerCase().includes(q) ||
        doc.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [workspace, query, projectFilter]);

  async function handlePick(doc: DocForgeDocumentItem) {
    setLoadingDocId(doc.id);
    setError("");
    try {
      const pdfFile = await api.fetchDocForgePdf(doc.id, doc.title);
      onSelectFile(pdfFile, `DocForge · ${doc.title}`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDocId("");
    }
  }

  return (
    <div className="rounded-xl border border-indigo-500/40 bg-slate-950/90 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <i className="fa-solid fa-file-signature text-indigo-400" />
          <span className="font-display text-xs font-semibold uppercase tracking-wider text-indigo-200">
            Print from DocForge
          </span>
          {status.url && (
            <span className="font-mono text-[10px] text-slate-500 break-all">{status.url}</span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => void refresh()}
            className="rounded-lg border border-slate-700 bg-slate-900 hover:border-slate-500 px-2 py-1 text-[11px] text-slate-300"
          >
            <i className={`fa-solid fa-arrows-rotate ${loading ? "fa-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-900 hover:border-slate-500 px-2 py-1 text-[11px] text-slate-300"
          >
            <i className="fa-solid fa-xmark" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search DocForge documents or tags..."
          className="flex-1 min-w-[160px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
        />
        {(workspace?.projects.length ?? 0) > 0 && (
          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-400 focus:outline-none"
          >
            <option value="all">All Projects</option>
            {workspace?.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 font-mono text-[11px] text-rose-300 break-words">
          {error}
        </div>
      )}

      {loading ? (
        <p className="py-4 text-center font-mono text-xs text-slate-400">
          <i className="fa-solid fa-spinner fa-spin mr-1.5" />
          Loading DocForge catalog...
        </p>
      ) : filteredDocs.length === 0 ? (
        <p className="py-4 text-center text-xs text-slate-500">
          No matching documents found in DocForge.
        </p>
      ) : (
        <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
          {filteredDocs.map((doc) => {
            const busy = loadingDocId === doc.id;
            const projName = doc.project_id ? projectMap.get(doc.project_id) : undefined;
            return (
              <div
                key={doc.id}
                className="rounded-lg border border-slate-800 bg-slate-900/75 hover:border-indigo-500/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2 transition"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {doc.pinned && <i className="fa-solid fa-thumbtack text-[10px] text-amber-400" />}
                    <span className="text-xs font-semibold text-slate-100 break-words">
                      {doc.title}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                      {doc.doc_type}
                    </span>
                    {projName && (
                      <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-200">
                        {projName}
                      </span>
                    )}
                  </div>
                  {doc.tags.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {doc.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full border border-slate-700 px-1.5 py-0.2 text-[10px] text-slate-400"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={Boolean(loadingDocId)}
                  onClick={() => void handlePick(doc)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-semibold text-white transition shrink-0"
                >
                  <i className={`fa-solid ${busy ? "fa-spinner fa-spin" : "fa-file-pdf"} text-[10px]`} />
                  <span>{busy ? "Rendering..." : "Load PDF"}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
