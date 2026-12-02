// 제보 화면(막힘·주의 구역, 출입구)과 팀 검수 화면이 같이 쓰는 것:
// 위 탭, 휴대폰 ID, 제보 안내·동의, 서버 요청 제한 문구.
(function () {
  "use strict";
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 저장소를 못 쓰면 이번 화면에서만 */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* 무시 */ } },
  };

  // 휴대폰마다 무작위 ID 하나. 요청 제한과 '아직 있어요/없어졌어요' 한 표에만 쓰고 공개하지 않는다.
  // 저장 이름은 예전 그대로(hazard.client) 둬서 막힘·주의 화면의 확인 표와 같은 ID를 쓴다.
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = [...b].map(x => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  let memoryId = null;
  function clientId() {
    let id = store.get("hazard.client") || memoryId;
    if (!/^[0-9a-f-]{36}$/.test(id || "")) { id = uuid(); store.set("hazard.client", id); }
    memoryId = id;
    return id;
  }

  let styled = false;
  function injectStyle() {
    if (styled) return; styled = true;
    const st = document.createElement("style");
    st.textContent = `
.rtabs{display:flex;background:#fff;border-bottom:1px solid #cbd5e1;flex:0 0 auto}
.rtab{flex:1;text-align:center;padding:10px 4px 8px;font:600 14px -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",sans-serif;color:#475569;text-decoration:none;border-bottom:3px solid transparent}
.rtab[aria-current]{color:#0f172a;border-bottom-color:#0f172a}
.rtab.team{flex:0 0 auto;padding-left:14px;padding-right:14px;font-weight:400;font-size:13px;color:#64748b}
.rconsent{margin:10px 0 4px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;font-size:13px;line-height:1.5;color:#334155}
.rconsent summary{font-weight:600;cursor:pointer;color:#0f172a}
.rconsent ul{margin:6px 0 4px;padding-left:18px}
.rconsent li{margin:3px 0}
.rconsent .rcheck{display:flex;align-items:center;gap:8px;margin-top:6px;font-weight:600;color:#0f172a}
.rconsent .rcheck input{width:20px;height:20px;margin:0;flex:0 0 auto}`;
    document.head.append(st);
  }

  // 위 탭: 막힘·주의 | 출입구 | 팀 검수. 지금 화면은 링크가 아닌 표시만.
  const TABS = [["hazard", "../hazard-test/", "막힘·주의"], ["entrance", "../entrance/", "출입구"], ["review", "../review-test/", "팀 검수"]];
  function tabs(active) {
    injectStyle();
    const nav = document.createElement("nav");
    nav.className = "rtabs"; nav.setAttribute("aria-label", "제보 화면");
    for (const [id, href, label] of TABS) {
      const a = document.createElement(id === active ? "span" : "a");
      if (id === active) a.setAttribute("aria-current", "page"); else a.href = href;
      a.className = "rtab" + (id === "review" ? " team" : "");
      a.dataset.tab = id; a.textContent = label;
      nav.append(a);
    }
    const header = document.querySelector("header");
    if (header) header.after(nav); else document.body.prepend(nav);
    return nav;
  }

  // 제보 안내·동의. 한 번 동의하면 이 휴대폰에 기억하고, 안내가 바뀌면(버전) 다시 묻는다.
  const CONSENT_KEY = "report.consent", CONSENT_VERSION = "2026-12-02";
  const CONSENT_ITEMS = [
    "보내는 것: 고른 위치(핀)와 범위, 사진, 고른 항목과 메모, 휴대폰 GPS 위치와 정확도, 이 휴대폰의 무작위 ID, 브라우저 정보. 출입구 제보에 '등록한 사람'을 적으면 그 이름도 보냅니다.",
    "공개되는 것: 위치·사진·항목·메모는 검수 후 누구나 볼 수 있습니다. 막힘 신고는 검수 없이 바로 보입니다. GPS 원래 위치, 휴대폰 ID, 브라우저 정보, 이름은 공개하지 않고 팀만 봅니다.",
    "사진과 메모에 사람 얼굴, 차량 번호판, 이름·연락처가 나오지 않게 해 주세요. 나오면 검수에서 반려하거나 내립니다.",
    "쓰임새: 캠퍼스 휠체어 길찾기의 출입구·막힘 정보를 고치는 데만 씁니다. 시험이 끝나면 시험용 기록과 사진을 지웁니다.",
    "같은 휴대폰은 막힘·주의 구역을 1시간 5건·하루 20건, 출입구를 하루 30건까지 보낼 수 있습니다.",
    "동의하지 않아도 길찾기는 그대로 쓸 수 있습니다. 제보만 보낼 수 없습니다.",
  ];
  function consented() { return store.get(CONSENT_KEY) === CONSENT_VERSION; }
  // onChange(동의 여부): 보내기 버튼을 켜고 끄는 데 쓴다.
  function consentBox(onChange) {
    injectStyle();
    const box = document.createElement("details");
    box.className = "rconsent"; box.open = !consented();
    const summary = document.createElement("summary");
    summary.textContent = consented() ? "제보 안내에 동의했습니다 · 다시 보기" : "보내기 전에 확인해 주세요";
    const ul = document.createElement("ul");
    for (const t of CONSENT_ITEMS) { const li = document.createElement("li"); li.textContent = t; ul.append(li); }
    const label = document.createElement("label");
    label.className = "rcheck";
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.id = "report-consent"; cb.checked = consented();
    cb.addEventListener("change", () => {
      if (cb.checked) store.set(CONSENT_KEY, CONSENT_VERSION); else store.del(CONSENT_KEY);
      summary.textContent = cb.checked ? "제보 안내에 동의했습니다 · 다시 보기" : "보내기 전에 확인해 주세요";
      if (onChange) onChange(cb.checked);
    });
    label.append(cb, document.createTextNode("위 내용을 확인했고 동의합니다"));
    box.append(summary, ul, label);
    return box;
  }

  // 서버 요청 제한(트리거)이 보낸 문구인지. 그대로 보여 주면 된다.
  function isLimit(message) { return /건까지 제보할 수 있습니다|제보가 많습니다|검수 대기 제보가 많아/.test(String(message || "")); }

  window.ReportShared = {clientId, tabs, consentBox, consented, isLimit, CONSENT_VERSION};
})();
