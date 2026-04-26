"use strict";

// ============================================================
// Course Log Extension — v1.0
// Today tab: reads snapshot + courses from web app localStorage
// Sync tab:  fetches Udemy curriculum, copies JSON for import
// ============================================================

const APP_URLS = [
  "https://courselog.vercel.app",
  "http://localhost:3000",
  "http://localhost:5173",
];
const UDEMY_API = "https://www.udemy.com/api-2.0";
const PAGE_SIZE = 200;

// ---- Tab switching ----
document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document
      .querySelectorAll(".tab")
      .forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".panel").forEach((p) => {
      p.classList.add("hidden");
      p.classList.remove("active");
    });
    tab.classList.add("active");
    const panel = document.getElementById(`panel-${tab.dataset.tab}`);
    panel.classList.remove("hidden");
    panel.classList.add("active");
    if (tab.dataset.tab === "today") loadTodayPlan();
    if (tab.dataset.tab === "sync") initSync();
  });
});

// ============================================================
// SHARED UTILITIES
// ============================================================

function fmtMin(m) {
  if (!m && m !== 0) return "—";
  const h = Math.floor(m / 60),
    mm = Math.round(m % 60);
  return h > 0 ? `${h}h ${mm}m` : `${mm}m`;
}

function escHtml(str) {
  return (str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Find the web app tab — prefer Vercel, then localhost.
// Never reads from Udemy or Chrome internal pages.
async function findAppTab() {
  const tabs = await chrome.tabs.query({});
  const candidates = tabs.filter(
    (t) => t.url && APP_URLS.some((u) => t.url.startsWith(u)),
  );
  // Sort: exact Vercel URL first, then localhost
  candidates.sort((a, b) => {
    const score = (u) => (u.startsWith("https://courselog.vercel.app") ? 0 : 1);
    return score(a.url) - score(b.url);
  });
  return candidates[0] || null;
}

// Read localStorage from the web app tab
async function readAppStorage() {
  const tab = await findAppTab();
  if (!tab) return null;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const courses = localStorage.getItem("courses");
        const active = localStorage.getItem("active");
        const snapshot = localStorage.getItem("snapshot");
        if (!courses) return null;
        return { courses, active, snapshot };
      },
    });
    return result?.result || null;
  } catch {
    return null;
  }
}

// Write a lecture's done-state back to the web app tab
async function writeLectureDone(courseId, sid, lid, done) {
  const tab = await findAppTab();
  if (!tab) return false;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (courseId, sid, lid, done) => {
        try {
          const raw = localStorage.getItem("courses");
          if (!raw) return false;
          const courses = JSON.parse(raw);
          const course = courses.find((c) => c.id === courseId);
          if (!course?.sections[sid]?.lectures[lid]) return false;
          const lec = course.sections[sid].lectures[lid];
          const today = new Date().toISOString().slice(0, 10);
          // Update done state
          course.sections[sid].lectures[lid].done = done;
          // Update completionLog
          let log = course.completionLog || [];
          if (done) {
            if (!log.find((e) => e.lectureId === lec.id))
              log.push({ lectureId: lec.id, date: today });
          } else {
            log = log.filter((e) => e.lectureId !== lec.id);
          }
          course.completionLog = log;
          localStorage.setItem("courses", JSON.stringify(courses));
          return true;
        } catch {
          return false;
        }
      },
      args: [courseId, sid, lid, done],
    });
    return result?.result === true;
  } catch {
    return false;
  }
}

// Write updated snapshot back to the web app's localStorage
async function writeSnapshot(snapshotJson) {
  const tab = await findAppTab();
  if (!tab) return false;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (json) => {
        try {
          localStorage.setItem("snapshot", json);
          return true;
        } catch {
          return false;
        }
      },
      args: [snapshotJson],
    });
    return result?.result === true;
  } catch {
    return false;
  }
}

// ============================================================
// TODAY TAB
const todayStatusEl = document.getElementById("today-status");
const todayEmptyEl = document.getElementById("today-empty");
const todayContentEl = document.getElementById("today-content");
const todayCourseEl = document.getElementById("today-course-name");
const todayProgTextEl = document.getElementById("today-progress-text");
const todayProgBarEl = document.getElementById("today-progress-bar");
const backlogBannerEl = document.getElementById("backlog-banner");
const checklistEl = document.getElementById("checklist");
const completedListEl = document.getElementById("completed-checklist");
const allDoneMsgEl = document.getElementById("all-done-msg");
const noCompletedMsgEl = document.getElementById("no-completed-msg");
const todoPanelEl = document.getElementById("todo-panel");
const completedPanelEl = document.getElementById("completed-panel");
const subtabTodo = document.getElementById("subtab-todo");
const subtabCompleted = document.getElementById("subtab-completed");
const refreshBtn = document.getElementById("refresh-btn");
const studyMoreBtn = document.getElementById("study-more-btn");

