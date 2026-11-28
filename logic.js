/* Pure helpers shared by the page and the node tests. No passphrase, no network. */
(function (root, factory) {
  const api = factory();
  root.houseLogic = api;
  if (typeof module === "object" && module && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const CLIP_LIMIT_SECONDS = 90;
  const CLIP_LIMIT_MS = CLIP_LIMIT_SECONDS * 1000;
  const MAX_PAYLOAD_BYTES = 5 * 1024 * 1024;
  const RECORDER_MIME_CANDIDATES = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
  ];

  function stablePropertyId(pick) {
    if (pick && pick.id) return String(pick.id);
    const url = (pick && pick.url) || "";
    let match = url.match(/rightmove\.co\.uk\/properties\/(\d+)/i);
    if (match) return `rightmove-${match[1]}`;
    match = url.match(/onthemarket\.com\/details\/(\d+)/i);
    if (match) return `onthemarket-${match[1]}`;
    match = url.match(/zoopla\.co\.uk\/[^/]+\/details\/(\d+)/i);
    if (match) return `zoopla-${match[1]}`;
    return "listing-unknown";
  }

  function latestEdition(index) {
    const editions = (index && index.editions) || [];
    if (!editions.length) return null;
    return editions
      .slice()
      .sort((a, b) => String(b.week).localeCompare(String(a.week)))[0];
  }

  function editionByWeek(index, week) {
    const editions = (index && index.editions) || [];
    return editions.find((edition) => edition.week === week) || null;
  }

  function chooseRecorderMime(isTypeSupported) {
    if (typeof isTypeSupported !== "function") return "";
    for (let i = 0; i < RECORDER_MIME_CANDIDATES.length; i += 1) {
      const mime = RECORDER_MIME_CANDIDATES[i];
      try {
        if (isTypeSupported(mime)) return mime;
      } catch (error) {
        /* A picky browser should not block the next candidate. */
      }
    }
    return "";
  }

  function shouldAutoStop(elapsedMs) {
    return Number(elapsedMs) >= CLIP_LIMIT_MS;
  }

  function payloadByteLength(rawBody) {
    return new TextEncoder().encode(String(rawBody)).length;
  }

  function payloadTooLarge(rawBody) {
    return payloadByteLength(rawBody) > MAX_PAYLOAD_BYTES;
  }

  function formatBytes(bytes) {
    const size = Number(bytes) || 0;
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  function buildFeedback(event) {
    const body = {
      week: event.week,
      property_id: event.property_id,
      property_name: event.property_name,
      listing_url: event.listing_url,
      scenario: event.scenario,
      action: event.action,
      sent_at: event.sent_at,
    };
    if (event.action === "clip") {
      body.audio = {
        mime: event.audio.mime,
        base64: event.audio.base64,
      };
      const transcript = (event.transcript || "").trim();
      if (transcript) body.transcript = transcript;
    }
    return JSON.stringify(body);
  }

  function imageSrc(week, image) {
    if (!week || !image) return "";
    const parts = String(image).split("/");
    if (parts.some((part) => part === "" || part === "." || part === "..")) return "";
    if (String(image).startsWith("/")) return "";
    return `data/${week}/${image}`;
  }

  function portalLabel(url) {
    const value = String(url || "");
    if (/rightmove\.co\.uk/i.test(value)) return "Rightmove";
    if (/onthemarket\.com/i.test(value)) return "OnTheMarket";
    if (/zoopla\.co\.uk/i.test(value)) return "Zoopla";
    return "the listing";
  }

  function safeHttpUrl(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.href;
    } catch (error) {
      /* Not a URL. */
    }
    return "";
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character]);
  }

  function formatWeek(week) {
    const match = String(week || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return String(week || "");
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
  }

  function formatClock(elapsedMs) {
    const capped = Math.min(CLIP_LIMIT_MS, Math.max(0, Number(elapsedMs) || 0));
    const totalSeconds = Math.floor(capped / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function groupPicks(edition) {
    const scenarios = (edition.scenarios || [])
      .slice()
      .sort((a, b) => Number(a.id) - Number(b.id));
    const known = new Set(scenarios.map((scenario) => Number(scenario.id)));
    const picks = edition.picks || [];
    picks.forEach((pick) => {
      const id = Number(pick.scenario);
      if (!known.has(id)) {
        scenarios.push({ id, title: `Scenario ${pick.scenario}` });
        known.add(id);
      }
    });
    return scenarios.map((scenario) => ({
      id: Number(scenario.id),
      title: scenario.title || `Scenario ${scenario.id}`,
      summary: scenario.summary || "",
      picks: picks
        .filter((pick) => Number(pick.scenario) === Number(scenario.id))
        .slice()
        .sort((a, b) => Number(a.rank) - Number(b.rank)),
    })).filter((group) => group.picks.length);
  }

  function currentTranscript(state) {
    return `${(state && state.finalText) || ""} ${(state && state.interim) || ""}`
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * A retry drain must not replace the queue with its starting snapshot.
   * Items enqueued while those requests were in flight stay queued.
   * A newer copy of a body replaces the snapshot's copy. A body that
   * already sent successfully is not queued again.
   */
  function mergeQueueAfterDrain(snapshot, failed, current) {
    const processedIds = new Set((snapshot || []).map((item) => item && item.id));
    const failedIds = new Set((failed || []).map((item) => item && item.id));
    const succeededBodies = new Set(
      (snapshot || [])
        .filter((item) => item && !failedIds.has(item.id))
        .map((item) => item.body)
    );
    const newcomers = (current || []).filter((item) => item && !processedIds.has(item.id));
    const newcomerBodies = new Set(newcomers.map((item) => item.body));
    const failedKept = (failed || []).filter((item) => item && !newcomerBodies.has(item.body));
    const keptNew = newcomers.filter((item) => !succeededBodies.has(item.body));
    return [...failedKept, ...keptNew];
  }

  return {
    CLIP_LIMIT_SECONDS,
    CLIP_LIMIT_MS,
    MAX_PAYLOAD_BYTES,
    RECORDER_MIME_CANDIDATES,
    stablePropertyId,
    latestEdition,
    editionByWeek,
    chooseRecorderMime,
    shouldAutoStop,
    payloadByteLength,
    payloadTooLarge,
    formatBytes,
    buildFeedback,
    imageSrc,
    portalLabel,
    safeHttpUrl,
    escapeHtml,
    formatWeek,
    formatClock,
    groupPicks,
    currentTranscript,
    mergeQueueAfterDrain,
  };
});
