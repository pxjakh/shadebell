import { parentPort } from "node:worker_threads";
import { runTask } from "./tasks.mjs";

parentPort.on("message", ({ index, task }) => parentPort.postMessage({ index, result: runTask(task) }));
