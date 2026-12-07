import { demoControlApi, IS_DEMO_MODE } from "@/lib/demoApi";
import type {
  ActionResult,
  CdmTelemetryData,
  ControlSnapshot,
  CopyDefaults,
  DevicePolicy,
  FirmwareControlInfo,
  NetAppsConfig,
  PrintDefaults,
} from "@/types/control";

export interface ControlApiClient {
  getSnapshot(): Promise<ControlSnapshot>;
  runInternalPrint(jobType: string): Promise<ActionResult>;
  triggerCalibration(): Promise<ActionResult>;
  powerCycle(): Promise<ActionResult>;
  resetOnBoot(mode: string): Promise<ActionResult>;
  factoryReset(mode: string): Promise<ActionResult>;
  saveTray(mediaSize: string, mediaType: string, trayLock: string): Promise<ActionResult>;
  savePrintDefaults(cfg: PrintDefaults): Promise<ActionResult>;
  saveCopyDefaults(cfg: CopyDefaults): Promise<ActionResult>;
  saveDevicePolicy(policy: DevicePolicy): Promise<ActionResult>;
  saveNetApps(cfg: NetAppsConfig): Promise<ActionResult>;
  saveFirmware(cfg: FirmwareControlInfo): Promise<ActionResult>;
  cancelJob(jobId: string): Promise<ActionResult>;
  addWalkup(name: string, hostname: string, shortcut: string): Promise<ActionResult>;
  deleteWalkup(uuid: string): Promise<ActionResult>;
  getTelemetry(category: string): Promise<CdmTelemetryData>;
}

export class HttpControlApiClient implements ControlApiClient {
  constructor(private readonly prefix: string = "/api/control") {}

  getSnapshot(): Promise<ControlSnapshot> {
    return this.request<ControlSnapshot>("GET", "/snapshot");
  }

  runInternalPrint(jobType: string): Promise<ActionResult> {
    return this.request<ActionResult>("POST", "/internal-print", { job_type: jobType });
  }

  triggerCalibration(): Promise<ActionResult> {
    return this.request<ActionResult>("POST", "/calibration");
  }

  powerCycle(): Promise<ActionResult> {
    return this.request<ActionResult>("POST", "/power-cycle");
  }

  resetOnBoot(mode: string): Promise<ActionResult> {
    return this.request<ActionResult>("POST", "/reset-on-boot", { mode });
  }

  factoryReset(mode: string): Promise<ActionResult> {
    return this.request<ActionResult>("POST", "/factory-reset", { mode });
  }

  saveTray(mediaSize: string, mediaType: string, trayLock: string): Promise<ActionResult> {
    return this.request<ActionResult>("PUT", "/tray", {
      media_size: mediaSize,
      media_type: mediaType,
      tray_lock: trayLock,
    });
  }

  savePrintDefaults(cfg: PrintDefaults): Promise<ActionResult> {
    return this.request<ActionResult>("PUT", "/print-defaults", cfg);
  }

  saveCopyDefaults(cfg: CopyDefaults): Promise<ActionResult> {
    return this.request<ActionResult>("PUT", "/copy-defaults", cfg);
  }

  saveDevicePolicy(policy: DevicePolicy): Promise<ActionResult> {
    return this.request<ActionResult>("PUT", "/device-policy", policy);
  }

  saveNetApps(cfg: NetAppsConfig): Promise<ActionResult> {
    return this.request<ActionResult>("PUT", "/net-apps", cfg);
  }

  saveFirmware(cfg: FirmwareControlInfo): Promise<ActionResult> {
    return this.request<ActionResult>("PUT", "/firmware", cfg);
  }

  cancelJob(jobId: string): Promise<ActionResult> {
    return this.request<ActionResult>("POST", `/jobs/${encodeURIComponent(jobId)}/cancel`);
  }

  addWalkup(name: string, hostname: string, shortcut: string): Promise<ActionResult> {
    return this.request<ActionResult>("POST", "/walkup", { name, hostname, shortcut });
  }

  deleteWalkup(uuid: string): Promise<ActionResult> {
    return this.request<ActionResult>("DELETE", `/walkup/${encodeURIComponent(uuid)}`);
  }

  getTelemetry(category: string): Promise<CdmTelemetryData> {
    return this.request<CdmTelemetryData>("GET", `/telemetry/${encodeURIComponent(category)}`);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.prefix}${path}`, {
      method,
      cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let msg = res.statusText || `HTTP ${res.status}`;
      try {
        const err = (await res.json()) as { detail?: string };
        if (err.detail) msg = err.detail;
      } catch {
        // fallback to statusText
      }
      throw new Error(msg);
    }
    return (await res.json()) as T;
  }
}

export const controlApi: ControlApiClient = IS_DEMO_MODE
  ? demoControlApi
  : new HttpControlApiClient("/api/control");
