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

      async function postFacebookVideo(payload) {
        const pageId = process.env.FACEBOOK_PAGE_ID;
        const pageToken = process.env.FACEBOOK_PAGE_ACCESS_TOKEN;

        if (!pageId || !pageToken) {
          throw new Error("Facebook Page ID and Page Access Token are not configured");
        }
        if (!payload.videoBase64) {
          throw new Error("Video file is required");
        }
        if (!payload.caption) {
          throw new Error("Video caption is required");
        }

        const video = Buffer.from(payload.videoBase64, "base64");
        if (video.length > 100 * 1024 * 1024) {
          throw new Error("Video must be 100 MB or smaller");
        }

          if (payload.postType === "reel") {
            if (payload.scheduledPublishTime) {
              throw new Error("Facebook Reels scheduling is not supported by this upload method");
            }
            const startUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/video_reels?access_token=${encodeURIComponent(pageToken)}&upload_phase=start`;
            const startResponse = await fetch(startUrl, { method: "POST" });
            const startResult = await startResponse.json();
            if (!startResponse.ok) {
              throw new Error(startResult.error?.message || "Could not initialize Facebook Reel upload");
            }
            if (!startResult.upload_url || !startResult.video_id) {
              throw new Error("Facebook Reel upload response is incomplete");
            }

            const uploadResponse = await fetch(startResult.upload_url, {
              method: "POST",
              headers: {
                "Authorization": `OAuth ${pageToken}`,
                "offset": "0",
                "file_size": String(video.length),
                "Content-Type": payload.mimeType || "video/mp4"
              },
              body: video
            });
            const uploadResult = await uploadResponse.json();
            if (!uploadResponse.ok) {
              throw new Error(uploadResult.error?.message || "Could not upload Facebook Reel video");
            }

            const finishUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/video_reels?access_token=${encodeURIComponent(pageToken)}&video_id=${encodeURIComponent(startResult.video_id)}&upload_phase=finish&video_state=PUBLISHED&description=${encodeURIComponent(payload.caption)}`;
            const finishResponse = await fetch(finishUrl, { method: "POST" });
            const finishResult = await finishResponse.json();
            if (!finishResponse.ok) {
              throw new Error(finishResult.error?.message || "Could not publish Facebook Reel");
            }
            return finishResult;
          }

        const boundary = `----Sonai${Date.now()}`;
        const textFields = [
          ["description", payload.caption],
          ["published", payload.scheduledPublishTime ? "false" : "true"]
        ];

        if (payload.scheduledPublishTime) {
          const timestamp = Math.floor(new Date(payload.scheduledPublishTime).getTime() / 1000);
          if (!Number.isFinite(timestamp) || timestamp <= Math.floor(Date.now() / 1000)) {
            throw new Error("Scheduled time must be in the future");
          }
          textFields.push(["scheduled_publish_time", String(timestamp)]);
        }

        textFields.push(["privacy", JSON.stringify({ value: payload.privacy || "SELF" })]);

        let body = Buffer.alloc(0);
        for (const [name, value] of textFields) {
          body = Buffer.concat([
            body,
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
          ]);
        }
        body = Buffer.concat([
          body,
          Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="source"; filename="${payload.filename || "sonai-video.mp4"}"\r\nContent-Type: ${payload.mimeType || "video/mp4"}\r\n\r\n`),
          video,
          Buffer.from(`\r\n--${boundary}--\r\n`)
        ]);

        const endpoint = payload.postType === "reel"
          ? `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/video_reels`
          : `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/videos`;

        const response = await fetch(`${endpoint}?access_token=${encodeURIComponent(pageToken)}`, {
          method: "POST",
          headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
          body
        });
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.error?.message || `Facebook video post failed: ${response.status}`);
        }
        return result;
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

      if (request.method === "POST" && url.pathname === "/api/facebook/video") {
        if (authToken) {
          const authorization = request.headers.authorization || "";
          if (authorization !== `Bearer ${authToken}`) {
            sendJson(response, 401, { error: "Unauthorized" });
            return;
          }
        }
        try {
          const payload = await readJson(request);
          const result = await postFacebookVideo(payload);
          sendJson(response, 200, { ok: true, result });
        } catch (error) {
          sendJson(response, 500, { error: error.message });
        }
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
