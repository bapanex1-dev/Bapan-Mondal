const navItems = document.querySelectorAll(".nav-item");
const pages = document.querySelectorAll(".page");

function showPage(name) {
  pages.forEach((page) => page.classList.toggle("active", page.id === `${name}-page`));
  navItems.forEach((item) => item.classList.toggle("active", item.dataset.page === name));
}

navItems.forEach((item) => item.addEventListener("click", () => showPage(item.dataset.page)));
document.querySelector(".brand").addEventListener("click", () => showPage("chat"));

const chatMessages = document.querySelector("#chatMessages");
const chatForm = document.querySelector("#chatForm");
const chatInput = document.querySelector("#chatInput");

function addMessage(text, type) {
  const message = document.createElement("div");
  message.className = `message ${type}`;
  message.textContent = text;
  chatMessages.appendChild(message);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function sonaiReply(prompt) {
  const text = prompt.toLowerCase();
  if (text.includes("youtube") || text.includes("ভিডিও")) {
    return "আজকের জন্য ভালো একটি YouTube আইডিয়া হলো: “৫ মিনিটে নিজের দক্ষতা দিগুণ করার ৭টি উপায়।” আমি চাইলে title, thumbnail text এবং video outline তৈরি করে দিতে পারি।";
  }
  if (text.includes("facebook") || text.includes("পোস্ট")) {
    return "চমৎকার। আমি আপনার পোস্টের জন্য আকর্ষণীয় বাংলা কপি লিখতে পারি—বিষয়, টোন এবং সেলফ প্রমোশন ধরণ জানালেই শুরু করব।";
  }
  if (text.includes("ফটো") || text.includes("photo")) {
    showPage("photo");
    return "ফটো এডিটর খুলেছি। এখন ছবি যোগ করে brightness, contrast এবং saturation সামঞ্জস্য করুন।";
  }
  return "ঠিক আছে। আমি এই কাজটি বুঝেছি। এর জন্য কী তথ্য বা ফাইল প্রয়োজন, তা দিন—আমি আপনাকে সম্পূর্ণ প্রস্তুত আউটপুট দেব।";
}

const chatHistory = [];

async function requestSonai(text) {
  chatHistory.push({ role: "user", content: text });
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: chatHistory })
    });
    if (response.ok) {
      const result = await response.json();
      chatHistory.push({ role: "assistant", content: result.text });
      return result.text;
    }
  } catch {
    // The static GitHub Pages build uses the local demonstration replies.
  }
  const fallback = sonaiReply(text);
  chatHistory.push({ role: "assistant", content: fallback });
  return fallback;
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  if (chatMessages.querySelector(".welcome")) chatMessages.querySelector(".welcome").remove();
  addMessage(text, "user");
  chatInput.value = "";
  window.setTimeout(async () => addMessage(await requestSonai(text), "ai"), 350);
});

document.querySelectorAll(".suggestion").forEach((button) => {
  button.addEventListener("click", () => {
    chatInput.value = button.dataset.prompt;
    chatForm.requestSubmit();
  });
});

document.querySelector("#clearChat").addEventListener("click", () => {
  chatMessages.innerHTML = `<div class="welcome"><div class="sonai-orb">S</div><h2>আমি Sonai</h2><p>ফটো, ভিডিও, YouTube কিংবা Facebook—সব কাজের জন্য আমি প্রস্তুত।</p></div>`;
});

const canvas = document.querySelector("#photoCanvas");
const ctx = canvas.getContext("2d");
const photoInput = document.querySelector("#photoInput");
const emptyPhoto = document.querySelector("#emptyPhoto");
let sourceImage = null;
let rotation = 0;
let isFlipped = false;

function drawPhoto() {
  if (!sourceImage) return;
  const brightness = document.querySelector("#brightness").value;
  const contrast = document.querySelector("#contrast").value;
  const saturation = document.querySelector("#saturation").value;
  const warmth = document.querySelector("#warmth").value;

  const radians = rotation * Math.PI / 180;
  const swapped = rotation % 180 !== 0;
  canvas.width = swapped ? sourceImage.naturalHeight : sourceImage.naturalWidth;
  canvas.height = swapped ? sourceImage.naturalWidth : sourceImage.naturalHeight;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.scale(isFlipped ? -1 : 1, 1);
  ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%) sepia(${Math.abs(warmth) * 0.2}%)`;
  ctx.drawImage(sourceImage, -sourceImage.naturalWidth / 2, -sourceImage.naturalHeight / 2);
  ctx.restore();
  canvas.style.display = "block";
  emptyPhoto.style.display = "none";
}

function loadPhoto(file) {
  if (!file || !file.type.startsWith("image/")) return;
  const url = URL.createObjectURL(file);
  sourceImage = new Image();
  sourceImage.onload = () => {
    drawPhoto();
    URL.revokeObjectURL(url);
  };
  sourceImage.src = url;
}

document.querySelector("#choosePhoto").addEventListener("click", () => photoInput.click());
photoInput.addEventListener("change", () => loadPhoto(photoInput.files[0]));
const dropZone = document.querySelector("#dropZone");
dropZone.addEventListener("dragover", (event) => event.preventDefault());
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  loadPhoto(event.dataTransfer.files[0]);
});

["brightness", "contrast", "saturation", "warmth"].forEach((id) => {
  const input = document.querySelector(`#${id}`);
  input.addEventListener("input", () => {
    input.nextElementSibling.value = `${input.value}${id === "warmth" ? "" : "%"}`;
    drawPhoto();
  });
});

