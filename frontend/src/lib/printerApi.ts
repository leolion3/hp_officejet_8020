import type {
  DashboardData,
  DeviceInfo,
  LiveStatusData,
  PrintJobOptions,
  PrintJobResult,
  QuietModePayload,
  RawEndpointResult,
  ScanFileResult,
  ScanJobOptions,
} from "@/types/printer";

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
  submitPrint(file: File, options: PrintJobOptions): Promise<PrintJobResult>;
  inspectRaw(path: string): Promise<RawEndpointResult>;
}

export class HttpPrinterApiClient implements PrinterApiClient {
  constructor(private readonly apiPrefix: string = "/api") {}

  private parseDownloadFilename(
    disposition: string | null,
    requestedName: string,
    ext: string
  ): string {
    const utf8Match = disposition?.match(/filename\*=UTF-8''([^;\s]+)/i);
    if (utf8Match?.[1]) {
      return this.safeDecode(utf8Match[1], ext);
    }
    const basicMatch = disposition?.match(/filename="([^"]+)"/i);
    if (basicMatch?.[1]) {
      return basicMatch[1];
    }
    const stem = requestedName
      .trim()
      .replace(/\.(pdf|jpe?g|zip)$/i, "")
      .replace(/[<>:"/\\|?*]+/g, "_");
    return `${stem || "scan"}.${ext}`;
  }

  private safeDecode(encoded: string, ext: string): string {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return `scan.${ext}`;
    }
  }

  async getDashboard(): Promise<DashboardData> {
    const response = await fetch(`${this.apiPrefix}/dashboard`, { cache: "no-store" });
    return this.parseJsonOrThrow<DashboardData>(response);
  }

  async updateQuietMode(payload: QuietModePayload): Promise<DeviceInfo> {
    const response = await fetch(`${this.apiPrefix}/settings/quiet-mode`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return this.parseJsonOrThrow<DeviceInfo>(response);
  }

  subscribeLiveStatus(
    onData: (status: LiveStatusData) => void,
    onStateChange: (connected: boolean) => void
  ): () => void {
    const source = new EventSource(`${this.apiPrefix}/status/stream`);
    source.onopen = () => onStateChange(true);
    source.onerror = () => onStateChange(false);
    source.onmessage = (event) => {
      try {
        onData(JSON.parse(event.data) as LiveStatusData);
        onStateChange(true);
      } catch {
        // Ignore malformed SSE heartbeats
      }
    };
    return () => source.close();
  }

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
    const ext = contentType.includes("zip") ? "zip" : contentType.includes("pdf") ? "pdf" : "jpg";
    const filename = this.parseDownloadFilename(
      response.headers.get("content-disposition"),
      options.filename,
      ext
    );
    const file: ScanFileResult = { page: 1, blob: await response.blob(), filename, contentType };
    onFile?.(file);
    return [file];
  }

  async submitPrint(file: File, options: PrintJobOptions): Promise<PrintJobResult> {
    const response = await fetch(`${this.apiPrefix}/print`, {
      method: "POST",
      body: this.buildPrintForm(file, options),
    });
    return this.parseJsonOrThrow<PrintJobResult>(response);
  }

  async inspectRaw(path: string): Promise<RawEndpointResult> {
    const encoded = encodeURIComponent(path.trim());
    const response = await fetch(`${this.apiPrefix}/raw?path=${encoded}`, { cache: "no-store" });
    return this.parseJsonOrThrow<RawEndpointResult>(response);
  }

  private buildPrintForm(file: File, options: PrintJobOptions): FormData {
    const form = new FormData();
    form.append("file", file);
    form.append("copies", String(options.copies));
    form.append("media_size", options.mediaSize);
    form.append("media_type", options.mediaType);
    form.append("sides", options.sides);
    form.append("color_mode", options.colorMode);
    form.append("quality", String(options.quality));
    form.append("orientation", String(options.orientation));
    form.append("scaling", options.scaling);
    form.append("page_range", options.pageRange);
    return form;
  }

  private buildScanForm(options: ScanJobOptions): FormData {
    const form = new FormData();
    form.append("source", options.source);
    form.append("color_mode", options.colorMode);
    form.append("dpi", String(options.dpi));
    form.append("doc_format", options.docFormat);
    form.append("intent", options.intent);
    form.append("content_type", options.contentType);
    form.append("brightness", String(options.brightness));
    form.append("contrast", String(options.contrast));
    form.append("threshold", String(options.threshold));
    form.append("x_offset", String(options.xOffset));
    form.append("y_offset", String(options.yOffset));
    form.append("width", String(options.width));
    form.append("height", String(options.height));
    form.append("edge_detection", String(options.edgeDetection));
    form.append("multi_page", String(options.multiPage));
    form.append("filename", options.filename.trim());
    return form;
  }

  private async parseJsonOrThrow<T>(response: Response): Promise<T> {
    await this.assertOk(response);
    return (await response.json()) as T;
  }

  private async assertOk(response: Response): Promise<void> {
    if (response.ok) return;
    throw new Error(await this.extractDetail(response));
  }

  private async extractDetail(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as { detail?: string };
      return body.detail || response.statusText;
    } catch {
      return response.statusText || `HTTP ${response.status}`;
    }
  }

  private async consumeNdjsonScanStream(
    response: Response,
    onFile?: (file: ScanFileResult) => void
  ): Promise<ScanFileResult[]> {
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Browser does not support streaming scan responses.");
    const decoder = new TextDecoder();
    const files: ScanFileResult[] = [];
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
    return files;
  }

  private dispatchNdjsonLines(
    lines: string[],
    files: ScanFileResult[],
    onFile?: (file: ScanFileResult) => void
  ): void {
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const msg = JSON.parse(trimmed) as {
        page?: number;
        filename?: string;
        content_type?: string;
        data?: string;
        error?: string;
      };
      if (msg.error) throw new Error(msg.error);
      if (!msg.data || !msg.filename || !msg.content_type) continue;
      const file: ScanFileResult = {
        page: msg.page ?? files.length + 1,
        filename: msg.filename,
        contentType: msg.content_type,
        blob: this.base64ToBlob(msg.data, msg.content_type),
      };
      files.push(file);
      onFile?.(file);
    }
  }

  private base64ToBlob(base64: string, contentType: string): Blob {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: contentType });
  }

  private parseDownloadFilename(
    disposition: string | null,
    requestedName: string,
    ext: string
  ): string {
    const utf8Match = disposition?.match(/filename\*=UTF-8''([^;\s]+)/i);
    if (utf8Match?.[1]) {
      return this.safeDecode(utf8Match[1], ext);
    }
    const basicMatch = disposition?.match(/filename="([^"]+)"/i);
    if (basicMatch?.[1]) {
      return basicMatch[1];
    }
    const stem = requestedName
      .trim()
      .replace(/\.(pdf|jpe?g|zip)$/i, "")
      .replace(/[<>:"/\\|?*]+/g, "_");
    return `${stem || "scan"}.${ext}`;
  }

  private safeDecode(encoded: string, ext: string): string {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return `scan.${ext}`;
    }
  }
}

export const printerApi: PrinterApiClient = new HttpPrinterApiClient("/api");
