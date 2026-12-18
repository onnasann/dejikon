import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import data from './data.json';
import { fetchWalkingRoute } from './routing.js';

const storeNameCollator = new Intl.Collator('ja', { numeric: true });
const sortedStores = [...data.stores].sort((a, b) =>
  storeNameCollator.compare(a.reading ?? a.name, b.reading ?? b.name)
);

const lineAreas = {
  京王線: ['桜上水', '千歳烏山', '明大前'],
  小田急線: ['下北沢', '経堂', '千歳船橋', '祖師ヶ谷大蔵'],
  田園都市線: ['三軒茶屋', '駒沢', '用賀', '二子玉川'],
  井の頭線: ['明大前', '下北沢'],
  世田谷線: ['三軒茶屋', '若林'],
  大井町線: ['二子玉川'],
};

const lineGroups = { すべて: sortedStores };
for (const [line, areas] of Object.entries(lineAreas)) {
  const matches = sortedStores.filter(store => areas.includes(store.area));
  if (matches.length > 3) lineGroups[line] = matches;
}
const otherStores = sortedStores.filter(store =>
  !Object.keys(lineAreas).some(line => lineGroups[line]?.includes(store))
);
if (otherStores.length) lineGroups.その他 = otherStores;

const icon = (type, label) => L.divIcon({ className: 'custom-pin', html: `<span class="pin ${type}">${label}</span>`, iconSize: [36, 44], iconAnchor: [18, 40] });
function Map({ selected, stores, route, onSelect, mapRef, onError }) {
  const element = useRef(null);
  useEffect(() => {
    const map = L.map(element.current, { zoomControl: false }).setView(selected.position, 16);
    mapRef.current = map;
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    map.attributionControl.addAttribution('経路: <a href="https://valhalla.openstreetmap.de/" target="_blank" rel="noreferrer">Valhalla / FOSSGIS</a>');
    tiles.on('tileerror', () => onError('地図を読み込めません。通信環境を確認してください。'));
    return () => { map.remove(); mapRef.current = null; };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    const group = L.layerGroup().addTo(map);
    stores.filter(store => store.position).forEach(store => L.marker(store.position, { icon: icon('store', 'P'), title: store.name }).addTo(group).bindTooltip(store.name).on('click', () => onSelect(store)));
    if (selected.exchange?.position) {
      L.marker(selected.exchange.position, { icon: icon('exchange', '↗'), title: selected.exchange.name }).addTo(group).bindTooltip(selected.exchange.name);
    }
    return () => group.remove();
  }, [selected, stores]);
  useEffect(() => {
    if (!selected.position) return;
    const map = mapRef.current;
    const group = L.layerGroup().addTo(map);
    const points = [selected.position, selected.exchange?.position].filter(Boolean);
    if (route.status === 'ready') {
      L.polyline(route.positions, { color: '#fff', weight: 9, opacity: 0.9 }).addTo(group);
      L.polyline(route.positions, { color: '#235fc4', weight: 5, lineCap: 'round' }).addTo(group);
      points.push(...route.positions);
    }
    map.fitBounds(L.latLngBounds(points).pad(0.5), { maxZoom: 17 });
    return () => group.remove();
  }, [selected, route]);
  return <div ref={element} className="map" role="region" aria-label="店舗と景品交換所の地図" />;
}
function DetailPhoto({ file, label }) {
  const url = `${import.meta.env.BASE_URL}images/${encodeURIComponent(file)}`;
  return <figure className="detail-photo">
    <a href={url} target="_blank" rel="noreferrer" aria-label={`${label}の写真を別タブで拡大`}>
      <img src={url} alt={label} loading="lazy" />
    </a>
    <figcaption>{label}</figcaption>
  </figure>;
}

