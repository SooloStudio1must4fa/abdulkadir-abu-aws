const $ = (id) => document.getElementById(id);

const START_DATE = Date.UTC(2026, 10, 3); // 3 تشرين الثاني 2026 (الشهر بيبلش من 0)
const MAX_MB = 100; // حد الفيديو بالخطة المجانية
const isConfigured = Boolean(CONFIG.cloudName && CONFIG.uploadPreset);

/* ---------- القلوب الطايرة ---------- */
const icons = ["❤️", "💗", "💕", "🌹", "✨"];
for (let i = 0; i < 24; i++) {
  const heart = document.createElement("span");
  heart.textContent = icons[i % icons.length];
  heart.style.left = Math.random() * 100 + "%";
  heart.style.fontSize = 12 + Math.random() * 22 + "px";
  heart.style.animationDuration = 8 + Math.random() * 10 + "s";
  heart.style.animationDelay = -Math.random() * 18 + "s";
  $("hearts").appendChild(heart);
}

/* ---------- وضع التجربة: حفظ داخل المتصفح نفسه ---------- */
function demoStore(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("gift", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("gifts");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("gifts", mode);
      const request = action(tx.objectStore("gifts"));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    };
  });
}

/* ---------- الرفع على Cloudinary ---------- */
function upload(file, type, onProgress) {
  return new Promise((resolve, reject) => {
    const data = new FormData();
    data.append("file", file);
    data.append("upload_preset", CONFIG.uploadPreset);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `https://api.cloudinary.com/v1_1/${CONFIG.cloudName}/${type}/upload`);
    xhr.upload.onprogress = (e) => {
      if (onProgress && e.lengthComputable) onProgress((e.loaded / e.total) * 100);
    };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status === 200) resolve(body);
      else reject(new Error(body.error?.message || "رمز الخطأ " + xhr.status));
    };
    xhr.onerror = () => reject(new Error("تأكد من الإنترنت"));
    xhr.send(data);
  });
}

async function createGift(message, file) {
  if (!isConfigured) {
    const id = "demo-" + Date.now();
    await demoStore("readwrite", (s) => s.put({ message, video: file }, id));
    return id;
  }

  const video = await upload(file, "video", (p) => ($("progress").value = p));
  const json = new Blob([JSON.stringify({ message, video: video.secure_url })], { type: "application/json" });
  const gift = await upload(new File([json], "gift.json"), "raw");
  return gift.public_id;
}

async function loadGift(id) {
  if (id.startsWith("demo-")) {
    const gift = await demoStore("readonly", (s) => s.get(id));
    if (!gift) throw new Error("missing");
    return { message: gift.message, video: URL.createObjectURL(gift.video) };
  }

  if (!isConfigured || !/^[\w\-./]+$/.test(id) || id.includes("..")) throw new Error("bad id");
  const res = await fetch(`https://res.cloudinary.com/${CONFIG.cloudName}/raw/upload/${id}`);
  if (!res.ok) throw new Error("missing");
  const gift = await res.json();
  // ما منقبل فيديو إلا من حسابك
  if (!gift.video.startsWith(`https://res.cloudinary.com/${CONFIG.cloudName}/`)) throw new Error("bad video");
  return gift;
}

/* ---------- تذكّر الهدية المحفوظة على هالجهاز ---------- */
const SAVED_KEY = "savedGift";
function getSaved() {
  try { return localStorage.getItem(SAVED_KEY); } catch { return null; }
}
function setSaved(id) {
  try {
    if (id) localStorage.setItem(SAVED_KEY, id);
    else localStorage.removeItem(SAVED_KEY);
  } catch {}
}
function giftUrl(id) {
  const url = new URL(location.href);
  url.search = id ? new URLSearchParams({ g: id }) : "";
  url.hash = "";
  return url.href;
}

/* ---------- صفحة الإنشاء ---------- */
function setupCreator() {
  $("video").addEventListener("change", () => {
    const file = $("video").files[0];
    $("status").textContent = "";
    $("preview").hidden = !file;
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) {
      $("status").textContent = `الفيديو كبير، لازم يكون أقل من ${MAX_MB} ميغا.`;
      $("video").value = "";
      $("preview").hidden = true;
      return;
    }
    $("preview").src = URL.createObjectURL(file);
  });

  $("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const message = $("message").value.trim();
    const file = $("video").files[0];
    if (!message || !file) {
      $("status").textContent = "اكتب رسالة واختار فيديو.";
      return;
    }

    $("submit").disabled = true;
    $("progress").value = 0;
    $("progress").hidden = !isConfigured;
    $("status").textContent = "عم نحفظ… لا تسكر الصفحة";

    try {
      const id = await createGift(message, file);
      setSaved(id);
      history.replaceState(null, "", giftUrl(id));
      $("form").reset();
      $("preview").removeAttribute("src");
      $("preview").hidden = true;
      $("status").textContent = "";
      $("create").hidden = true;
      await showGift(id, true);
    } catch (err) {
      $("status").textContent = "ما زبط الرفع: " + err.message;
    } finally {
      $("submit").disabled = false;
      $("progress").hidden = true;
    }
  });
}

/* ---------- زر المسح: ٣ كبسات وبعدين سؤال تأكيد ---------- */
let clicks = 0;
let clickTimer;

function resetDelete() {
  clicks = 0;
  clearTimeout(clickTimer);
}

function setupButtons() {
  $("delete").addEventListener("click", () => {
    clicks++;
    clearTimeout(clickTimer);
    if (clicks < 3) {
      clickTimer = setTimeout(resetDelete, 3000); // إذا وقّف، العد بيرجع من الأول
      return;
    }
    resetDelete();
    if (!confirm("هل تريد حذف الموقع؟")) return;
    setSaved(null);
    history.replaceState(null, "", giftUrl(null));
    $("gift-video").pause();
    $("gift-video").removeAttribute("src");
    $("gift-message").textContent = "";
    $("delete").hidden = $("gift").hidden = $("error").hidden = true;
    $("create").hidden = false;
  });
}

/* ---------- صفحة الهدية ---------- */
function daysText() {
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today - START_DATE) / 86400000);
  if (days > 0) return `صرلنا ${days} يوم من أحلى تاريخ 🤍`;
  if (days === 0) return "اليوم هو يومنا 🤍";
  return `باقي ${-days} يوم ليومنا 🤍`;
}

// owner = الجهاز اللي حفظ الهدية: بيشوفها دغري ومعه زر المسح
async function showGift(id, owner) {
  $("delete").hidden = !owner;
  try {
    const gift = await loadGift(id);
    $("gift-message").textContent = gift.message;
    $("gift-video").src = gift.video;
    $("counter").textContent = daysText();
    $(owner ? "gift" : "envelope").hidden = false;
  } catch {
    $("error").textContent = "ما لقينا الهدية 💔 تأكدي إن الرابط كامل.";
    $("error").hidden = false;
  }
}

$("open-gift").addEventListener("click", () => {
  $("envelope").hidden = true;
  $("gift").hidden = false;
});

setupCreator();
setupButtons();

const giftId = new URLSearchParams(location.search).get("g");
const saved = getSaved();
if (giftId) {
  showGift(giftId, giftId === saved);
} else if (saved) {
  history.replaceState(null, "", giftUrl(saved));
  showGift(saved, true);
} else {
  $("create").hidden = false;
}
