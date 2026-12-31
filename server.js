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
      if (body.length > 140_000_000) reject(new Error("Request is too large"));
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

function authorized(request) {
  if (!authToken) return true;
  return request.headers.authorization === `Bearer ${authToken}`;
}

async function chat(payload) {
  if (!openAiKey) throw new Error("OPENAI_API_KEY is not configured");
  const messages = [
    {
      role: "system",
      content: "You are Sonai, a helpful personal AI assistant. Respond clearly in the user's language. Never ask for or expose passwords, OTPs, or account secrets. Perform social actions only through official authorized APIs."
    },
    ...(Array.isArray(payload.messages) ? payload.messages.slice(-20) : [])
  ];

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openAiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ model: openAiModel, messages })
  });
  if (!response.ok) throw new Error(`OpenAI request failed: ${response.status}`);
  const result = await response.json();
  return result.choices?.[0]?.message?.content || "";
}

async function postFacebookVideo(payload) {
  const pageId = process.env.FACEBOOK_PAGE_ID;
  const pageToken = process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
  if (!pageId || !pageToken) throw new Error("Facebook credentials are not configured");
  if (!payload.videoBase64 || !payload.caption) throw new Error("Video and caption are required");

  const video = Buffer.from(payload.videoBase64, "base64");
  if (video.length > 100 * 1024 * 1024) throw new Error("Video must be 100 MB or smaller");

  if (payload.postType === "reel") {
    if (payload.scheduledPublishTime) throw new Error("Reel scheduling is not supported");
    const startUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/video_reels?access_token=${encodeURIComponent(pageToken)}&upload_phase=start`;
    const startResponse = await fetch(startUrl, { method: "POST" });
    const startResult = await startResponse.json();
    if (!startResponse.ok) throw new Error(startResult.error?.message || "Could not initialize Reel");

    const uploadResponse = await fetch(startResult.upload_url, {
      method: "POST",
      headers: {
        Authorization: `OAuth ${pageToken}`,
        offset: "0",
        file_size: String(video.length),
        "Content-Type": payload.mimeType || "video/mp4"
      },
      body: video
    });
    if (!uploadResponse.ok) throw new Error("Could not upload Reel");

    const finishUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/video_reels?access_token=${encodeURIComponent(pageToken)}&video_id=${encodeURIComponent(startResult.video_id)}&upload_phase=finish&video_state=PUBLISHED&description=${encodeURIComponent(payload.caption)}`;
    const finishResponse = await fetch(finishUrl, { method: "POST" });
    const finishResult = await finishResponse.json();
    if (!finishResponse.ok) throw new Error(finishResult.error?.message || "Could not publish Reel");
    return finishResult;
  }

  const boundary = `----Sonai${Date.now()}`;
  const fields = [
    ["description", payload.caption],
    ["published", payload.scheduledPublishTime ? "false" : "true"]
  ];
  if (payload.scheduledPublishTime) {
    const timestamp = Math.floor(new Date(payload.scheduledPublishTime).getTime() / 1000);
    if (!Number.isFinite(timestamp) || timestamp <= Math.floor(Date.now() / 1000)) {
      throw new Error("Scheduled time must be in the future");
    }
    fields.push(["scheduled_publish_time", String(timestamp)]);
  }
  fields.push(["privacy", JSON.stringify({ value: payload.privacy || "EVERYONE" })]);

  let body = Buffer.alloc(0);
  for (const [name, value] of fields) {
    body = Buffer.concat([body, Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)]);
  }
  body = Buffer.concat([
    body,
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="source"; filename="${payload.filename || "sonai-video.mp4"}"\r\nContent-Type: ${payload.mimeType || "video/mp4"}\r\n\r\n`),
    video,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);

  const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/videos?access_token=${encodeURIComponent(pageToken)}`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || "Could not publish Facebook video");
  return result;
}

async function postTelegramMessage(payload) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !payload.chatId || !payload.text) throw new Error("Telegram bot is not configured");
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: payload.chatId, text: payload.text })
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.description || "Could not send Telegram message");
  return result;
}

async function postWhatsAppMessage(payload) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId || !payload.to || !payload.text) throw new Error("WhatsApp is not configured");
  const response = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: payload.to,
      type: "text",
      text: { body: payload.text }
    })
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || "Could not send WhatsApp message");
  return result;
}

