import { demoPrinterApi, IS_DEMO_MODE } from "@/lib/demoApi";
import type {
  AdminAuthStatus,
  DashboardData,
  DeviceInfo,
  DismissedAlertsState,
  DocForgeConfigPayload,
  DocForgeStatus,
  DocForgeUploadPayload,
  DocForgeUploadResult,
  DocForgeWorkspace,
  DuplexCompleteOptions,
  DuplexSessionInfo,
  FlatbedSessionInfo,
  LiveStatusData,
  OsDiagnosticsData,
  PdfPageOperation,
  PrintJobOptions,
  PrintJobResult,
  QuietModePayload,
  RawEndpointResult,
  ScanFileResult,
  ScanJobOptions,
  ConsumableItem,
  VirtualInkCalibratePayload
} from "@/types/printer";

export class DuplexMismatchError extends Error {
  constructor(
    message: string,
    public readonly sessionId: string,
    public readonly oddPageCount: number,
    public readonly evenPageCount: number
  ) {
    super(message);
    this.name = "DuplexMismatchError";
  }
}

interface NdjsonScanMessage {
  page?: number;
  filename?: string;
  content_type?: string;
  data?: string;
  error?: string;
}

export interface PrinterApiClient {
  getDashboard(): Promise<DashboardData>;
  updateQuietMode(payload: QuietModePayload): Promise<DeviceInfo>;
  subscribeLiveStatus(
    onData: (status: LiveStatusData) => void,
    onStateChange: (connected: boolean) => void
  ): () => void;
  runScan(
    options: ScanJobOptions,
    onFile?: (file: ScanFileResult) => void
  ): Promise<ScanFileResult[]>;
  getActiveDuplexSession(): Promise<DuplexSessionInfo | null>;
  startDuplexScan(options: ScanJobOptions): Promise<DuplexSessionInfo>;
  completeDuplexScan(
    sessionId: string,
    options: DuplexCompleteOptions
  ): Promise<ScanFileResult>;
  downloadDuplexOddOnly(
    sessionId: string,
    filename?: string
  ): Promise<ScanFileResult>;
  cancelDuplexScan(sessionId: string): Promise<void>;
  getActiveFlatbedSession(): Promise<FlatbedSessionInfo | null>;
  startFlatbedSession(options: ScanJobOptions): Promise<FlatbedSessionInfo>;
  addFlatbedPage(sessionId: string): Promise<FlatbedSessionInfo>;
  removeLastFlatbedPage(sessionId: string): Promise<FlatbedSessionInfo | null>;
  finishFlatbedSession(sessionId: string, filename?: string): Promise<ScanFileResult>;
  cancelFlatbedSession(sessionId: string): Promise<void>;
  reorganizePdf(
    pdfBlob: Blob,
    operations: PdfPageOperation[],
    filename?: string
  ): Promise<ScanFileResult>;
  submitPrint(file: File, options: PrintJobOptions): Promise<PrintJobResult>;
  inspectRaw(path: string): Promise<RawEndpointResult>;
  calibrateVirtualInk(
    station: string,
    payload: VirtualInkCalibratePayload
  ): Promise<ConsumableItem[]>;
  clearVirtualInk(station: string): Promise<ConsumableItem[]>;
  getAdminAuthStatus(): Promise<AdminAuthStatus>;
  loginAdmin(username: string, password: string): Promise<AdminAuthStatus>;
  logoutAdmin(): Promise<AdminAuthStatus>;
  setAdminLock(enabled: boolean): Promise<AdminAuthStatus>;
  dismissAlert(kind: "category" | "alert", key: string): Promise<DismissedAlertsState>;
  restoreAlerts(kind?: "category" | "alert", key?: string): Promise<DismissedAlertsState>;
  diagnoseOsIntegration(): Promise<OsDiagnosticsData>;
  getDocForgeStatus(): Promise<DocForgeStatus>;
  updateDocForgeConfig(payload: DocForgeConfigPayload): Promise<DocForgeStatus>;
  getDocForgeWorkspace(): Promise<DocForgeWorkspace>;
  fetchDocForgePdf(docId: string, fallbackTitle?: string): Promise<File>;
  uploadScanToDocForge(payload: DocForgeUploadPayload): Promise<DocForgeUploadResult>;
}