function App() {
  const [query, setQuery] = useState('');
  const [line, setLine] = useState('すべて');
  const [selected, setSelected] = useState(data.stores[0]);
  const [message, setMessage] = useState('');
  const [routeState, setRouteState] = useState({ storeId: null, status: 'loading' });
  const [routeAttempt, setRouteAttempt] = useState(0);
  const mapRef = useRef(null);
  const stores = useMemo(() => lineGroups[line].filter(s => `${s.name} ${s.area} ${s.address}`.normalize('NFKC').toLowerCase().includes(query.normalize('NFKC').trim().toLowerCase())), [line, query]);
  useEffect(() => {
    if (stores.length && !stores.includes(selected)) {
      setSelected(stores.find(store => store.position) ?? stores[0]);
    }
  }, [stores, selected]);
  const route = useMemo(() => routeState.storeId === selected.id ? routeState : { storeId: selected.id, status: 'loading' }, [routeState, selected]);
  const exchangePhoto = selected.exchange?.photo && <DetailPhoto file={selected.exchange.photo} label="TUCの外観" />;
  useEffect(() => {
    if (!selected.position || !selected.exchange?.position) return;
    const controller = new AbortController();
    setRouteState({ storeId: selected.id, status: 'loading' });
    // Debounce selection changes to avoid flooding the demo API.
    const timer = setTimeout(async () => {
      try {
        const result = await fetchWalkingRoute(selected.position, selected.exchange.position, { signal: controller.signal });
        if (!controller.signal.aborted) setRouteState({ storeId: selected.id, status: 'ready', ...result });
      } catch {
        if (!controller.signal.aborted) setRouteState({ storeId: selected.id, status: 'error' });
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [selected, routeAttempt]);
  function locate() {
    if (!navigator.geolocation) { setMessage('このブラウザは現在地の取得に対応していません。'); return; }
    setMessage('現在地を取得しています…');
    navigator.geolocation.getCurrentPosition(p => {
      const map = mapRef.current;
      if (!map) return;
      if (map._userLocation) map.removeLayer(map._userLocation);
      map._userLocation = L.circleMarker([p.coords.latitude, p.coords.longitude], { radius: 8, color: '#fff', weight: 3, fillColor: '#397bcc', fillOpacity: 1 }).addTo(map).bindTooltip('現在地');
      map.setView([p.coords.latitude, p.coords.longitude], 16); setMessage('現在地を地図に表示しました。');
    }, () => setMessage('現在地を取得できませんでした。ブラウザの位置情報の許可を確認してください。'), { timeout: 10000 });
  }
  return <>
    <main><aside><div className="intro"><h1>Where is TUC</h1></div>
      <label className="search"><span>⌕</span><input value={query} onChange={e => setQuery(e.target.value)} placeholder="店舗名で検索" aria-label="店舗名で検索" />{query && <button onClick={() => setQuery('')} aria-label="検索をクリア">×</button>}</label>
      <div className="areas" aria-label="路線絞り込み">{Object.keys(lineGroups).map(a => <button key={a} className={line === a ? 'active' : ''} onClick={() => setLine(a)} aria-pressed={line === a}>{a}</button>)}</div>
      <div className="list-heading">店舗を選択 <span>{stores.length} 件</span></div>
      <div className="store-list">{stores.map(s => <button key={s.id} className={`store-card ${selected.id === s.id ? 'selected' : ''}`} onClick={() => setSelected(s)} aria-pressed={selected.id === s.id}><span className="store-symbol">P</span><span><small>{s.area}エリア</small><strong>{s.name}</strong><span className="address">{s.address}</span></span><span className="chevron">›</span></button>)}{!stores.length && <div className="empty">該当する店舗がありません。<br /><button onClick={() => { setQuery(''); setLine('すべて'); }}>検索条件をリセット</button></div>}</div>
    </aside><section className="map-section"><Map selected={selected} stores={stores} route={route} onSelect={setSelected} mapRef={mapRef} onError={setMessage} />
        <div className="map-tools"><div className="map-label"><span className="live-dot" aria-hidden="true" /> {selected.position ? `${selected.area}周辺` : '店舗の位置未登録'}</div><button onClick={locate} className="location">◎ <span>現在地</span></button></div>
        <div className="legend"><span><i className="dot green" />店舗</span><span><i className="dot orange" />交換所</span></div>
        {message && <div className="toast" role="status">{message}<button aria-label="メッセージを閉じる" onClick={() => setMessage('')}>×</button></div>}
        <article className="detail" key={selected.id}>
          {selected.position && selected.exchange?.position ? <>
            <div className="detail-top"><div><div className="eyebrow">目的地</div><h2>{selected.exchange.name}</h2></div><span className="destination-icon">↗</span></div>
            {exchangePhoto}
            <div className="connection"><span className="dot green" />{selected.name}<span className="connection-line" />対応する交換所</div><p>{selected.exchange.note}</p>
            <div className={`route-note route-${route.status}`} role="status" aria-live="polite">
              {route.status === 'loading' && '道路に沿った徒歩経路を取得しています…'}
              {route.status === 'ready' && <><strong>徒歩 約{Math.max(1, Math.ceil(route.duration / 60))}分 <span>・ {route.distance >= 1000 ? `${(route.distance / 1000).toFixed(1)} km` : `${Math.round(route.distance)} m`}</span></strong><small>青の線が徒歩経路です。ピンが道路から離れている場合、経路は近くの通行可能な道路まで表示します。</small></>}
              {route.status === 'error' && <>徒歩経路を取得できませんでした。<button className="route-retry" onClick={() => setRouteAttempt(n => n + 1)}>再試行</button><small>通信環境を確認するか、下のGoogleマップをご利用ください。</small></>}
            </div><a className="route-button" href={`https://www.google.com/maps/dir/?api=1&origin=${selected.position.join(',')}&destination=${selected.exchange.position.join(',')}&travelmode=walking`} target="_blank" rel="noreferrer">徒歩経路をGoogleマップで確認 <span>↗</span></a><small className="route-disclaimer">サンプル地点間の経路が別タブで開きます</small>
          </> : <>
            <h2>{selected.name}</h2>
            <p>{selected.address}</p>
            <p>交換所への経路は未登録です。</p>
            {exchangePhoto && <>
              <h3>{selected.exchange.name ?? `${selected.name}のTUC`}</h3>
              {exchangePhoto}
            </>}
          </>}
          {selected.photo && <DetailPhoto file={selected.photo} label="店舗の外観" />}
          {selected.address.startsWith('東京都世田谷区') && <details>
            <summary>取り扱い景品について</summary>
            <DetailPhoto file={data.setagayaPrizePhoto} label="世田谷区の景品写真（参考）" />
            <p>取り扱いは各交換所でご確認ください。</p>
          </details>}
          {selected.pWorldUrl && (
            <a className="pworld-link" href={selected.pWorldUrl} target="_blank" rel="noopener noreferrer">
              P-WORLDで店舗情報を見る <span aria-hidden="true">↗</span>
            </a>
          )}
        </article>
        <div className="map-caption">見つける。つながる。たどり着く。</div>
      </section></main></>;
}
createRoot(document.getElementById('content')).render(<App />);
