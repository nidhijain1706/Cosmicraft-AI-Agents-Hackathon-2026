/**
 * Minimal Server-Sent Events parser for `fetch()` response bodies.
 *
 * Browser `EventSource` only supports GET, but `POST /v1/chat/stream` needs a
 * JSON body, so we read `response.body` ourselves. Parsing follows the WHATWG
 * SSE rules that matter for our backend:
 * - lines end with `\n`, `\r\n` or `\r`, and may be split across chunks;
 * - a blank line dispatches the pending event;
 * - `data:` lines are joined with `\n`; one leading space after `:` is dropped;
 * - lines starting with `:` are comments (keep-alives) and are ignored;
 * - an event with no `event:` field is named `"message"`;
 * - an unterminated event at end of stream is discarded.
 */

export interface RawSseEvent {
  event: string;
  data: string;
  id?: string;
}

const LINE_BREAK = /\r\n|\r|\n/;

/** Parse a byte stream into raw SSE events as they arrive. */
export async function* parseSseStream(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<RawSseEvent, void, undefined> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventName = "";
  let dataLines: string[] = [];
  let lastEventId: string | undefined;

  function* processLine(line: string): Generator<RawSseEvent> {
    if (line === "") {
      if (dataLines.length > 0) {
        yield { event: eventName || "message", data: dataLines.join("\n"), id: lastEventId };
      }
      eventName = "";
      dataLines = [];
      return;
    }
    if (line.startsWith(":")) return;

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") eventName = value;
    else if (field === "data") dataLines.push(value);
    else if (field === "id" && !value.includes("\0")) lastEventId = value;
    // `retry` and unknown fields are ignored.
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });

      let match: RegExpExecArray | null;
      while ((match = LINE_BREAK.exec(buffer)) !== null) {
        // A trailing "\r" may be the first half of a "\r\n" split across chunks.
        if (!done && match[0] === "\r" && match.index === buffer.length - 1) break;
        const line = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        yield* processLine(line);
      }

      if (done) return;
    }
  } finally {
    // Runs on normal end, on error, and when the consumer stops early
    // (`break` / `return`), so the underlying connection is released.
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
