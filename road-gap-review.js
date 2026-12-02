(() => {
  "use strict";

  const DATA = "output/road-gap-idw/results.json";
  const MASK = "output/road-gap-idw/road-mask.geojson";
  const STORAGE = "wheelchair-nav-road-gap-review-v1";
  const STATES = {pending:"미확인", wheelchair:"휠체어 통행 가능", walking:"보행만 가능", no_path:"연결로 없음"};
  const COLORS = {wheelchair:"#197253", walking:"#355f9c", no_path:"#9e3833"};
  const el = id => document.getElementById(id);
  const meters = distance => `${Math.round(distance).toLocaleString("ko-KR")} m`;
  const error = message => { el("error").textContent = message; el("error").hidden = false; };

  async function loadJson(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  function readReviews() {
    try {
      const records = JSON.parse(localStorage.getItem(STORAGE) || "{}");
      if (records && typeof records === "object" && !Array.isArray(records)) return records;
    } catch (err) {
      error("이 브라우저에서 이전 기록을 읽지 못했습니다.");
    }
    return {};
  }

  function addMasks(map, masks) {
    map.createPane("context").style.zIndex = 380;
    map.createPane("road-mask").style.zIndex = 395;
    const styles = {
      building:{color:"#8a8783", fillColor:"#cec9c1", fillOpacity:0.38},
      planting:{color:"#87a17c", fillColor:"#a9c799", fillOpacity:0.42},
      wall:{color:"#505963", fillColor:"#505963", fillOpacity:0.55},
      carriageway:{color:"#a03b37", fillColor:"#de7470", fillOpacity:0.45},
      crossing:{color:"#158367", fillColor:"#78deaf", fillOpacity:0.8}
    };
    const isRoad = feature => ["carriageway", "crossing"].includes(feature.properties.kind);
    L.geoJSON(masks, {filter:feature => !isRoad(feature), pane:"context", interactive:false,
      style:feature => ({weight:1, opacity:0.6, ...styles[feature.properties.kind]})}).addTo(map);
    return L.geoJSON(masks, {filter:isRoad, pane:"road-mask", interactive:false,
      style:feature => ({weight:1.25, opacity:0.9, ...styles[feature.properties.kind]})}).addTo(map);
  }

  async function init() {
    const {nodes, edges, entrances} = window.NAV_DATA;
    const [report, masks] = await Promise.all([loadJson(DATA), loadJson(MASK)]);
    const rows = [...report.summary.campus.examples, ...report.candidates];
    const records = readReviews();
    const map = L.map("map", {preferCanvas:true, zoomControl:false, zoomSnap:0.25});
    L.control.zoom({position:"topright"}).addTo(map);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom:20, maxNativeZoom:19, attribution:"© <a href='https://www.openstreetmap.org/copyright'>OpenStreetMap</a>"
    }).addTo(map);
    const roads = addMasks(map, masks);

    const centers = new Map(nodes.map(n => [n.id, n.center]));
    const networkPane = map.createPane("network");
    networkPane.style.zIndex = 390;
    const paths = edges.map(([a, b]) => [centers.get(a), centers.get(b)]);
    const network = L.polyline(paths, {pane:"network", color:"#28678f", opacity:0.7, weight:2.5, interactive:false}).addTo(map);
    const overlay = L.layerGroup().addTo(map);
    const campus = network.getBounds();
    const candidates = rows.map((row, index) => {
      const location = row.centerline[Math.floor(row.centerline.length / 2)];
      let closest = Infinity, building = "";
      for (const entrance of entrances) {
        const distance = map.distance(location, [entrance.lat, entrance.lon]);
        if (distance < closest) { closest = distance; building = entrance.building; }
      }
      return {...row, key:row.endpoints.join("-"), number:String(index + 1).padStart(2, "0"), location, building};
    });
    candidates.forEach(candidate => candidate.centerline.forEach(point => campus.extend(point)));
    let current = candidates[0];
    const review = candidate => records[candidate.key] || {};
    const state = candidate => review(candidate).state || "pending";
    const color = candidate => COLORS[state(candidate)] || (candidate.osm_ways.length ? "#684b9e" : "#ad5817");
    const focusCampus = () => map.fitBounds(campus, {paddingTopLeft:[18, 18], paddingBottomRight:[18, 80], maxZoom:18});
    const visible = () => candidates.filter(candidate => {
      const filter = el("filter").value;
      if (filter === "road") return Boolean(masks.properties.candidate_overlap_m[candidate.key]);
      return filter === "all" || (filter === "pending") === (state(candidate) === "pending");
    });
    const target = direction => {
      const choices = visible();
      if (direction < 0) choices.reverse();
      return choices.find(candidate => !current || (Number(candidate.number) - Number(current.number)) * direction > 0);
    };

    function save() {
      records[current.key] = {state:el("decision").value, note:el("note").value};
      try {
        localStorage.setItem(STORAGE, JSON.stringify(records));
      } catch (err) {
        error("브라우저에 저장할 수 없습니다. 페이지를 닫기 전에 기록을 내보내세요.");
      }
    }

    function select(candidate, zoom) {
      current = candidate;
      if (zoom) {
        map.fitBounds(L.latLngBounds(candidate.centerline), {
          paddingTopLeft:[30, 20], paddingBottomRight:[42, 76], maxZoom:19, animate:false
        });
      }
      render();
    }

    function draw(choices) {
      overlay.clearLayers();
      for (const candidate of choices) {
        const active = candidate === current, ink = color(candidate);
        const filled = state(candidate) === "wheelchair";
        const cells = candidate.cells.map(cell => cell.rings);
        if (cells.length) {
          L.polygon(cells, {color:ink, weight:active ? 2 : 0.8, fillColor:ink,
            fillOpacity:active ? 0.32 : 0.16, interactive:false}).addTo(overlay);
        }
        L.polyline(candidate.centerline, {color:ink, weight:active ? 5 : 3, dashArray:filled ? null : "6 5",
          interactive:false}).addTo(overlay);
        const icon = L.divIcon({className:`gap-marker${active ? " active" : ""}`, iconSize:[32, 32], iconAnchor:[16, 16],
          html:`<span class="gap-badge" style="--marker:${ink}">${candidate.number}</span>`});
        L.marker(candidate.location, {icon, title:`${candidate.number} · ${candidate.building} · ${STATES[state(candidate)]}`,
          zIndexOffset:active ? 1000 : 0}).on("click", () => select(candidate, true)).addTo(overlay);
      }
    }

    function writeDetail() {
      el("detail").hidden = !current;
      if (!current) return;
      const {number, building, location:[lat, lon], current_route_m, candidate_m, osm_ways, endpoints, missing} = current;
      el("candidate-title").textContent = `${number} · ${building}`;
      el("old-distance").textContent = current_route_m === null ? "연결 없음" : meters(current_route_m);
      el("new-distance").textContent = `${meters(candidate_m)} 예상`;
      el("evidence").textContent = osm_ways.length ? `OSM 보행로 ${osm_ways.join(", ")}` : "IDW · 양쪽 길 방향";
      const overlap = masks.properties.candidate_overlap_m[current.key];
      el("road-overlap").textContent = overlap ? `${overlap} m · 현장 확인` : "없음";
      el("cell-ids").textContent = `칸 ${endpoints.join(" ↔ ")} · 빈 칸 ${missing.join(", ")}`;
      el("coords").textContent = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
      el("osm-location").href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=19/${lat}/${lon}`;
      el("decision").value = state(current);
      el("note").value = review(current).note || "";
      el("prev").disabled = !target(-1);
      el("next").disabled = !target(1);
    }

    function render() {
      const choices = visible();
      const done = candidates.filter(candidate => state(candidate) !== "pending").length;
      el("progress").textContent = `전체 ${candidates.length}곳 · 미확인 ${candidates.length - done}곳 · 확인 ${done}곳`;
      el("empty").hidden = choices.length > 0;
      el("export-review").disabled = false;
      const list = el("candidates"), scroll = list.scrollTop;
      list.replaceChildren(...choices.map(candidate => {
        const item = document.createElement("li"), button = document.createElement("button");
        const number = document.createElement("span"), label = document.createElement("span"), status = document.createElement("span");
        button.type = "button";
        button.setAttribute("aria-current", String(candidate === current));
        number.className = "number";
        number.textContent = candidate.number;
        number.style.background = color(candidate);
        label.textContent = candidate.building;
        status.className = "state";
        status.textContent = STATES[state(candidate)];
        button.append(number, label, status);
        button.addEventListener("click", () => select(candidate, true));
        item.append(button);
        return item;
      }));
      list.scrollTop = scroll;
      const selected = list.querySelector('[aria-current="true"]');
      if (selected) {
        const bounds = list.getBoundingClientRect(), entry = selected.getBoundingClientRect();
        if (entry.top < bounds.top) list.scrollTop -= bounds.top - entry.top;
        if (entry.bottom > bounds.bottom) list.scrollTop += entry.bottom - bounds.bottom;
      }
      writeDetail();
      draw(choices);
    }

    el("filter").onchange = () => { current = visible()[0]; render(); };
    el("campus").onclick = focusCampus;
    el("show-network").onchange = e => e.target.checked ? network.addTo(map) : network.remove();
    el("show-candidates").onchange = e => e.target.checked ? overlay.addTo(map) : overlay.remove();
    el("show-road-mask").onchange = e => e.target.checked ? roads.addTo(map) : roads.remove();
    el("decision").onchange = () => { save(); render(); };
    el("note").oninput = save;
    el("prev").onclick = () => { const candidate = target(-1); if (candidate) select(candidate, true); };
    el("next").onclick = () => { const candidate = target(1); if (candidate) select(candidate, true); };
    el("export-review").onclick = () => {
      const results = candidates.map(candidate => ({number:candidate.number, endpoints:candidate.endpoints,
        missing:candidate.missing, location:candidate.location, state:state(candidate), note:review(candidate).note || ""}));
      const blob = new Blob([JSON.stringify({exported_at:new Date().toISOString(), candidates:results}, null, 2)],
        {type:"application/json"});
      const url = URL.createObjectURL(blob), anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "road-gap-review.json";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    focusCampus();
    render();
  }

  init().catch(err => {
    el("progress").textContent = "후보 데이터를 표시할 수 없습니다.";
    error(`프로젝트의 웹 서버에서 페이지를 열고 다시 시도하세요. (${err.message})`);
  });
})();
