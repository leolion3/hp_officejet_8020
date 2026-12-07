"use client";

import { useEffect, useState } from "react";
import type { PrinterApiClient } from "@/lib/printerApi";
import type { DocForgeUploadResult, DocForgeWorkspace } from "@/types/printer";

interface DocForgeSavePanelProps {
  api: PrinterApiClient;
  defaultTitle: string;
  pageCount: number;
  source: string;
  onBuildFinalBlob: () => Promise<{ blob: Blob; filename: string; pageCount: number }>;
  onClose: () => void;
}

export function DocForgeSavePanel({
  api,
  defaultTitle,
  pageCount,
  source,
  onBuildFinalBlob,
  onClose,
}: DocForgeSavePanelProps) {
  const [workspace, setWorkspace] = useState<DocForgeWorkspace | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [title, setTitle] = useState(defaultTitle || "Scanned Document");
  const [projectId, setProjectId] = useState("");
  const [folderId, setFolderId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>(["scanned"]);
  const [customTag, setCustomTag] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<DocForgeUploadResult | null>(null);

  useEffect(() => {
    setTitle(defaultTitle || "Scanned Document");
  }, [defaultTitle]);

  useEffect(() => {
    let active = true;
    setLoadingMeta(true);
    void api
      .getDocForgeWorkspace()
      .then((ws) => {
        if (active) setWorkspace(ws);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoadingMeta(false);
      });
    return () => {
      active = false;
    };
  }, [api]);

  function toggleTag(name: string) {
    setSelectedTags((prev) =>
      prev.includes(name) ? prev.filter((t) => t !== name) : [...prev, name]
    );
  }

  function addCustomTag() {
    const clean = customTag.trim();
    if (!clean) return;
    if (!selectedTags.includes(clean)) {
      setSelectedTags((prev) => [...prev, clean]);
    }
    setCustomTag("");
  }

  async function handleSave() {
    setUploading(true);
    setError("");
    setResult(null);
    try {
      const built = await onBuildFinalBlob();
      const uploaded = await api.uploadScanToDocForge({
        blob: built.blob,
        filename: built.filename,
        title: title.trim() || built.filename.replace(/\.pdf$/i, ""),
        projectId: projectId || undefined,
        folderId: folderId || undefined,
        categoryId: categoryId || undefined,
        tags: selectedTags,
        source,
        pageCount: built.pageCount || pageCount,
      });
      setResult(uploaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  }

  const folders = (workspace?.folders ?? []).filter(
    (f) => !projectId || !f.project_id || f.project_id === projectId
  );

  return (
    <div className="rounded-xl border border-indigo-500/40 bg-indigo-500/5 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <i className="fa-solid fa-file-export text-indigo-400" />
          <h4 className="font-display text-xs font-semibold uppercase tracking-wider text-indigo-200">
            Save Scan Directly to DocForge
          </h4>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-slate-700 bg-slate-900 hover:border-slate-500 px-2 py-1 text-[11px] text-slate-300"
        >
          <i className="fa-solid fa-xmark" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
        <label className="flex flex-col gap-1 text-slate-400">
          <span>Document Title</span>
          <input
            type="text"
            value={title}
            disabled={uploading}
            onChange={(e) => setTitle(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 focus:border-indigo-400 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-slate-400">
          <span>Project</span>
          <select
            value={projectId}
            disabled={uploading || loadingMeta}
            onChange={(e) => {
              setProjectId(e.target.value);
              setFolderId("");
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 focus:border-indigo-400 focus:outline-none"
          >
            <option value="">None</option>
            {(workspace?.projects ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-slate-400">
          <span>Folder</span>
          <select
            value={folderId}
            disabled={uploading || loadingMeta}
            onChange={(e) => setFolderId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 focus:border-indigo-400 focus:outline-none"
          >
            <option value="">Root / None</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-slate-400">
          <span>Category</span>
          <select
            value={categoryId}
            disabled={uploading || loadingMeta}
            onChange={(e) => setCategoryId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 focus:border-indigo-400 focus:outline-none"
          >
            <option value="">None</option>
            {(workspace?.categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {selectedTags.map((tag) => (
            <button
              key={`sel-${tag}`}
              type="button"
              onClick={() => toggleTag(tag)}
              className="inline-flex items-center gap-1 rounded-full border border-indigo-500/50 bg-indigo-500/20 px-2.5 py-0.5 text-[11px] text-indigo-200"
            >
              <span>#{tag}</span>
              <i className="fa-solid fa-xmark text-[9px]" />
            </button>
          ))}
          {(workspace?.tags ?? [])
            .filter((t) => !selectedTags.includes(t.name))
            .map((t) => (
              <button
                key={`avail-${t.id}`}
                type="button"
                onClick={() => toggleTag(t.name)}
                className="rounded-full border border-slate-700 bg-slate-900 hover:border-indigo-400 px-2 py-0.5 text-[11px] text-slate-400 hover:text-slate-200"
              >
                + {t.name}
              </button>
            ))}
          <div className="inline-flex items-center gap-1">
            <input
              type="text"
              value={customTag}
              onChange={(e) => setCustomTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addCustomTag();
                }
              }}
              placeholder="Add tag..."
              className="w-24 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-indigo-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={addCustomTag}
              className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-indigo-400"
            >
              Add
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="font-mono text-[11px] text-slate-400">
          Applies any page reordering/rotations before uploading ({pageCount}p)
        </span>
        <button
          type="button"
          disabled={uploading}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-white transition"
        >
          <i className={`fa-solid ${uploading ? "fa-spinner fa-spin" : "fa-cloud-arrow-up"}`} />
          <span>{uploading ? "Uploading to DocForge..." : "Upload to DocForge"}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 font-mono text-[11px] text-rose-300 break-words">
          {error}
        </div>
      )}

      {result && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
          <span className="break-words">
            <i className="fa-solid fa-circle-check mr-1.5 text-emerald-400" />
            {result.message}
          </span>
          {result.open_url && (
            <a
              href={result.open_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/20 hover:bg-emerald-500/30 px-2.5 py-1 font-semibold text-emerald-100 shrink-0"
            >
              <span>Open in DocForge</span>
              <i className="fa-solid fa-arrow-up-right-from-square text-[10px]" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}