document.querySelector("#rotatePhoto").addEventListener("click", () => {
  rotation = (rotation + 90) % 360;
  drawPhoto();
});
document.querySelector("#flipPhoto").addEventListener("click", () => {
  isFlipped = !isFlipped;
  drawPhoto();
});
document.querySelector("#resetPhoto").addEventListener("click", () => {
  ["brightness", "contrast", "saturation"].forEach((id) => {
    document.querySelector(`#${id}`).value = "100";
  });
  document.querySelector("#warmth").value = "0";
  document.querySelectorAll(".tool-panel output").forEach((output) => {
    output.value = output === document.querySelectorAll(".tool-panel output")[3] ? "0" : "100%";
  });
  rotation = 0;
  isFlipped = false;
  drawPhoto();
});
document.querySelector("#downloadPhoto").addEventListener("click", () => {
  if (!sourceImage) return;
  const link = document.createElement("a");
  link.download = "sonai-edit.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
});

document.querySelector("#youtubeConnect").addEventListener("click", (event) => {
  event.currentTarget.textContent = "Connected";
  event.currentTarget.disabled = true;
  document.querySelector("#youtubeStatus").textContent = "Demo account connected";
});
document.querySelector("#generateVideo").addEventListener("click", () => {
  const topic = document.querySelector("#videoTopic").value.trim() || "আজকের বিশেষ ভিডিও";
  document.querySelector("#videoTitle").value = `${topic}: দুর্দান্ত ৫টি টিপস`;
  document.querySelector("#videoDescription").value = `${topic} নিয়ে এই ভিডিওতে সহজ ও কার্যকর তথ্য পেয়েছেন। পুরো ভিডিওটি দেখুন এবং আপনার মতামত জানান!\n\n#Bangla #Sonai #YouTube`;
});

document.querySelector("#facebookConnect").addEventListener("click", (event) => {
  event.currentTarget.textContent = "Connected";
  event.currentTarget.disabled = true;
  document.querySelector("#facebookStatus").textContent = "Demo page connected";
  document.querySelector("#publishPost").disabled = false;
});
document.querySelector("#generatePost").addEventListener("click", () => {
  const topic = document.querySelector("#postTopic").value.trim() || "আজকের নতুন খবর";
  document.querySelector("#postText").value = `🌟 ${topic}\n\nআজকের এই বিশেষ মুহূর্তটি আমাদের সবার জন্য আনন্দ নিয়ে আসুক। আপনার মতামত কমেন্টে জানান—আমরা প্রতিটি কথার গুরুত্ব রাখি।\n\n#Sonai #Bangladesh`;
});

document.querySelector("#publishPost").addEventListener("click", async (event) => {
  const fileInput = document.querySelector("#facebookVideo");
  const caption = document.querySelector("#postText").value.trim();
  const file = fileInput.files[0];
  if (!file) {
    alert("Facebook video upload করতে একটি video file নির্বাচন করুন।");
    return;
  }
  if (!caption) {
    alert("Video caption লিখুন।");
    return;
  }

  event.currentTarget.disabled = true;
  event.currentTarget.textContent = "Uploading...";
  try {
    const videoBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const response = await fetch("/api/facebook/video", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        videoBase64,
        filename: file.name,
        mimeType: file.type,
        caption,
        postType: document.querySelector("#facebookPostType").value,
        privacy: document.querySelector("#facebookPrivacy").value,
        scheduledPublishTime: document.querySelector("#facebookSchedule").value
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Facebook upload failed");
    alert("Facebook video post আপলোড request সফল।");
  } catch (error) {
    alert(error.message);
  } finally {
    event.currentTarget.disabled = false;
    event.currentTarget.textContent = "Publish Video";
  }
});