// Study More — adds ~1hr of next undone lectures to today's snapshot
studyMoreBtn.addEventListener("click", async () => {
  studyMoreBtn.disabled = true;
  studyMoreBtn.textContent = "Loading…";

  const data = await readAppStorage();
  if (!data) {
    resetStudyMoreBtn();
    return;
  }

  let courses, activeId, snapshot;
  try {
    courses = JSON.parse(data.courses) || [];
    activeId = data.active;
    snapshot = data.snapshot ? JSON.parse(data.snapshot) : null;
  } catch {
    resetStudyMoreBtn();
    return;
  }

  const course = courses.find((c) => c.id === activeId) || courses[0];
  if (!course || !snapshot) {
    resetStudyMoreBtn();
    return;
  }

  // Find undone lectures not already in today's snapshot
  const snapshotIds = new Set((snapshot.todayRefs || []).map((r) => r.id));
  const remaining = [];
  course.sections.forEach((s, si) => {
    s.lectures.forEach((l, li) => {
      if (!l.done && !snapshotIds.has(l.id))
        remaining.push({ ...l, sid: si, lid: li });
    });
  });

  if (!remaining.length) {
    studyMoreBtn.textContent = "No more lectures!";
    setTimeout(resetStudyMoreBtn, 2000);
    return;
  }

  // Pack ~60 min of effective time
  const TARGET_MIN = 60;
  const toAdd = [];
  let accumulated = 0;
  for (const lec of remaining) {
    if (accumulated >= TARGET_MIN) break;
    toAdd.push({ sid: lec.sid, lid: lec.lid, id: lec.id });
    const mult = { 1: 1.0, 2: 1.1, 3: 1.35, 4: 1.7 }[lec.load || 2] || 1.1;
    accumulated += Math.round((lec.duration || 5) * mult);
  }

  // Write updated snapshot back to web app
  const newSnapshot = {
    ...snapshot,
    todayRefs: [...(snapshot.todayRefs || []), ...toAdd],
  };
  const ok = await writeSnapshot(JSON.stringify(newSnapshot));

  if (ok) {
    await loadTodayPlan(); // reload with new lectures
  } else {
    showStatus(
      todayStatusEl,
      "Couldn't update. Is the web app tab open?",
      "warn",
    );
    todayStatusEl.classList.remove("hidden");
    setTimeout(() => todayStatusEl.classList.add("hidden"), 3000);
    resetStudyMoreBtn();
  }
});

function resetStudyMoreBtn() {
  studyMoreBtn.disabled = false;
  studyMoreBtn.textContent = "Study more (+1 hr) →";
}
subtabTodo.addEventListener("click", () => switchSubTab("todo"));
subtabCompleted.addEventListener("click", () => switchSubTab("completed"));

function switchSubTab(tab) {
  if (tab === "todo") {
    subtabTodo.classList.add("active");
    subtabCompleted.classList.remove("active");
    todoPanelEl.classList.remove("hidden");
    completedPanelEl.classList.add("hidden");
  } else {
    subtabCompleted.classList.add("active");
    subtabTodo.classList.remove("active");
    completedPanelEl.classList.remove("hidden");
    todoPanelEl.classList.add("hidden");
  }
}

refreshBtn.addEventListener("click", loadTodayPlan);

function showStatus(el, msg, kind = "") {
  el.innerHTML = msg;
  el.className = "status" + (kind ? ` ${kind}` : "");
}

