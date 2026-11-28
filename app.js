/* Weekly house report. The signing passphrase is asked for on this phone and kept in localStorage. */
(function () {
  const WEBHOOK_URL = "https://api2.cursor.sh/automations/webhook/170ecd10-7834-514e-93e0-aaa3a8a1a4d2";
  const KEY_PASS = "house-report:passphrase";
  const KEY_DECISIONS = "house-report:decisions";
  const KEY_QUEUE = "house-report:queue";
  const KEY_STATUS = "house-report:send-status";

  const logic = window.houseLogic;
  const sign = window.houseSign;

  const gate = document.querySelector("#gate");
  const app = document.querySelector("#app");
  const report = document.querySelector("#report");
  const notice = document.querySelector("#notice");
  const toast = document.querySelector("#toast");
  const retryButton = document.querySelector("#retry");
  const sheet = document.querySelector("#sheet");
  const editionList = document.querySelector("#edition-list");
  const editionTitle = document.querySelector("#edition-title");
  const editionMeta = document.querySelector("#edition-meta");
  const widened = document.querySelector("#widened");

  const recordings = new Map();
  let index = { editions: [] };
  let edition = null;
  let toastTimer = 0;
  let draining = false;

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (error) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function passphrase() {
    return localStorage.getItem(KEY_PASS) || "";
  }

  function decisions() {
    return readJson(KEY_DECISIONS, {});
  }

  function setDecision(id, action) {
    const all = decisions();
    if (action) all[id] = action;
    else delete all[id];
    writeJson(KEY_DECISIONS, all);
  }

  function queue() {
    return readJson(KEY_QUEUE, []);
  }

  function saveQueue(items) {
    writeJson(KEY_QUEUE, items);
    paintRetry();
  }

  function statuses() {
    return readJson(KEY_STATUS, {});
  }

  function rememberStatus(propertyId, action, detail) {
    const all = statuses();
    const current = all[propertyId] || { byAction: {} };
    current.lastAction = action;
    current.byAction = current.byAction || {};
    current.byAction[action] = detail;
    all[propertyId] = current;
    writeJson(KEY_STATUS, all);
  }

  function showToast(message) {
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 4200);
  }

  function paintRetry() {
    const count = queue().length;
    retryButton.hidden = count === 0;
    retryButton.textContent = count === 1 ? "Retry 1 unsent" : `Retry ${count} unsent`;
  }

  function showApp() {
    gate.hidden = true;
    app.hidden = false;
  }

  function showGate() {
    app.hidden = true;
    gate.hidden = false;
    sheet.hidden = true;
    document.querySelector("#open-weeks").setAttribute("aria-expanded", "false");
  }

  function openSheet() {
    const weeks = (index.editions || [])
      .slice()
      .sort((a, b) => String(b.week).localeCompare(String(a.week)));
    const current = edition ? edition.week : "";
    editionList.innerHTML = weeks.map((item) => {
      const label = logic.escapeHtml(item.title || logic.formatWeek(item.week));
      const mark = item.week === current ? "current" : "";
      return `<li><a class="${mark}" href="?week=${encodeURIComponent(item.week)}">${label}${item.week === current ? " · open" : ""}</a></li>`;
    }).join("") || "<li>No editions yet.</li>";
    sheet.hidden = false;
    document.querySelector("#open-weeks").setAttribute("aria-expanded", "true");
  }

  function closeSheet() {
    sheet.hidden = true;
    document.querySelector("#open-weeks").setAttribute("aria-expanded", "false");
  }

  async function loadJson(url) {
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    return response.json();
  }

  function requestedWeek() {
    return new URLSearchParams(window.location.search).get("week");
  }

  async function loadEdition() {
    notice.innerHTML = "";
    report.innerHTML = "";
    index = await loadJson("data/index.json");
    const wanted = requestedWeek();
    const chosen = wanted
      ? logic.editionByWeek(index, wanted)
      : logic.latestEdition(index);
    if (!chosen) {
      notice.innerHTML = `<p class="notice">${wanted ? "That week is not in the index." : "No editions yet."}</p>`;
      edition = null;
      return;
    }
    const file = chosen.href || `data/${chosen.week}.json`;
    edition = await loadJson(file);
    edition.week = edition.week || chosen.week;
    paintEdition();
  }

  function paintEdition() {
    const picks = edition.picks || [];
    editionTitle.textContent = edition.title || logic.formatWeek(edition.week);
    editionMeta.textContent = `${logic.formatWeek(edition.week)} · ${picks.length} ${picks.length === 1 ? "property" : "properties"}`;
    widened.hidden = !edition.criteria_widened;
    const groups = logic.groupPicks(edition);
    report.innerHTML = groups.map((group) => `
      <section class="scenario">
        <h2>${logic.escapeHtml(group.title)}</h2>
        ${group.summary ? `<p>${logic.escapeHtml(group.summary)}</p>` : ""}
        ${group.picks.map(renderCard).join("")}
      </section>
    `).join("");
    report.querySelectorAll(".card").forEach((card) => {
      const image = card.querySelector("img");
      if (!image) return;
      const markMissing = () => card.querySelector(".photo").classList.add("is-missing");
      if (!image.getAttribute("src")) markMissing();
      image.addEventListener("error", markMissing);
    });
  }

  function renderCard(pick) {
    const id = logic.stablePropertyId(pick);
    const href = logic.safeHttpUrl(pick.url);
    const src = logic.imageSrc(edition.week, pick.image);
    const beds = Number(pick.beds) === 1 ? "1 bed" : (pick.beds ? `${logic.escapeHtml(pick.beds)} beds` : "");
    return `
      <article class="card" data-id="${logic.escapeHtml(id)}">
        <div class="photo">
          ${src ? `<img alt="${logic.escapeHtml(pick.name || "Property")}" src="${logic.escapeHtml(src)}" loading="lazy">` : ""}
          <p class="photo-fallback">Photo unavailable</p>
        </div>
        <div class="card-body">
          ${pick.rank ? `<p class="rank">Rank ${logic.escapeHtml(String(pick.rank))}</p>` : ""}
          <h3>${logic.escapeHtml(pick.name || "Untitled")}</h3>
          <p class="area">${logic.escapeHtml(pick.area || "")}</p>
          <p class="price">${logic.escapeHtml(pick.price || "")}${beds ? ` · ${beds}` : ""}</p>
          <ul class="facts">
            <li><strong>Land / garden.</strong> ${logic.escapeHtml(pick.land_garden || "Not stated")}</li>
            <li><strong>Garage.</strong> ${logic.escapeHtml(pick.garage || "Not stated")}</li>
          </ul>
          <p class="note">${logic.escapeHtml(pick.note || "")}</p>
          ${href ? `<a class="listing-link" href="${logic.escapeHtml(href)}">Open on ${logic.escapeHtml(logic.portalLabel(href))}</a>` : ""}
          <div class="actions" data-actions></div>
        </div>
      </article>
    `;
  }

  function pickById(id) {
    return (edition.picks || []).find((pick) => logic.stablePropertyId(pick) === id);
  }

  function statusLine(id) {
    const entry = statuses()[id];
    if (!entry || !entry.lastAction) return "";
    const detail = (entry.byAction || {})[entry.lastAction] || {};
    const label = entry.lastAction === "clip" ? "Clip" : entry.lastAction === "drop" ? "Drop" : "Shortlist";
    if (detail.state === "sending") return `<p class="status status--pending">${label} sending…</p>`;
    if (detail.state === "sent") return `<p class="status status--ok">${label} sent</p>`;
    const why = detail.error ? ` (${logic.escapeHtml(detail.error)})` : "";
    return `<p class="status status--bad">${label} not sent${why}. Queued on this phone.</p>`;
  }

  function paintActions(id) {
    const card = report.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
    if (!card) return;
    const root = card.querySelector("[data-actions]");
    const choice = decisions()[id] || "";
    const recording = recordings.get(id) || { mode: "idle" };
    const shortOn = choice === "shortlist" ? "is-on" : "";
    const dropOn = choice === "drop" ? "is-on" : "";
    const live = recording.mode === "recording" || recording.mode === "stopping";
    let extra = "";
    if (live) {
      extra = `
        <div class="clip-panel">
          <p class="timer is-live" data-timer>${logic.formatClock(recording.elapsed || 0)}</p>
          <p class="transcript" data-transcript>${logic.escapeHtml(logic.currentTranscript(recording) || "Listening…")}</p>
        </div>`;
    } else if (recording.mode === "review" || recording.mode === "sending") {
      const warning = recording.capped ? "<p class=\"transcript\">Stopped at 90 seconds.</p>" : "";
      extra = `
        <div class="clip-panel">
          <p class="timer" data-timer>${logic.formatClock(recording.elapsed || 0)}</p>
          ${warning}
          <p class="transcript" data-transcript>${logic.escapeHtml(logic.currentTranscript(recording))}</p>
          ${recording.url ? `<audio controls src="${logic.escapeHtml(recording.url)}"></audio>` : ""}
          <div class="clip-actions">
            <button class="record" type="button" data-action="rerecord" ${recording.mode === "sending" ? "disabled" : ""}>Re-record</button>
            <button class="send" type="button" data-action="send-clip" ${recording.mode === "sending" ? "disabled" : ""}>Send clip</button>
          </div>
        </div>`;
    }
    const recordLabel = live ? "Stop" : "Record";
    const recordClass = live ? "record is-live" : "record";
    const recordButton = recording.mode === "review" || recording.mode === "sending"
      ? ""
      : `<button class="${recordClass}" type="button" data-action="record" ${recording.mode === "stopping" ? "disabled" : ""}>${recordLabel}</button>`;
    root.innerHTML = `
      <button class="choice ${shortOn}" type="button" data-action="shortlist" aria-pressed="${choice === "shortlist"}">Shortlist</button>
      <button class="choice ${dropOn}" type="button" data-action="drop" aria-pressed="${choice === "drop"}">Drop</button>
      ${recordButton}
      ${extra}
      ${statusLine(id)}
    `;
  }

  function paintAllActions() {
    report.querySelectorAll(".card").forEach((card) => paintActions(card.dataset.id));
  }

  function stopSpeech(recording) {
    if (!recording || !recording.recognition) return;
    try { recording.recognition.stop(); } catch (error) { /* already stopped */ }
    recording.recognition = null;
  }

  function stopTracks(recording) {
    if (!recording || !recording.stream) return;
    recording.stream.getTracks().forEach((track) => track.stop());
    recording.stream = null;
  }

  function startSpeech(recording, id) {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) return;
    try {
      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-GB";
      recognition.onresult = (event) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i][0] ? event.results[i][0].transcript : "";
          if (event.results[i].isFinal) recording.finalText = `${recording.finalText || ""}${piece}`;
          else interim += piece;
        }
        recording.interim = interim;
        const node = report.querySelector(`.card[data-id="${CSS.escape(id)}"] [data-transcript]`);
        if (node) node.textContent = logic.currentTranscript(recording) || "Listening…";
      };
      recognition.onerror = () => {};
      recognition.start();
      recording.recognition = recognition;
    } catch (error) {
      recording.recognition = null;
    }
  }

  function createRecorder(stream) {
    if (typeof MediaRecorder === "undefined") {
      throw new Error("This phone cannot record audio in the browser");
    }
    const supported = typeof MediaRecorder.isTypeSupported === "function"
      ? (mime) => MediaRecorder.isTypeSupported(mime)
      : () => false;
    const preferred = logic.chooseRecorderMime(supported);
    const attempts = [];
    if (preferred) attempts.push(preferred);
    if (preferred !== "audio/mp4") attempts.push("audio/mp4");
    attempts.push("");
    let lastError = null;
    for (let i = 0; i < attempts.length; i += 1) {
      const mime = attempts[i];
      try {
        if (!mime) return { recorder: new MediaRecorder(stream), mime: "" };
        return {
          recorder: new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 64000 }),
          mime,
        };
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("Could not start the recorder");
  }

  function finishRecording(id, capped) {
    const recording = recordings.get(id);
    if (!recording || recording.mode !== "recording") return;
    recording.mode = "stopping";
    recording.capped = Boolean(capped);
    recording.elapsed = recording.startedAt ? Date.now() - recording.startedAt : recording.elapsed;
    window.clearInterval(recording.timer);
    stopSpeech(recording);
    if (recording.recorder && recording.recorder.state === "recording") {
      recording.stopping = true;
      try { recording.recorder.stop(); } catch (error) { enterReview(id); }
    } else {
      enterReview(id);
    }
  }

  function enterReview(id) {
    const recording = recordings.get(id);
    if (!recording) return;
    stopTracks(recording);
    recording.mode = "review";
    recording.interim = "";
    if (recording.blob) {
      if (recording.url) URL.revokeObjectURL(recording.url);
      recording.url = URL.createObjectURL(recording.blob);
    }
    paintActions(id);
  }

  async function startRecording(id) {
    recordings.forEach((recording, otherId) => {
      if (otherId !== id && recording.mode === "recording") finishRecording(otherId, false);
    });
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast("This browser cannot record audio here.");
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      showToast("Microphone access was blocked. Allow it for this site, then try Record again.");
      return;
    }
    let created;
    try {
      created = createRecorder(stream);
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      showToast(error.message || "Could not start recording");
      return;
    }
    const chunks = [];
    const recording = {
      mode: "recording",
      stream,
      recorder: created.recorder,
      mime: created.mime,
      startedAt: Date.now(),
      elapsed: 0,
      finalText: "",
      interim: "",
      capped: false,
      blob: null,
      url: "",
    };
    created.recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) chunks.push(event.data);
    };
    created.recorder.onstop = () => {
      const mime = created.recorder.mimeType || recording.mime || "audio/mp4";
      recording.mime = mime;
      recording.blob = new Blob(chunks, { type: mime });
      enterReview(id);
    };
    recordings.set(id, recording);
    startSpeech(recording, id);
    try {
      created.recorder.start();
    } catch (error) {
      stopTracks(recording);
      recordings.delete(id);
      showToast("Could not start recording on this phone.");
      paintActions(id);
      return;
    }
    recording.timer = window.setInterval(() => {
      const elapsed = Date.now() - recording.startedAt;
      recording.elapsed = elapsed;
      const node = report.querySelector(`.card[data-id="${CSS.escape(id)}"] [data-timer]`);
      if (node) node.textContent = logic.formatClock(elapsed);
      if (logic.shouldAutoStop(elapsed)) finishRecording(id, true);
    }, 200);
    paintActions(id);
  }

  function discardRecording(id) {
    const recording = recordings.get(id);
    if (!recording) return;
    window.clearInterval(recording.timer);
    stopSpeech(recording);
    if (recording.recorder && recording.recorder.state === "recording") {
      try { recording.recorder.stop(); } catch (error) { /* ignore */ }
    }
    stopTracks(recording);
    if (recording.url) URL.revokeObjectURL(recording.url);
    recordings.delete(id);
    paintActions(id);
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const comma = result.indexOf(",");
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error("Could not read the recording"));
      reader.readAsDataURL(blob);
    });
  }

  async function postRaw(rawBody) {
    const secret = passphrase();
    if (!secret) throw new Error("Passphrase missing");
    const unixSeconds = Math.floor(Date.now() / 1000);
    const header = await sign.signHeader(secret, rawBody, unixSeconds);
    let response;
    try {
      response = await fetch(WEBHOOK_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-House-Signature": header,
        },
        body: rawBody,
      });
    } catch (error) {
      throw new Error("Network error");
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  }

  function enqueue(rawBody, propertyId, action) {
    const items = queue().filter((item) => item.body !== rawBody);
    items.push({
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      body: rawBody,
      property_id: propertyId,
      action,
      attempts: 1,
      last_error: "",
    });
    try {
      saveQueue(items);
    } catch (error) {
      showToast("This phone could not store the unsent item. It may be out of space.");
    }
  }

  async function sendRaw(rawBody, propertyId, action, label) {
    rememberStatus(propertyId, action, { state: "sending", at: new Date().toISOString(), error: "" });
    paintActions(propertyId);
    try {
      await postRaw(rawBody);
      const items = queue().filter((item) => item.body !== rawBody);
      saveQueue(items);
      rememberStatus(propertyId, action, { state: "sent", at: new Date().toISOString(), error: "" });
      showToast(`${label} sent`);
    } catch (error) {
      const message = error.message || "Send failed";
      enqueue(rawBody, propertyId, action);
      const items = queue();
      const found = items.find((item) => item.body === rawBody);
      if (found) found.last_error = message;
      try { saveQueue(items); } catch (storageError) { /* already reported */ }
      rememberStatus(propertyId, action, { state: "failed", at: new Date().toISOString(), error: message });
      showToast(`${label} not sent. Queued on this phone.`);
    }
    paintActions(propertyId);
    paintRetry();
  }

  function feedbackEvent(pick, action, extra) {
    return Object.assign({
      week: edition.week,
      property_id: logic.stablePropertyId(pick),
      property_name: pick.name || "",
      listing_url: pick.url || "",
      scenario: Number(pick.scenario),
      action,
      sent_at: new Date().toISOString(),
    }, extra || {});
  }

  async function sendChoice(pick, action) {
    const id = logic.stablePropertyId(pick);
    const current = decisions()[id] || "";
    if (current === action) {
      setDecision(id, "");
      paintActions(id);
      return;
    }
    setDecision(id, action);
    const rawBody = logic.buildFeedback(feedbackEvent(pick, action));
    const label = action === "drop" ? "Drop" : "Shortlist";
    await sendRaw(rawBody, id, action, `${label} for ${pick.name}`);
  }

  async function sendClip(id) {
    const pick = pickById(id);
    const recording = recordings.get(id);
    if (!pick || !recording || !recording.blob) return;
    const base64 = await blobToBase64(recording.blob);
    const rawBody = logic.buildFeedback(feedbackEvent(pick, "clip", {
      audio: { mime: recording.mime || recording.blob.type || "audio/mp4", base64 },
      transcript: logic.currentTranscript(recording),
    }));
    if (logic.payloadTooLarge(rawBody)) {
      const size = logic.formatBytes(logic.payloadByteLength(rawBody));
      const proceed = window.confirm(`This clip is ${size}, over the 5 MB guide. Send it anyway?`);
      if (!proceed) return;
    }
    recording.mode = "sending";
    paintActions(id);
    await sendRaw(rawBody, id, "clip", `Clip for ${pick.name}`);
    const latest = recordings.get(id);
    if (latest) {
      latest.mode = "review";
      paintActions(id);
    }
  }

  async function drainQueue() {
    if (draining || !passphrase()) return;
    draining = true;
    try {
      const failed = [];
      const items = queue();
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        try {
          await postRaw(item.body);
          rememberStatus(item.property_id, item.action, { state: "sent", at: new Date().toISOString(), error: "" });
        } catch (error) {
          item.attempts = (item.attempts || 1) + 1;
          item.last_error = error.message || "Send failed";
          failed.push(item);
          rememberStatus(item.property_id, item.action, {
            state: "failed",
            at: new Date().toISOString(),
            error: item.last_error,
          });
        }
      }
      const remaining = logic.mergeQueueAfterDrain(items, failed, queue());
      saveQueue(remaining);
      if (items.length && failed.length === 0 && remaining.length === 0) showToast("Queued sends went through");
      else if (remaining.length) showToast(`${remaining.length} still unsent`);
      paintAllActions();
    } finally {
      draining = false;
    }
  }

  document.querySelector("#gate-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = document.querySelector("#passphrase").value;
    if (!value) return;
    localStorage.setItem(KEY_PASS, value);
    document.querySelector("#passphrase").value = "";
    showApp();
    drainQueue();
  });

  document.querySelector("#show-passphrase").addEventListener("change", (event) => {
    document.querySelector("#passphrase").type = event.target.checked ? "text" : "password";
  });

  document.querySelector("#open-weeks").addEventListener("click", openSheet);
  document.querySelector("#close-sheet").addEventListener("click", closeSheet);
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) closeSheet();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeSheet();
  });

  document.querySelector("#forget").addEventListener("click", () => {
    localStorage.removeItem(KEY_PASS);
    closeSheet();
    showGate();
    showToast("Passphrase forgotten on this phone");
  });

  retryButton.addEventListener("click", () => {
    drainQueue();
  });

  report.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const card = button.closest(".card");
    if (!card) return;
    const id = card.dataset.id;
    const pick = pickById(id);
    if (!pick) return;
    const action = button.dataset.action;
    if (action === "shortlist" || action === "drop") {
      sendChoice(pick, action);
      return;
    }
    if (action === "record") {
      const recording = recordings.get(id);
      if (recording && recording.mode === "stopping") return;
      if (recording && recording.mode === "recording") finishRecording(id, false);
      else startRecording(id);
      return;
    }
    if (action === "rerecord") {
      discardRecording(id);
      startRecording(id);
      return;
    }
    if (action === "send-clip") sendClip(id);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    recordings.forEach((recording, id) => {
      if (recording.mode === "recording") finishRecording(id, false);
    });
  });

  window.addEventListener("online", () => {
    drainQueue();
  });

  async function boot() {
    paintRetry();
    if (!passphrase()) showGate();
    else showApp();
    try {
      await loadEdition();
      paintAllActions();
    } catch (error) {
      notice.innerHTML = `<p class="notice">${logic.escapeHtml(error.message || "Could not load this week")}</p>`;
    }
    if (passphrase()) drainQueue();
  }

  boot();
})();
