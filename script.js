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

/* ---------- التشفير: الرسالة ورابط الفيديو ما بينقرأوا بدون كلمة السر ---------- */
let secretKey = null;
const toBase64 = (bytes) => {
  let text = "";
  new Uint8Array(bytes).forEach((b) => (text += String.fromCharCode(b)));
  return btoa(text);
};
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function deriveKey(password, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
}

async function encrypt(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value)));
  return { iv: toBase64(iv), data: toBase64(data) };
}

// بترمي خطأ إذا كلمة السر غلط
async function decrypt(key, box) {
  const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(box.iv) }, key, fromBase64(box.data));
  return JSON.parse(new TextDecoder().decode(data));
}

/* ---------- الرفع على Cloudinary ---------- */
function upload(file, type, onProgress, publicId) {
  return new Promise((resolve, reject) => {
    const data = new FormData();
    data.append("file", file);
    data.append("upload_preset", CONFIG.uploadPreset);
    if (publicId) data.append("public_id", publicId);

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
  const box = await encrypt(secretKey, { message, video: video.secure_url });
  const json = new Blob([JSON.stringify(box)], { type: "application/json" });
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
  let gift = await res.json();
  if (gift.iv) gift = await decrypt(secretKey, gift);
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
      await publish(id);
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
  $("delete").addEventListener("click", async () => {
    clicks++;
    clearTimeout(clickTimer);
    if (clicks < 3) {
      clickTimer = setTimeout(resetDelete, 3000); // إذا وقّف، العد بيرجع من الأول
      return;
    }
    resetDelete();
    if (!confirm("هل تريد حذف الموقع؟")) return;
    try {
      await publish(null); // بتنمسح من الموقع لكل الأجهزة
    } catch (err) {
      alert("ما زبط المسح: " + err.message);
      return;
    }
    setSaved(null);
    $("gift-video").pause();
    $("gift-video").removeAttribute("src");
    $("gift-message").textContent = "";
    $("delete").hidden = $("gift").hidden = $("error").hidden = true;
    showCreate();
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
    return true;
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

function showCreate() {
  history.replaceState(null, "", giftUrl(null));
  $("create").hidden = false;
}

async function route() {
  let latest;
  try {
    latest = await latestSlot();
  } catch {
    $("error").textContent = "ما قدرنا نفتح الموقع 💔 تأكد من الإنترنت وحدّث الصفحة.";
    $("error").hidden = false;
    return;
  }

  // في سجل على الإنترنت: أي متصفح بيروح على آخر هدية
  if (latest.value) {
    const { id } = latest.value;
    if (!id) {
      setSaved(null);
      showCreate();
      return;
    }
    history.replaceState(null, "", giftUrl(id));
    await showGift(id, id === getSaved());
    return;
  }

  // هدية محفوظة من قبل ما يصير في سجل: منسجلها أول ما تنفتح
  const saved = getSaved();
  const id = new URLSearchParams(location.search).get("g") || saved;
  if (!id) {
    showCreate();
    return;
  }
  history.replaceState(null, "", giftUrl(id));
  if (await showGift(id, id === saved)) publish(id).catch(() => {});
}

/* ---------- قفل الموقع: كلمة سر وحدة محفوظة على الإنترنت ---------- */
async function fetchLock(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (res.status === 404) return null; // لسا ما حدا حط كلمة سر
  if (!res.ok) throw new Error("رمز الخطأ " + res.status);
  return res.json();
}

// ملفات صغيرة على الإنترنت بتنكتب مرة وحدة وما بتتغير (القفل، وسجل الهدايا)
async function readOnce(name) {
  if (!isConfigured) return (await demoStore("readonly", (s) => s.get(name))) || null;
  // رقم متغير بالرابط، لأنه Cloudinary بيخزّن جواب "مو موجود" بالكاش
  const version = "v" + Math.floor(Date.now() / 1000);
  return fetchLock(`https://res.cloudinary.com/${CONFIG.cloudName}/raw/upload/${version}/${name}.json`);
}

// بترجع المحتوى القديم إذا الاسم محجوز من قبل، وإلا null
async function createOnce(name, value) {
  if (!isConfigured) {
    const older = await readOnce(name);
    if (!older) await demoStore("readwrite", (s) => s.put(value, name));
    return older;
  }
  const file = new File([JSON.stringify(value)], "data.json", { type: "application/json" });
  const result = await upload(file, "raw", null, name + ".json");
  return result.existing ? fetchLock(result.secure_url) : null;
}

/* ---------- آخر هدية: سجل مرقّم 1، 2، 3... وآخر رقم هو المعتمد ---------- */
const slotName = (n) => `${CONFIG.lockName}-gift-${n}`;

async function latestSlot() {
  let n = 0;
  let value = null;
  for (let next; (next = await readOnce(slotName(n + 1))); n++) value = next;
  return { n, value };
}

// id = null معناها انمسحت
async function publish(id) {
  let { n } = await latestSlot();
  while (await createOnce(slotName(++n), { id })) {}
}

async function setupLock() {
  let lock;
  $("lock").hidden = false;

  function render() {
    $("lock-title").textContent = lock ? "الموقع مقفول 🔒" : "حط كلمة سر 🔐";
    $("lock-hint").textContent = lock ? "دخّل كلمة السر لتفوت" : "أي حدا بده يفوت الموقع رح تنطلب منه";
    $("lock-submit").textContent = lock ? "فوت ❤️" : "حفظ كلمة السر";
    $("confirm-box").hidden = Boolean(lock);
  }

  try {
    lock = await readOnce(CONFIG.lockName);
  } catch {
    $("lock-form").hidden = true;
    $("lock-title").textContent = "ما قدرنا نفتح الموقع 💔";
    $("lock-hint").textContent = "تأكد من الإنترنت وحدّث الصفحة.";
    return;
  }
  render();

  $("lock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const password = $("password").value;
    const status = $("lock-status");
    if (!lock && password !== $("password2").value) {
      status.textContent = "الكلمتين مو متل بعض";
      return;
    }
    $("lock-submit").disabled = true;
    status.textContent = "لحظة…";
    try {
      if (lock) {
        const key = await deriveKey(password, fromBase64(lock.salt));
        try {
          await decrypt(key, lock.check);
        } catch {
          status.textContent = "كلمة السر غلط 💔";
          return;
        }
        secretKey = key;
      } else {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const key = await deriveKey(password, salt);
        const older = await createOnce(CONFIG.lockName, { salt: toBase64(salt), check: await encrypt(key, "ok") });
        if (older) {
          lock = older;
          render();
          $("password").value = "";
          status.textContent = "في كلمة سر محطوطة من قبل، دخّلها.";
          return;
        }
        secretKey = key;
      }
      $("lock-form").reset();
      status.textContent = "";
      $("lock").hidden = true;
      route();
    } catch (err) {
      status.textContent = "ما زبط: " + err.message;
    } finally {
      $("lock-submit").disabled = false;
    }
  });
}

setupLock();
