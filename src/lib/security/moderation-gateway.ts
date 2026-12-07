import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { z } from "zod";

const privateNetwork = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) privateNetwork.addSubnet(address, bits, "ipv4");

export function publicModerationUrl(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.search &&
      !url.port && !isIP(host) && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(host) &&
      !/\.(?:localhost|local|internal|test|invalid|onion)$/.test(host);
  } catch { return false; }
}

const verdictSchema = z.object({ decision: z.enum(["allow", "block", "review"]) });

export async function requestModeration(endpoint: string, token: string | undefined, payload: unknown, signal: AbortSignal) {
  if (!publicModerationUrl(endpoint)) throw new Error("Invalid moderation endpoint");
  const url = new URL(endpoint);
  const [address] = await lookup(url.hostname, { family: 4, all: true });
  signal.throwIfAborted();
  if (!address || privateNetwork.check(address.address, "ipv4")) throw new Error("Moderation endpoint did not resolve to a public address");
  const body = JSON.stringify(payload);
  const response = await new Promise<string>((resolve, reject) => {
    const upstream = request({
      hostname: address.address,
      servername: url.hostname,
      path: url.pathname,
      method: "POST",
      signal,
      agent: false,
      headers: { Host: url.host, Accept: "application/json", "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), ...(token ? { Authorization: "Bearer " + token } : {}) },
    }, (incoming) => {
      if (incoming.statusCode !== 200) {
        incoming.destroy();
        reject(new Error("Unexpected moderation status"));
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      incoming.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > 16384) incoming.destroy(new Error("Oversized moderation response"));
        else chunks.push(chunk);
      });
      incoming.on("error", reject);
      incoming.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    upstream.on("error", reject);
    upstream.end(body);
  });
  return verdictSchema.parse(JSON.parse(response)).decision;
}
