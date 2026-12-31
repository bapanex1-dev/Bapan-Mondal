const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const port = Number(process.env.PORT || 4173);
const openAiKey = process.env.OPENAI_API_KEY;
const openAiModel = process.env.OPENAI_MODEL || "gpt-4o-mini";
const authToken = process.env.SONAI_AUTH_TOKEN;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml"
};

function sendJson(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) reject(new Error("Request is too large"));
    });
    request.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
  });
}

async function chat(payload) {
  if (!openAiKey) {
    throw new Error("OPENAI_API_KEY is not configured");
  }

  const messages = [
    {
      role: "system",
      content: "You are Sonai, a helpful personal AI assistant for the user. Respond clearly in the user's language. Never ask for or expose passwords, OTPs, or private account secrets. Use official authorized APIs for social actions."
    },
    ...(Array.isArray(payload.messages) ? payload.messages.slice(-20) : [])
  ];

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${openAiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: openAiModel,
      messages
    })
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`OpenAI request failed: ${response.status} ${detail}`);
  }

  const result = await response.json();
  return result.choices?.[0]?.message?.content || "";
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);

  if (request.method === "GET" && url.pathname === "/api/health") {
    sendJson(response, 200, { ok: true, openAiConfigured: Boolean(openAiKey) });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/chat") {
    if (authToken) {
      const authorization = request.headers.authorization || "";
      if (authorization !== `Bearer ${authToken}`) {
        sendJson(response, 401, { error: "Unauthorized" });
        return;
      }
    }
    try {
      const payload = await readJson(request);
      const text = await chat(payload);
      sendJson(response, 200, { text });
    } catch (error) {
      sendJson(response, 500, { error: error.message });
    }
    return;
  }

  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";
  const filePath = path.resolve(root, `.${pathname}`);
  if (!filePath.startsWith(root)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 500);
      response.end(error.code === "ENOENT" ? "Not found" : "Server error");
      return;
    }
    response.writeHead(200, { "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream" });
    response.end(content);
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Sonai is running on http://0.0.0.0:${port}`);
});
