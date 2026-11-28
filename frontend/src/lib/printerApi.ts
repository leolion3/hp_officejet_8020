import type {
  DashboardData,
  PrintJobOptions,
  PrintJobResult,
  RawEndpointResult,
  ScanJobOptions,
} from "@/types/printer";

export interface PrinterApiClient {
  getDashboard(): Promise<DashboardData>;
  runScan(options: ScanJobOptions): Promise<{ blob: Blob; filename: string; contentType: string }>;
  submitPrint(file: File, options: PrintJobOptions): Promise<PrintJobResult>;
  inspectRaw(path: string): Promise<RawEndpointResult>;
}

export class HttpPrinterApiClient implements PrinterApiClient {
  constructor(private readonly apiPrefix: string = "/api") {}

  /**
   * Fetch live printer telemetry from /api/dashboard.
   * Hoare Triple: {P}: Backend reachable -> C: GET /api/dashboard -> {Q}: Returns DashboardData.
   */
  async getDashboard(): Promise<DashboardData> {
    const response = await fetch(`${this.apiPrefix}/dashboard`, { cache: "no-store" });
    return this.parseJsonOrThrow<DashboardData>(response);
  }

  /**
   * Trigger a Platen or ADF eSCL scan and return the binary Blob, filename, and MIME type.
   * Hoare Triple: {P}: Valid ScanJobOptions -> C: POST /api/scan -> {Q}: Returns Blob + metadata.
   */
  async runScan(
    options: ScanJobOptions
  ): Promise<{ blob: Blob; filename: string; contentType: string }> {
    const response = await fetch(`${this.apiPrefix}/scan`, {
      method: "POST",
      body: this.buildScanForm(options),
    });
    await this.assertOk(response);
    const contentType = response.headers.get("content-type") || options.docFormat;
    const ext = contentType.includes("zip") ? "zip" : contentType.includes("pdf") ? "pdf" : "jpg";
    return { blob: await response.blob(), filename: `scan.${ext}`, contentType };
  }

  /**
   * Submit a document and IPP 2.0 formatting options to /api/print.
   * Hoare Triple: {P}: Non-empty File and valid PrintJobOptions -> C: POST /api/print -> {Q}: Returns PrintJobResult.
   */
  async submitPrint(file: File, options: PrintJobOptions): Promise<PrintJobResult> {
    const form = this.buildPrintForm(file, options);
    const response = await fetch(`${this.apiPrefix}/print`, { method: "POST", body: form });
    return this.parseJsonOrThrow<PrintJobResult>(response);
  }

  /**
   * Fetch raw XML/text from any local printer path via /api/raw.
   * Hoare Triple: {P}: Relative path starting with '/' -> C: GET /api/raw -> {Q}: Returns RawEndpointResult.
   */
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
    return form;
  }

  private async parseJsonOrThrow<T>(response: Response): Promise<T> {
    await this.assertOk(response);
    return (await response.json()) as T;
  }

  private async assertOk(response: Response): Promise<void> {
    if (response.ok) return;
    const detail = await this.extractDetail(response);
    throw new Error(detail);
  }

  private async extractDetail(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as { detail?: string };
      return body.detail || response.statusText;
    } catch {
      return response.statusText || `HTTP ${response.status}`;
    }
  }
}

export const printerApi: PrinterApiClient = new HttpPrinterApiClient("/api");
