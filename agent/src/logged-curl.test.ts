import test from "node:test";
import assert from "node:assert/strict";
import {
  executeLoggedCurl,
  parseLoggedCurlArgs,
  type LoggedCurlApi,
  type LoggedCurlTraceEvent,
} from "./logged-curl.js";

test("parseLoggedCurlArgs parses phase command", () => {
  assert.deepEqual(parseLoggedCurlArgs(["phase"]), {
    command: "phase",
  });
});

test("parseLoggedCurlArgs parses action body and log path", () => {
  assert.deepEqual(
    parseLoggedCurlArgs(["action", '{"type":"choose","index":0}', "--log", "/tmp/trace.log"]),
    {
      command: "action",
      body: { type: "choose", index: 0 },
      logPath: "/tmp/trace.log",
    },
  );
});

test("executeLoggedCurl emits request and raw trace events and returns raw JSON text", async () => {
  const events: LoggedCurlTraceEvent[] = [];
  const fakeApi: LoggedCurlApi = async () => ({
    phase: "choose",
    context: "map",
    options: [{ index: 0, col: 5, row: 12, type: "monster" }],
  });

  const output = await executeLoggedCurl(
    { command: "phase" },
    fakeApi,
    async (event) => {
      events.push(event);
    },
  );

  assert.deepEqual(events, [
    {
      source: "curl",
      stage: "request",
      method: "GET",
      path: "/phase",
      body: undefined,
    },
    {
      source: "curl",
      stage: "raw",
      data: {
        phase: "choose",
        context: "map",
        options: [{ index: 0, col: 5, row: 12, type: "monster" }],
      },
    },
  ]);
  assert.equal(
    output,
    JSON.stringify(
      {
        phase: "choose",
        context: "map",
        options: [{ index: 0, col: 5, row: 12, type: "monster" }],
      },
      null,
      2,
    ),
  );
});
