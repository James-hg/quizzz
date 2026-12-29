// A stand-in for the model API, used only by the end-to-end tests: it answers on this machine so
// the AI paths run without a key or any outside request. Tests set what it says next.
import http from "node:http";

const port = Number(process.argv[2] ?? 3102);
let reply = { status: 200, text: "Think about what the loop does on its first pass." };

const read = async (request) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body;
};

const json = (response, status, value) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
};

http
  .createServer(async (request, response) => {
    const body = await read(request);
    if (request.url === "/__health") return json(response, 200, { ok: true });
    if (request.url === "/__reply") {
      reply = { status: 200, ...JSON.parse(body) };
      return json(response, 200, reply);
    }
    if (reply.status !== 200) {
      const status = reply.status === 429 ? "RESOURCE_EXHAUSTED" : "UNAVAILABLE";
      return json(response, reply.status, { error: { status } });
    }
    const wantsJson = body.includes('"responseMimeType":"application/json"');
    const sources = { citedSegmentIds: [], sourceSupported: false };
    // An explanation of a wrong answer has parts of its own; the request's schema names them.
    const structured = body.includes("checkNextTime")
      ? {
          likelyThinking: "You may have read the code too quickly.",
          whyItFails: reply.text,
          checkNextTime: "Trace it one line at a time.",
          ...sources,
        }
      : { text: reply.text, level: reply.level ?? "conceptual_hint", ...sources };
    const text = wantsJson ? JSON.stringify(structured) : reply.text;
    const chunk = { candidates: [{ content: { parts: [{ text }] } }] };
    if (request.url.includes("streamGenerateContent")) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      return response.end(`data: ${JSON.stringify(chunk)}\n\n`);
    }
    return json(response, 200, chunk);
  })
  .listen(port, "127.0.0.1");