async function loadTodayPlan() {
  showStatus(
    todayStatusEl,
    '<span class="spinner"></span>Reading from web app…',
  );
  todayStatusEl.classList.remove("hidden");
  todayEmptyEl.classList.add("hidden");
  todayContentEl.classList.add("hidden");

  const data = await readAppStorage();

  if (!data) {
    todayStatusEl.classList.add("hidden");
    todayEmptyEl.classList.remove("hidden");
    return;
  }

  let courses, activeId, snapshot;
  try {
    courses = JSON.parse(data.courses) || [];
    activeId = data.active;
    snapshot = data.snapshot ? JSON.parse(data.snapshot) : null;
  } catch {
    showStatus(
      todayStatusEl,
      "Couldn't parse app data. Try refreshing the web app.",
      "err",
    );
    return;
  }

  const course = courses.find((c) => c.id === activeId) || courses[0];
  if (!course) {
    todayStatusEl.classList.add("hidden");
    todayEmptyEl.classList.remove("hidden");
    return;
  }

  // Build today's lecture list from snapshot
  const todayRefs = snapshot?.todayRefs || [];
  const todayItems = todayRefs
    .map(({ sid, lid, id }) => {
      const lec = course.sections[sid]?.lectures[lid];
      return lec
        ? { ...lec, sid, lid, id, section: course.sections[sid].title }
        : null;
    })
    .filter(Boolean);

  // Today's date for completionLog filtering
  const today = new Date().toISOString().slice(0, 10);

  // Split into todo and completed-today
  const todoItems = todayItems.filter((l) => !l.done);
  const completedToday = todayItems.filter((l) => l.done);

  // Render
  todayStatusEl.classList.add("hidden");
  todayContentEl.classList.remove("hidden");

  // Course name
  const name = course.name || "Untitled";
  todayCourseEl.textContent = name.length > 38 ? name.slice(0, 36) + "…" : name;

  // Update sub-tab labels
  subtabTodo.textContent = `To do (${todoItems.length})`;
  subtabCompleted.textContent = `Completed (${completedToday.length})`;

  // Progress
  function refreshProgress() {
    const total = todayItems.length;
    const done = todayItems.filter((l) => l.done).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    todayProgTextEl.textContent = `${done}/${total}`;
    todayProgBarEl.style.width = `${pct}%`;
    // Update sub-tab counts live
    const nowTodo = todayItems.filter((l) => !l.done).length;
    const nowCompleted = todayItems.filter((l) => l.done).length;
    subtabTodo.textContent = `To do (${nowTodo})`;
    subtabCompleted.textContent = `Completed (${nowCompleted})`;
  }
  refreshProgress();
  backlogBannerEl.classList.add("hidden");

  // ---- Build To do checklist ----
  checklistEl.innerHTML = "";
  allDoneMsgEl.classList.add("hidden");

  if (todoItems.length === 0) {
    allDoneMsgEl.classList.remove("hidden");
  } else {
    todoItems.forEach((lec, idx) => {
      checklistEl.appendChild(
        buildLecItem(lec, idx, course, todayItems, refreshProgress, true),
      );
    });
  }

  // ---- Build Completed checklist ----
  completedListEl.innerHTML = "";
  noCompletedMsgEl.classList.add("hidden");

  if (completedToday.length === 0) {
    noCompletedMsgEl.classList.remove("hidden");
  } else {
    completedToday.forEach((lec, idx) => {
      completedListEl.appendChild(
        buildLecItem(lec, idx, course, todayItems, refreshProgress, false),
      );
    });
  }
}

// Build a single checklist <li> item
function buildLecItem(lec, idx, course, todayItems, refreshProgress, isTodo) {
  const li = document.createElement("li");
  li.className = `checklist-item${lec.done ? " done" : ""}`;
  const load = lec.load || 2;

  li.innerHTML = `
    <div class="check-box${lec.done ? " checked" : ""}"></div>
    <span class="load-badge load-${load}">L${load}</span>
    <div class="lec-info">
      <div class="lec-title${lec.done ? " done" : ""}">${escHtml(lec.title)}</div>
      <div class="lec-section">${escHtml(lec.section || "")}</div>
    </div>
    <div class="lec-duration">${fmtMin(lec.duration)}</div>
  `;

  li.addEventListener("click", async () => {
    const newDone = !lec.done;

    // Optimistic update on this item
    lec.done = newDone;
    li.classList.toggle("done", newDone);
    li.querySelector(".check-box").classList.toggle("checked", newDone);
    li.querySelector(".lec-title").classList.toggle("done", newDone);
    refreshProgress();

    // Rebuild both lists to move item between tabs
    rebuildLists(todayItems, course, refreshProgress);

    // Write back to web app
    const ok = await writeLectureDone(course.id, lec.sid, lec.lid, newDone);
    if (!ok) {
      // Revert
      lec.done = !newDone;
      refreshProgress();
      rebuildLists(todayItems, course, refreshProgress);
      showStatus(
        todayStatusEl,
        "Couldn't sync. Is the web app tab open?",
        "warn",
      );
      todayStatusEl.classList.remove("hidden");
      setTimeout(() => todayStatusEl.classList.add("hidden"), 3000);
    }
  });

  return li;
}

