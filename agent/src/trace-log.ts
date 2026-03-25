import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type TraceEvent = {
  source: string;
  stage: "request" | "raw" | "formatted";
  method?: "GET" | "POST";
  path?: string;
  body?: unknown;
  data?: unknown;
  text?: string;
};

export type TraceWriter = (event: TraceEvent) => Promise<void> | void;

function now(): string {
  return new Date().toISOString().slice(11, 23);
}

export function resolveTraceLogPath(projectRoot: string, logPath: string): string {
  return resolve(projectRoot, logPath);
}

export function createTraceWriter(logPath: string): TraceWriter {
  mkdirSync(dirname(logPath), { recursive: true });
  return (event) => {
    const line = `[${now()}] [${event.source}] [${event.stage}] ${JSON.stringify({
      method: event.method,
      path: event.path,
      body: event.body,
      data: event.data,
      text: event.text,
    })}`;
    appendFileSync(logPath, line + "\n");
  };
}