async function postYouTubeVideo(payload) {
  const token = process.env.YOUTUBE_ACCESS_TOKEN;
  if (!token || !payload.videoBase64) throw new Error("YouTube is not configured");
  const video = Buffer.from(payload.videoBase64, "base64");
  const metadata = {
    snippet: { title: payload.title, description: payload.description || "", categoryId: payload.categoryId || "22" },
    status: { privacyStatus: payload.privacy || "private", publishAt: payload.publishAt || undefined }
  };
  const startResponse = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-Upload-Content-Type": payload.mimeType || "video/mp4",
      "X-Upload-Content-Length": String(video.length)
    },
    body: JSON.stringify(metadata)
  });
  if (!startResponse.ok) throw new Error("Could not initialize YouTube upload");
  const uploadUrl = startResponse.headers.get("location");
  if (!uploadUrl) throw new Error("YouTube upload URL missing");

  const uploadResponse = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": payload.mimeType || "video/mp4"
    },
    body: video
  });
  const result = await uploadResponse.json();
  if (!uploadResponse.ok) throw new Error(result.error?.message || "Could not upload YouTube video");
  return result;
}

async function telegramWebhook(payload) {
  const message = payload.message;
  if (!message?.chat?.id) return;
  const text = message.text?.trim();
  if (!text) return;
  const reply = await chat({ messages: [{ role: "user", content: text }] });
  await postTelegramMessage({ chatId: message.chat.id, text: reply });
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);

  if (request.method === "GET" && url.pathname === "/api/health") {
    sendJson(response, 200, {
      ok: true,
      openAiConfigured: Boolean(openAiKey),
      facebookConfigured: Boolean(process.env.FACEBOOK_PAGE_ID && process.env.FACEBOOK_PAGE_ACCESS_TOKEN),
      telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      whatsappConfigured: Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
      youtubeConfigured: Boolean(process.env.YOUTUBE_ACCESS_TOKEN)
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/chat") {
    if (!authorized(request)) return sendJson(response, 401, { error: "Unauthorized" });
    try {
      const payload = await readJson(request);
      sendJson(response, 200, { text: await chat(payload) });
    } catch (error) {
      sendJson(response, 500, { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/facebook/video") {
    if (!authorized(request)) return sendJson(response, 401, { error: "Unauthorized" });
    try {
      const payload = await readJson(request);
      sendJson(response, 200, { ok: true, result: await postFacebookVideo(payload) });
    } catch (error) {
      sendJson(response, 500, { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/youtube/video") {
    if (!authorized(request)) return sendJson(response, 401, { error: "Unauthorized" });
    try {
      const payload = await readJson(request);
      sendJson(response, 200, { ok: true, result: await postYouTubeVideo(payload) });
    } catch (error) {
      sendJson(response, 500, { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/telegram/message") {
    if (!authorized(request)) return sendJson(response, 401, { error: "Unauthorized" });
    try {
      sendJson(response, 200, { ok: true, result: await postTelegramMessage(await readJson(request)) });
    } catch (error) {
      sendJson(response, 500, { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/telegram/webhook") {
    try {
      await telegramWebhook(await readJson(request));
      sendJson(response, 200, { ok: true });
    } catch (error) {
      sendJson(response, 500, { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/whatsapp/message") {
    if (!authorized(request)) return sendJson(response, 401, { error: "Unauthorized" });
    try {
      sendJson(response, 200, { ok: true, result: await postWhatsAppMessage(await readJson(request)) });
    } catch (error) {
      sendJson(response, 500, { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/whatsapp/webhook") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    if (mode === "subscribe" && token && token === process.env.WHATSAPP_VERIFY_TOKEN) {
      response.writeHead(200);
      response.end(url.searchParams.get("hub.challenge") || "");
      return;
    }
    sendJson(response, 403, { error: "Verification failed" });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/whatsapp/webhook") {
    try {
      const payload = await readJson(request);
      const entry = payload.entry?.[0];
      const change = entry?.changes?.[0]?.value;
      const message = change?.messages?.[0];
      if (message?.text?.body && message.from) {
        const reply = await chat({ messages: [{ role: "user", content: message.text.body }] });
        await postWhatsAppMessage({ to: message.from, text: reply });
      }
      sendJson(response, 200, { ok: true });
    } catch (error) {
      sendJson(response, 500, { error: error.message });
    }
    return;
  }

  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";
  const filePath = path.resolve(root, `.${pathname}`);
  if (!filePath.startsWith(root)) return sendJson(response, 403, { error: "Forbidden" });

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