// Rebuild both todo and completed lists after a toggle
function rebuildLists(todayItems, course, refreshProgress) {
  const todoItems = todayItems.filter((l) => !l.done);
  const completedItems = todayItems.filter((l) => l.done);

  // Todo
  checklistEl.innerHTML = "";
  if (todoItems.length === 0) {
    allDoneMsgEl.classList.remove("hidden");
  } else {
    allDoneMsgEl.classList.add("hidden");
    todoItems.forEach((lec, idx) => {
      checklistEl.appendChild(
        buildLecItem(lec, idx, course, todayItems, refreshProgress, true),
      );
    });
  }

  // Completed
  completedListEl.innerHTML = "";
  if (completedItems.length === 0) {
    noCompletedMsgEl.classList.remove("hidden");
  } else {
    noCompletedMsgEl.classList.add("hidden");
    completedItems.forEach((lec, idx) => {
      completedListEl.appendChild(
        buildLecItem(lec, idx, course, todayItems, refreshProgress, false),
      );
    });
  }
}

// ============================================================
// SYNC TAB
// ============================================================

const syncStatusEl = document.getElementById("sync-status");
const courseInfoEl = document.getElementById("course-info");
const courseNameEl = document.getElementById("course-name");
const courseStatsEl = document.getElementById("course-stats");
const fetchBtn = document.getElementById("fetch-btn");
const copyBtn = document.getElementById("copy-btn");
const syncHelpEl = document.getElementById("sync-help");

let detectedCourseId = null;
let detectedCourseSlug = null;
let lastResult = null;

function setSyncStatus(msg, kind = "") {
  syncStatusEl.innerHTML = msg;
  syncStatusEl.className = "status" + (kind ? ` ${kind}` : "");
}

async function initSync() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.includes("udemy.com/course/")) {
    setSyncStatus(
      "Open a Udemy course page, then click this extension.",
      "warn",
    );
    fetchBtn.disabled = true;
    return;
  }

  setSyncStatus('<span class="spinner"></span>Detecting course…');
  const detected = await detectCourse(tab);

  if (!detected?.courseId) {
    setSyncStatus(
      "Couldn't detect course ID. Try the course main page.",
      "err",
    );
    fetchBtn.disabled = true;
    return;
  }

  detectedCourseId = detected.courseId;
  detectedCourseSlug = detected.slug;
  setSyncStatus(`Ready — course ID: ${detectedCourseId}`, "ok");
  fetchBtn.disabled = false;
}

async function detectCourse(tab) {
  const slugMatch = tab.url.match(/udemy\.com\/course\/([^\/\?#]+)/);
  if (!slugMatch) return null;
  const slug = slugMatch[1];

  // Try extracting from page DOM
  let courseId = null;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        if (window.UD?.gaData?.courseId)
          return String(window.UD.gaData.courseId);
        const el = document.querySelector("[data-clp-course-id]");
        if (el) return el.dataset.clpCourseId;
        return null;
      },
    });
    courseId = result;
  } catch {}

  // Fallback: API lookup by slug
  if (!courseId) {
    try {
      const r = await fetch(`${UDEMY_API}/courses/${slug}/?fields[course]=id`, {
        credentials: "include",
      });
      if (r.ok) {
        const d = await r.json();
        courseId = d?.id ? String(d.id) : null;
      }
    } catch {}
  }

  return courseId ? { courseId, slug } : { courseId: null, slug };
}

// Fetch curriculum from Udemy API
async function fetchCurriculum(courseId) {
  const fields = [
    "curriculum_types=chapter,lecture,practice,quiz,role-play",
    `page_size=${PAGE_SIZE}`,
    "fields[lecture]=title,object_index,is_published,sort_order,asset",
    "fields[quiz]=title,object_index,is_published,sort_order,type",
    "fields[practice]=title,object_index,is_published,sort_order",
    "fields[chapter]=title,object_index,is_published,sort_order",
    "fields[asset]=title,asset_type,time_estimation",
  ].join("&");

  let url = `${UDEMY_API}/courses/${courseId}/subscriber-curriculum-items/?${fields}`;
  const all = [];
  let page = 0;

  while (url) {
    page++;
    setSyncStatus(`<span class="spinner"></span>Fetching page ${page}…`);
    const r = await fetch(url, { credentials: "include" });
    if (!r.ok) {
      const msg =
        r.status === 401 || r.status === 403
          ? "Not logged into Udemy. Make sure you're enrolled and logged in."
          : `API error ${r.status} on page ${page}.`;
      throw new Error(msg);
    }
    const data = await r.json();
    all.push(...(data.results || []));
    url = data.next || null;
  }
  return all;
}

async function fetchCourseTitle(courseId) {
  try {
    const r = await fetch(
      `${UDEMY_API}/courses/${courseId}/?fields[course]=title`,
      { credentials: "include" },
    );
    if (r.ok) {
      const d = await r.json();
      return d?.title || null;
    }
  } catch {}
  return null;
}

