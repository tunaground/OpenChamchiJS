import type { RealtimePublisher } from "../../ports/realtime";
import { getWsApiUrl, getWsApiKey } from "../../config.server";

const PUBLISH_TIMEOUT_MS = 3000;
const PUBLISH_ATTEMPTS = 2;

export class WsPublisher implements RealtimePublisher {
  async publish(channel: string, event: string, data: unknown): Promise<void> {
    const apiUrl = await getWsApiUrl();
    const apiKey = await getWsApiKey();

    if (!apiUrl || !apiKey) {
      throw new Error("WS server URL or API key is not configured");
    }

    // A hung ws-server must not hold up the request that created the
    // response. One retry covers a blip; a duplicate delivery is harmless
    // because subscribers dedupe by response id.
    let lastError: unknown;
    for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt++) {
      try {
        const response = await fetch(`${apiUrl}/publish`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({ channel, event, data }),
          signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
        });

        if (response.ok) return;

        const body = await response.text();
        lastError = new Error(`WS publish failed (${response.status}): ${body}`);
        // A rejected request (bad key, bad payload) fails the same way again
        if (response.status < 500) break;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }
}