export class HttpPrinterApiClient implements PrinterApiClient {
  constructor(private readonly apiPrefix: string = "/api") {}

  /**
   * Fetch aggregated printer telemetry from the dashboard endpoint.
   *
   * Hoare Triple:
   *   {P}: apiPrefix points to a reachable HP control backend.
   *   C:   Issue uncached GET /dashboard and parse JSON response.
   *   {Q}: Returns DashboardData or throws Error on non-2xx response.
   *
   * @returns Aggregated DashboardData payload.
   * @throws Error when the HTTP response is not OK.
   */
  async getDashboard(): Promise<DashboardData> {
    const response = await fetch(`${this.apiPrefix}/dashboard`, { cache: "no-store" });
    return this.parseJsonOrThrow<DashboardData>(response);
  }

  /**
   * Persist Quiet Print Mode and optional schedule settings.
   *
   * Hoare Triple:
   *   {P}: payload contains valid QuietModePayload fields.
   *   C:   PUT JSON payload to /settings/quiet-mode.
   *   {Q}: Returns updated DeviceInfo or throws Error on failure.
   *
   * @param payload Quiet mode toggle and schedule window.
   * @returns Updated DeviceInfo from the printer.
   * @throws Error when the printer rejects the update.
   */
  async updateQuietMode(payload: QuietModePayload): Promise<DeviceInfo> {
    const response = await fetch(`${this.apiPrefix}/settings/quiet-mode`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return this.parseJsonOrThrow<DeviceInfo>(response);
  }

  /**
   * Subscribe to server-sent live print and scan engine updates.
   *
   * Hoare Triple:
   *   {P}: onData and onStateChange are valid callbacks.
   *   C:   Open EventSource on /status/stream and bind lifecycle handlers.
   *   {Q}: Returns idempotent cleanup closure that closes the EventSource.
   *
   * @param onData Callback invoked with each parsed LiveStatusData snapshot.
   * @param onStateChange Callback invoked when SSE connectivity changes.
   * @returns Unsubscribe function that closes the underlying stream.
   */
  subscribeLiveStatus(
    onData: (status: LiveStatusData) => void,
    onStateChange: (connected: boolean) => void
  ): () => void {
    const source = new EventSource(`${this.apiPrefix}/status/stream`);
    source.onopen = () => onStateChange(true);
    source.onerror = () => onStateChange(false);
    source.onmessage = (event) => this.handleLiveStatusMessage(event.data, onData, onStateChange);
    return () => source.close();
  }

  /**
   * Execute a flatbed, combined ADF, or per-sheet streaming ADF scan.
   *
   * Hoare Triple:
   *   {P}: options is a valid ScanJobOptions configuration.
   *   C:   POST scan form; stream NDJSON pages or read single binary response.
   *   {Q}: Returns all downloaded ScanFileResult items and invokes onFile per file.
   *
   * @param options Scan parameters including source, format, and optional filename.
   * @param onFile Optional callback triggered as each file finishes downloading.
   * @returns Ordered array of downloaded scan files.
   * @throws Error on HTTP failure, stream error, or scanner error payload.
   */
  async runScan(
    options: ScanJobOptions,
    onFile?: (file: ScanFileResult) => void
  ): Promise<ScanFileResult[]> {
    const response = await fetch(`${this.apiPrefix}/scan`, {
      method: "POST",
      body: this.buildScanForm(options),
    });
    await this.assertOk(response);
    const contentType = response.headers.get("content-type") || options.docFormat;
    if (contentType.includes("application/x-ndjson")) {
      return this.consumeNdjsonScanStream(response, onFile);
    }
    const file = await this.resolveSingleScanFile(response, options, contentType);
    onFile?.(file);
    return [file];
  }

  /**
   * Fetch the latest active manual duplex scan session cached on the backend, if any.
   */
  async getActiveDuplexSession(): Promise<DuplexSessionInfo | null> {
    const response = await fetch(`${this.apiPrefix}/scan/duplex/active`, { cache: "no-store" });
    return this.parseJsonOrThrow<DuplexSessionInfo | null>(response);
  }

  /**
   * Execute Pass 1 of a manual double-sided ADF scan and cache odd pages (1, 3, 5, ...).
   */
  async startDuplexScan(options: ScanJobOptions): Promise<DuplexSessionInfo> {
    const response = await fetch(`${this.apiPrefix}/scan/duplex/start`, {
      method: "POST",
      body: this.buildDuplexStartForm(options),
    });
    return this.parseJsonOrThrow<DuplexSessionInfo>(response);
  }

  /**
   * Execute Pass 2 (even pages), interleave with cached Pass 1 pages, and download a single PDF.
   */
  async completeDuplexScan(
    sessionId: string,
    options: DuplexCompleteOptions
  ): Promise<ScanFileResult> {
    const encoded = encodeURIComponent(sessionId);
    const response = await fetch(`${this.apiPrefix}/scan/duplex/${encoded}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reverse_even: options.reverseEven,
        rotate_even_180: options.rotateEven180,
        allow_mismatch: Boolean(options.allowMismatch),
        use_cached_even: Boolean(options.useCachedEven),
        filename: options.filename !== undefined ? options.filename.trim() : null,
      }),
    });
    if (response.status === 409) {
      await this.throwDuplexMismatch(response);
    }
    await this.assertOk(response);
    return this.resolveDuplexPdfFile(response, options.filename ?? "");
  }

  /**
   * Download only the cached Pass 1 odd pages as a single PDF and clear the duplex session.
   */
  async downloadDuplexOddOnly(
    sessionId: string,
    filename?: string
  ): Promise<ScanFileResult> {
    const encoded = encodeURIComponent(sessionId);
    const query = filename !== undefined ? `?filename=${encodeURIComponent(filename.trim())}` : "";
    const response = await fetch(`${this.apiPrefix}/scan/duplex/${encoded}/odd-only${query}`, {
      method: "POST",
    });
    await this.assertOk(response);
    return this.resolveDuplexPdfFile(response, filename ?? "");
  }

  /**
   * Cancel and discard a pending manual duplex scan session on the backend.
   */
  async cancelDuplexScan(sessionId: string): Promise<void> {
    const encoded = encodeURIComponent(sessionId);
    const response = await fetch(`${this.apiPrefix}/scan/duplex/${encoded}`, {
      method: "DELETE",
    });
    await this.assertOk(response);
  }

  /**
   * Fetch the latest active multi-page flatbed scan session cached on the backend, if any.
   */
  async getActiveFlatbedSession(): Promise<FlatbedSessionInfo | null> {
    const response = await fetch(`${this.apiPrefix}/scan/flatbed/active`, { cache: "no-store" });
    return this.parseJsonOrThrow<FlatbedSessionInfo | null>(response);
  }

  /**
   * Scan page 1 on the flatbed and open a multi-page flatbed session.
   */
  async startFlatbedSession(options: ScanJobOptions): Promise<FlatbedSessionInfo> {
    const response = await fetch(`${this.apiPrefix}/scan/flatbed/start`, {
      method: "POST",
      body: this.buildFlatbedStartForm(options),
    });
    return this.parseJsonOrThrow<FlatbedSessionInfo>(response);
  }

  /**
   * Scan the next flatbed sheet and append it to an active multi-page flatbed session.
   */
  async addFlatbedPage(sessionId: string): Promise<FlatbedSessionInfo> {
    const encoded = encodeURIComponent(sessionId);
    const response = await fetch(`${this.apiPrefix}/scan/flatbed/${encoded}/next`, {
      method: "POST",
    });
    return this.parseJsonOrThrow<FlatbedSessionInfo>(response);
  }

  /**
   * Remove the most recently scanned flatbed page; returns null if the session became empty.
   */
  async removeLastFlatbedPage(sessionId: string): Promise<FlatbedSessionInfo | null> {
    const encoded = encodeURIComponent(sessionId);
    const response = await fetch(`${this.apiPrefix}/scan/flatbed/${encoded}/last`, {
      method: "DELETE",
    });
    return this.parseJsonOrThrow<FlatbedSessionInfo | null>(response);
  }

  /**
   * Combine all cached flatbed pages into one download and close the session.
   */
  async finishFlatbedSession(sessionId: string, filename?: string): Promise<ScanFileResult> {
    const encoded = encodeURIComponent(sessionId);
    const response = await fetch(`${this.apiPrefix}/scan/flatbed/${encoded}/finish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: filename !== undefined ? filename.trim() : null,
      }),
    });
    await this.assertOk(response);
    return this.resolveSessionFile(response, filename ?? "");
  }

  /**
   * Cancel and discard an active multi-page flatbed scan session.
   */
  async cancelFlatbedSession(sessionId: string): Promise<void> {
    const encoded = encodeURIComponent(sessionId);
    const response = await fetch(`${this.apiPrefix}/scan/flatbed/${encoded}`, {
      method: "DELETE",
    });
    await this.assertOk(response);
  }

  /**
   * Reorder, rotate, or remove pages in a scanned PDF via the backend pypdf engine.
   */
  async reorganizePdf(
    pdfBlob: Blob,
    operations: PdfPageOperation[],
    filename?: string
  ): Promise<ScanFileResult> {
    const form = new FormData();
    form.append("file", pdfBlob, "scan.pdf");
    form.append("operations", JSON.stringify(operations));
    form.append("filename", (filename ?? "").trim());
    const response = await fetch(`${this.apiPrefix}/pdf/reorganize`, {
      method: "POST",
      body: form,
    });
    await this.assertOk(response);
    return this.resolveSessionFile(response, filename ?? "", "pdf");
  }

  /**
   * Upload a document and submit an IPP 2.0 print job.
   *
   * Hoare Triple:
   *   {P}: file is a non-empty File and options is a valid PrintJobOptions.
   *   C:   POST multipart form data to /print.
   *   {Q}: Returns PrintJobResult or throws Error on HTTP failure.
   *
   * @param file Document file to print.
   * @param options IPP print parameters.
   * @returns Backend IPP submission result.
   * @throws Error when the print submission fails.
   */
  async submitPrint(file: File, options: PrintJobOptions): Promise<PrintJobResult> {
    const response = await fetch(`${this.apiPrefix}/print`, {
      method: "POST",
      body: this.buildPrintForm(file, options),
    });
    return this.parseJsonOrThrow<PrintJobResult>(response);
  }

  /**
   * Fetch a raw LEDM or eSCL endpoint payload for inspection.
   *
   * Hoare Triple:
   *   {P}: path is a relative printer endpoint string.
   *   C:   GET /raw with URL-encoded path query parameter.
   *   {Q}: Returns RawEndpointResult or throws Error on non-2xx response.
   *
   * @param path Relative path on the printer host.
   * @returns Raw status, content type, and body payload.
   * @throws Error when the backend rejects the path or printer request fails.
   */
  async inspectRaw(path: string): Promise<RawEndpointResult> {
    const encoded = encodeURIComponent(path.trim());
    const response = await fetch(`${this.apiPrefix}/raw?path=${encoded}`, { cache: "no-store" });
    return this.parseJsonOrThrow<RawEndpointResult>(response);
  }

  /**
   * Parse and forward a single SSE payload without breaking on malformed heartbeats.
   *
   * @param rawData Raw string data from the MessageEvent.
   * @param onData Consumer callback for parsed status snapshots.
   * @param onStateChange Callback marking stream connectivity as active.
   */
  private handleLiveStatusMessage(
    rawData: string,
    onData: (status: LiveStatusData) => void,
    onStateChange: (connected: boolean) => void
  ): void {
    try {
      onData(JSON.parse(rawData) as LiveStatusData);
      onStateChange(true);
    } catch {
      // Ignore malformed SSE heartbeats
    }
  }

  /**
   * Convert a non-streaming binary scan response into a single ScanFileResult.
   *
   * @param response Completed Fetch response containing binary scan data.
   * @param options Original scan options for fallback filename derivation.
   * @param contentType Resolved MIME type of the response.
   * @returns Single-page ScanFileResult.
   */
  private async resolveSingleScanFile(
    response: Response,
    options: ScanJobOptions,
    contentType: string
  ): Promise<ScanFileResult> {
    const ext = contentType.includes("zip") ? "zip" : contentType.includes("pdf") ? "pdf" : "jpg";
    const filename = this.parseDownloadFilename(
      response.headers.get("content-disposition"),
      options.filename,
      ext
    );
    return { page: 1, blob: await response.blob(), filename, contentType };
  }

  private async resolveDuplexPdfFile(
    response: Response,
    requestedName: string
  ): Promise<ScanFileResult> {
    return this.resolveSessionFile(response, requestedName, "pdf");
  }

  private async resolveSessionFile(
    response: Response,
    requestedName: string,
    fallbackExt?: string
  ): Promise<ScanFileResult> {
    const contentType = response.headers.get("content-type") || "application/pdf";
    const ext =
      fallbackExt ||
      (contentType.includes("zip") ? "zip" : contentType.includes("pdf") ? "pdf" : "jpg");
    const filename = this.parseDownloadFilename(
      response.headers.get("content-disposition"),
      requestedName,
      ext
    );
    const rawPages =
      response.headers.get("x-duplex-total-pages") || response.headers.get("x-scan-total-pages");
    const parsedPages = rawPages ? Number.parseInt(rawPages, 10) : NaN;
    return {
      page: 1,
      blob: await response.blob(),
      filename,
      contentType,
      totalPages: Number.isFinite(parsedPages) ? parsedPages : undefined,
    };
  }

  private async throwDuplexMismatch(response: Response): Promise<never> {
    const body = (await response.json().catch(() => ({}))) as {
      detail?: string;
      code?: string;
      session_id?: string;
      odd_page_count?: number;
      even_page_count?: number;
    };
    if (
      body.code === "duplex_page_mismatch" &&
      body.session_id &&
      typeof body.odd_page_count === "number" &&
      typeof body.even_page_count === "number"
    ) {
      throw new DuplexMismatchError(
        body.detail || "Pass 2 page count did not match Pass 1.",
        body.session_id,
        body.odd_page_count,
        body.even_page_count
      );
    }
    throw new Error(body.detail || response.statusText || "HTTP 409");
  }

  /**
   * Stream an NDJSON multi-file scan response and guarantee reader cleanup.
   *
   * @param response Streaming Fetch response with application/x-ndjson body.
   * @param onFile Optional per-page callback.
   * @returns Array of all received ScanFileResult objects.
   * @throws Error when streaming is unsupported or a line contains an error.
   */
  private async consumeNdjsonScanStream(
    response: Response,
    onFile?: (file: ScanFileResult) => void
  ): Promise<ScanFileResult[]> {
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Browser does not support streaming scan responses.");
    const files: ScanFileResult[] = [];
    try {
      await this.readNdjsonChunks(reader, files, onFile);
      return files;
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }

  /**
   * Incrementally decode UTF-8 chunks into newline-delimited JSON lines.
   *
   * @param reader Active ReadableStreamDefaultReader over response bytes.
   * @param files Accumulator array for decoded scan files.
   * @param onFile Optional per-page callback.
   */
  private async readNdjsonChunks(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    files: ScanFileResult[],
    onFile?: (file: ScanFileResult) => void
  ): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    // Loop invariant: files holds all completed pages parsed from earlier NDJSON lines.
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      const lines = buffer.split("\n");
      buffer = done ? "" : (lines.pop() ?? "");
      this.dispatchNdjsonLines(lines, files, onFile);
      if (done) break;
    }
  }

  /**
   * Parse a batch of complete NDJSON lines and emit each valid file.
   *
   * @param lines Complete newline-separated strings from the current chunk.
   * @param files Accumulator array for decoded scan files.
   * @param onFile Optional per-page callback.
   */
  private dispatchNdjsonLines(
    lines: string[],
    files: ScanFileResult[],
    onFile?: (file: ScanFileResult) => void
  ): void {
    // Loop invariant: files contains every non-empty valid file from processed lines.
    for (const raw of lines) {
      const file = this.parseNdjsonLine(raw, files.length + 1);
      if (!file) continue;
      files.push(file);
      onFile?.(file);
    }
  }

  /**
   * Decode a single NDJSON line into a ScanFileResult or throw on backend error.
   *
   * @param raw Raw line string.
   * @param fallbackPage Page number used when the server omits page index.
   * @returns Parsed ScanFileResult, or null for blank/incomplete lines.
   * @throws Error if the JSON payload carries an error field.
   */
  private parseNdjsonLine(raw: string, fallbackPage: number): ScanFileResult | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const msg = JSON.parse(trimmed) as NdjsonScanMessage;
    if (msg.error) throw new Error(msg.error);
    if (!msg.data || !msg.filename || !msg.content_type) return null;
    return {
      page: msg.page ?? fallbackPage,
      filename: msg.filename,
      contentType: msg.content_type,
      blob: this.base64ToBlob(msg.data, msg.content_type),
    };
  }

  /**
   * Decode an ASCII Base64 string into a typed Blob.
   *
   * @param base64 Base64-encoded binary payload.
   * @param contentType MIME type assigned to the resulting Blob.
   * @returns Decoded Blob instance.
   */
  private base64ToBlob(base64: string, contentType: string): Blob {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    // Loop invariant: bytes[0..i-1] equals the decoded byte values of binary[0..i-1].
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: contentType });
  }

  /**
   * Resolve download filename from Content-Disposition or fallback to requested name.
   *
   * @param disposition Raw Content-Disposition response header.
   * @param requestedName User-supplied filename input.
   * @param ext Safe file extension without leading dot.
   * @returns Sanitized download filename including extension.
   */
  private parseDownloadFilename(
    disposition: string | null,
    requestedName: string,
    ext: string
  ): string {
    const utf8Match = disposition?.match(/filename\*=UTF-8''([^;\s"]+)/i);
    if (utf8Match?.[1]) return this.safeDecode(utf8Match[1], ext);
    const basicMatch = disposition?.match(/filename="([^"]+)"/i);
    if (basicMatch?.[1]) return basicMatch[1];
    const stem = requestedName
      .trim()
      .replace(/\.(pdf|jpe?g|zip)$/i, "")
      .replace(/[<>:"/\\|?*]+/g, "_");
    return `${stem || "scan"}.${ext}`;
  }

  /**
   * Safely percent-decode an RFC 5987 filename without throwing on malformed input.
   *
   * @param encoded Percent-encoded UTF-8 filename.
   * @param ext Fallback extension if decoding fails.
   * @returns Decoded filename or fallback `scan.<ext>`.
   */
  private safeDecode(encoded: string, ext: string): string {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return `scan.${ext}`;
    }
  }

  /**
   * Build multipart FormData for an IPP print submission.
   *
   * @param file Document file to upload.
   * @param options Print job configuration.
   * @returns Populated FormData payload.
   */
  private buildPrintForm(file: File, options: PrintJobOptions): FormData {
    return this.createFormData({
      file,
      copies: String(options.copies),
      media_size: options.mediaSize,
      media_type: options.mediaType,
      sides: options.sides,
      color_mode: options.colorMode,
      quality: String(options.quality),
      orientation: String(options.orientation),
      scaling: options.scaling,
      page_range: options.pageRange,
    });
  }

  /**
   * Build multipart FormData for an eSCL scan request.
   *
   * @param options Scan job configuration.
   * @returns Populated FormData payload.
   */
  private buildScanForm(options: ScanJobOptions): FormData {
    return this.createFormData({
      source: options.source,
      color_mode: options.colorMode,
      dpi: String(options.dpi),
      doc_format: options.docFormat,
      intent: options.intent,
      content_type: options.contentType,
      brightness: String(options.brightness),
      contrast: String(options.contrast),
      threshold: String(options.threshold),
      x_offset: String(options.xOffset),
      y_offset: String(options.yOffset),
      width: String(options.width),
      height: String(options.height),
      edge_detection: String(options.edgeDetection),
      multi_page: String(options.multiPage),
      filename: options.filename.trim(),
    });
  }

  private buildDuplexStartForm(options: ScanJobOptions): FormData {
    return this.createFormData({
      color_mode: options.colorMode,
      dpi: String(options.dpi),
      intent: options.intent,
      content_type: options.contentType,
      brightness: String(options.brightness),
      contrast: String(options.contrast),
      threshold: String(options.threshold),
      x_offset: String(options.xOffset),
      y_offset: String(options.yOffset),
      width: String(options.width),
      height: String(options.height),
      edge_detection: String(options.edgeDetection),
      filename: options.filename.trim(),
    });
  }

  private buildFlatbedStartForm(options: ScanJobOptions): FormData {
    return this.createFormData({
      color_mode: options.colorMode,
      dpi: String(options.dpi),
      doc_format: options.docFormat,
      intent: options.intent,
      content_type: options.contentType,
      brightness: String(options.brightness),
      contrast: String(options.contrast),
      threshold: String(options.threshold),
      x_offset: String(options.xOffset),
      y_offset: String(options.yOffset),
      width: String(options.width),
      height: String(options.height),
      edge_detection: String(options.edgeDetection),
      filename: options.filename.trim(),
    });
  }

  /**
   * Convert a key-value map into a FormData instance.
   *
   * @param entries Field map of string or Blob values.
   * @returns Populated FormData instance.
   */
  private createFormData(entries: Record<string, string | Blob>): FormData {
    const form = new FormData();
    // Loop invariant: form contains all key-value pairs visited so far.
    for (const [key, value] of Object.entries(entries)) {
      form.append(key, value);
    }
    return form;
  }

  /**
   * Validate an HTTP response and deserialize its JSON body.
   *
   * @param response Fetch Response object.
   * @returns Deserialized JSON payload typed as T.
   * @throws Error if response.ok is false.
   */
  private async parseJsonOrThrow<T>(response: Response): Promise<T> {
    await this.assertOk(response);
    return (await response.json()) as T;
  }

  /**
   * Assert that an HTTP response has a 2xx status code.
   *
   * @param response Fetch Response object.
   * @throws Error containing backend detail or HTTP status text.
   */
  private async assertOk(response: Response): Promise<void> {
    if (response.ok) return;
    throw new Error(await this.extractDetail(response));
  }

  /**
   * Extract a human-readable error message from a failed HTTP response.
   *
   * @param response Failed Fetch Response object.
   * @returns Backend `detail` string or HTTP status fallback.
   */
  private async extractDetail(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as { detail?: string };
      return body.detail || response.statusText;
    } catch {
      return response.statusText || `HTTP ${response.status}`;
    }
  }

  /**
   * Record a cartridge swap or manual ink calibration baseline for a slot.
   *
   * Hoare Triple:
   *   {P}: station identifies an ink slot; payload has starting_pct in 0..100.
   *   C:   PUT JSON payload to /ink/virtual/{station}.
   *   {Q}: Returns updated ConsumableItem list or throws Error on failure.
   *
   * @param station Printer cartridge station ID ("1"-"4").
   * @param payload Tank capacity and starting percentage.
   * @returns Refreshed ConsumableItem array including virtual_gauge.
   * @throws Error when the backend rejects the calibration request.
   */
  async calibrateVirtualInk(
    station: string,
    payload: VirtualInkCalibratePayload
  ): Promise<ConsumableItem[]> {
    const encoded = encodeURIComponent(station);
    const response = await fetch(`${this.apiPrefix}/ink/virtual/${encoded}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return this.parseJsonOrThrow<ConsumableItem[]>(response);
  }

  /**
   * Remove a virtual ink override for a cartridge slot.
   *
   * Hoare Triple:
   *   {P}: station identifies an ink slot.
   *   C:   DELETE /ink/virtual/{station}.
   *   {Q}: Returns updated ConsumableItem list falling back to chip telemetry.
   *
   * @param station Printer cartridge station ID ("1"-"4").
   * @returns Refreshed ConsumableItem array.
   * @throws Error when the backend request fails.
   */
  async clearVirtualInk(station: string): Promise<ConsumableItem[]> {
    const encoded = encodeURIComponent(station);
    const response = await fetch(`${this.apiPrefix}/ink/virtual/${encoded}`, {
      method: "DELETE",
    });
    return this.parseJsonOrThrow<ConsumableItem[]>(response);
  }

  async getAdminAuthStatus(): Promise<AdminAuthStatus> {
    const response = await fetch(`${this.apiPrefix}/auth/status`, { cache: "no-store" });
    return this.parseJsonOrThrow<AdminAuthStatus>(response);
  }

  async loginAdmin(username: string, password: string): Promise<AdminAuthStatus> {
    const response = await fetch(`${this.apiPrefix}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    return this.parseJsonOrThrow<AdminAuthStatus>(response);
  }

  async logoutAdmin(): Promise<AdminAuthStatus> {
    const response = await fetch(`${this.apiPrefix}/auth/logout`, { method: "POST" });
    return this.parseJsonOrThrow<AdminAuthStatus>(response);
  }

  async setAdminLock(enabled: boolean): Promise<AdminAuthStatus> {
    const response = await fetch(`${this.apiPrefix}/auth/lock`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    return this.parseJsonOrThrow<AdminAuthStatus>(response);
  }

  async dismissAlert(kind: "category" | "alert", key: string): Promise<DismissedAlertsState> {
    const response = await fetch(`${this.apiPrefix}/alerts/dismiss`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, key }),
    });
    return this.parseJsonOrThrow<DismissedAlertsState>(response);
  }

  async restoreAlerts(kind?: "category" | "alert", key?: string): Promise<DismissedAlertsState> {
    const response = await fetch(`${this.apiPrefix}/alerts/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: kind ?? null, key: key ?? null }),
    });
    return this.parseJsonOrThrow<DismissedAlertsState>(response);
  }

  async diagnoseOsIntegration(): Promise<OsDiagnosticsData> {
    const response = await fetch(`${this.apiPrefix}/os/diagnostics`, { cache: "no-store" });
    return this.parseJsonOrThrow<OsDiagnosticsData>(response);
  }

  async getDocForgeStatus(): Promise<DocForgeStatus> {
    const response = await fetch(`${this.apiPrefix}/docforge/status`, { cache: "no-store" });
    return this.parseJsonOrThrow<DocForgeStatus>(response);
  }

  async updateDocForgeConfig(payload: DocForgeConfigPayload): Promise<DocForgeStatus> {
    const response = await fetch(`${this.apiPrefix}/docforge/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return this.parseJsonOrThrow<DocForgeStatus>(response);
  }

  async getDocForgeWorkspace(): Promise<DocForgeWorkspace> {
    const response = await fetch(`${this.apiPrefix}/docforge/workspace`, { cache: "no-store" });
    return this.parseJsonOrThrow<DocForgeWorkspace>(response);
  }

  async fetchDocForgePdf(docId: string, fallbackTitle?: string): Promise<File> {
    const encoded = encodeURIComponent(docId);
    const response = await fetch(`${this.apiPrefix}/docforge/documents/${encoded}/pdf`, {
      cache: "no-store",
    });
    await this.assertOk(response);
    const blob = await response.blob();
    const filename = this.parseDownloadFilename(
      response.headers.get("content-disposition"),
      fallbackTitle || docId,
      "pdf"
    );
    return new File([blob], filename, { type: "application/pdf" });
  }

  async uploadScanToDocForge(payload: DocForgeUploadPayload): Promise<DocForgeUploadResult> {
    const form = new FormData();
    form.append("file", payload.blob, payload.filename || "scan.pdf");
    form.append("title", payload.title);
    if (payload.projectId) form.append("project_id", payload.projectId);
    if (payload.folderId) form.append("folder_id", payload.folderId);
    if (payload.categoryId) form.append("category_id", payload.categoryId);
    form.append("tags", JSON.stringify(payload.tags ?? []));
    if (payload.source) form.append("source", payload.source);
    if (payload.pageCount !== undefined) form.append("page_count", String(payload.pageCount));
    const response = await fetch(`${this.apiPrefix}/docforge/upload-scan`, {
      method: "POST",
      body: form,
    });
    return this.parseJsonOrThrow<DocForgeUploadResult>(response);
  }
}

export const printerApi: PrinterApiClient = IS_DEMO_MODE
  ? demoPrinterApi
  : new HttpPrinterApiClient("/api");