// Heuristic load scorer — mirrors web app's curriculum.js
function heuristicLoad(title, sectionTitle, dur) {
  const t = `${title} ${sectionTitle}`.toLowerCase();
  let s = 2;
  if (
    /\b(intro|introduction|welcome|overview|summary|recap|setup|roadmap)\b/.test(
      t,
    )
  )
    s--;
  if (/\b(optional|bonus|legacy)\b/.test(t)) s--;
  if (/\b(advanced|deep dive|architecture|algorithm)\b/.test(t)) s++;
  if (/\b(project|exercise|challenge|build|practice|hands-on)\b/.test(t)) s++;
  if (dur >= 20) s++;
  if (dur >= 35) s++;
  if (dur <= 3) s--;
  return Math.max(1, Math.min(4, s));
}

function transformCurriculum(courseId, title, items) {
  const published = items.filter((it) => it.is_published !== false);
  const sections = [];
  let current = null;

  for (const it of published) {
    if (it._class === "chapter") {
      current = { id: `c${it.id}`, title: it.title, lectures: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { id: "c0", title: "Course Content", lectures: [] };
      sections.push(current);
    }
    const timeSec = it.asset?.time_estimation ?? 0;
    let dur = Math.max(1, Math.round(timeSec / 60));
    if (!timeSec) {
      dur =
        it._class === "quiz"
          ? 10
          : it._class === "practice"
            ? 15
            : it._class === "role-play"
              ? 8
              : 5;
    }
    current.lectures.push({
      id: `l${it.id}`,
      title: it.title || "(untitled)",
      duration: dur,
      done: false,
      load: heuristicLoad(it.title || "", current.title, dur),
      type: it._class,
      assetType: it.asset?.asset_type || null,
    });
  }

  const finalSections = sections.filter((s) => s.lectures.length > 0);
  const totalLectures = finalSections.reduce(
    (a, s) => a + s.lectures.length,
    0,
  );
  const totalMinutes = finalSections.reduce(
    (a, s) => a + s.lectures.reduce((b, l) => b + l.duration, 0),
    0,
  );

  return {
    meta: {
      udemyCourseId: courseId,
      fetchedAt: new Date().toISOString(),
      totalLectures,
      totalMinutes,
    },
    course: {
      id: `udemy_${courseId}`,
      name: title || `Udemy course ${courseId}`,
      createdAt: new Date().toISOString().slice(0, 10),
      sections: finalSections,
    },
  };
}

fetchBtn.addEventListener("click", async () => {
  fetchBtn.disabled = true;
  copyBtn.classList.add("hidden");
  syncHelpEl.classList.add("hidden");
  courseInfoEl.classList.add("hidden");

  try {
    const [items, title] = await Promise.all([
      fetchCurriculum(detectedCourseId),
      fetchCourseTitle(detectedCourseId),
    ]);

    setSyncStatus(
      `<span class="spinner"></span>Processing ${items.length} items…`,
    );
    const result = transformCurriculum(detectedCourseId, title, items);
    lastResult = result;

    courseNameEl.textContent = result.course.name;
    const tm = result.meta.totalMinutes;
    courseStatsEl.innerHTML = `
      <span>${result.course.sections.length} sections</span>
      <span>${result.meta.totalLectures} lectures</span>
      <span>${Math.floor(tm / 60)}h ${tm % 60}m</span>
    `;
    courseInfoEl.classList.remove("hidden");
    copyBtn.classList.remove("hidden");
    setSyncStatus(`✓ Fetched ${result.meta.totalLectures} lectures.`, "ok");
  } catch (e) {
    setSyncStatus(`Error: ${e.message}`, "err");
  } finally {
    fetchBtn.disabled = false;
  }
});

copyBtn.addEventListener("click", async () => {
  if (!lastResult) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(lastResult, null, 2));
    setSyncStatus(
      "✓ Copied! Go to courselog.vercel.app → + Add → Import JSON",
      "ok",
    );
    syncHelpEl.classList.remove("hidden");
  } catch (e) {
    setSyncStatus("Clipboard write failed: " + e.message, "err");
  }
});

// ============================================================
// INIT
// ============================================================
loadTodayPlan();

// Pre-warm sync detection
chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (tab?.url?.includes("udemy.com/course/")) {
    detectCourse(tab)
      .then((detected) => {
        if (detected?.courseId) {
          detectedCourseId = detected.courseId;
          detectedCourseSlug = detected.slug;
          fetchBtn.disabled = false;
          setSyncStatus(`Ready — course ID: ${detectedCourseId}`, "ok");
        }
      })
      .catch(() => {});
  }
});
